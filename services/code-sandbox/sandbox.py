"""Hardened local / Docker / bubblewrap sandbox for TOPC article demos."""

from __future__ import annotations

import os
import re
import resource
import shutil
import signal
import subprocess
import tempfile
import textwrap
import threading
import time
from dataclasses import dataclass
from pathlib import Path

from sandbox_types import Lang, Mode
from security import inspect_code

MAX_OUTPUT = 8_000
DEFAULT_TIMEOUT = 3.0
# Virtual address space (RLIMIT_AS). Node/Java need large VA, not equal to RSS.
MEM_BYTES = int(os.getenv("SANDBOX_MEM_BYTES", str(2 * 1024 * 1024 * 1024)))
FSIZE_BYTES = 64 * 1024 * 1024
NPROC = 512
NOFILE = 256
MAX_CONCURRENT = int(os.getenv("SANDBOX_MAX_CONCURRENT", "3"))
_BWRAP_OK: bool | None = None

DOCKER_IMAGES = {
    "python": "python:3.12-alpine",
    "js": "node:20-alpine",
    "cpp": "gcc:13",
    "go": "golang:1.22-alpine",
    "java": "eclipse-temurin:17-jdk-alpine",
    "bash": "bash:5.2",
}

JAVA_FLAGS = [
    "-Xmx64m",
    "-Xms8m",
    "-XX:ReservedCodeCacheSize=32m",
    "-XX:MaxMetaspaceSize=64m",
    "-XX:CompressedClassSpaceSize=32m",
    "-XX:+UseSerialGC",
    "-Xshare:off",
]
JAVA_TOOL_OPTIONS = " ".join(JAVA_FLAGS)
# javac accepts JVM flags via -J...
JAVA_C_FLAGS = [f"-J{flag}" for flag in JAVA_FLAGS]

_run_slots = threading.BoundedSemaphore(MAX_CONCURRENT)


@dataclass
class RunResult:
    ok: bool
    status: str
    stdout: str
    stderr: str
    time: float | None = None
    engine: str = "local"


def _clip(text: str) -> str:
    text = text or ""
    # JVM noise when JAVA_TOOL_OPTIONS is injected for memory caps
    lines = [
        line
        for line in text.splitlines()
        if not line.startswith("Picked up JAVA_TOOL_OPTIONS:")
    ]
    text = "\n".join(lines)
    if len(text) <= MAX_OUTPUT:
        return text
    return text[:MAX_OUTPUT] + "\n…(输出已截断)"


def _clean_env() -> dict[str, str]:
    keep = {
        "PATH": "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
        "HOME": "/work",
        "LANG": "C.UTF-8",
        "LC_ALL": "C.UTF-8",
        "PYTHONIOENCODING": "utf-8",
        "PYTHONDONTWRITEBYTECODE": "1",
        "NODE_OPTIONS": "--max-old-space-size=128",
        "JAVA_HOME": "/usr/lib/jvm/java-21-openjdk-amd64",
        "JAVA_TOOL_OPTIONS": JAVA_TOOL_OPTIONS,
        "GOPATH": "/tmp/go",
        "GOCACHE": "/tmp/go-cache",
        "GOTOOLCHAIN": "local",
        "GOFLAGS": "-mod=readonly",
        "CGO_ENABLED": "0",
        "GOMAXPROCS": "2",
    }
    for key in ("LD_LIBRARY_PATH",):
        if key in os.environ:
            keep[key] = os.environ[key]
    return keep


def _limit_resources() -> None:
    # Called in child before exec.
    try:
        resource.setrlimit(resource.RLIMIT_AS, (MEM_BYTES, MEM_BYTES))
    except Exception:
        pass
    try:
        # Soft cap on data segment where supported; AS remains primary VA bound.
        data = min(MEM_BYTES, 512 * 1024 * 1024)
        resource.setrlimit(resource.RLIMIT_DATA, (data, data))
    except Exception:
        pass
    try:
        resource.setrlimit(resource.RLIMIT_FSIZE, (FSIZE_BYTES, FSIZE_BYTES))
    except Exception:
        pass
    try:
        resource.setrlimit(resource.RLIMIT_NOFILE, (NOFILE, NOFILE))
    except Exception:
        pass
    try:
        resource.setrlimit(resource.RLIMIT_NPROC, (NPROC, NPROC))
    except Exception:
        pass
    try:
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    except Exception:
        pass
    try:
        # Match API max timeout (5s) + small slack; wall clock still enforced by communicate()
        resource.setrlimit(resource.RLIMIT_CPU, (6, 6))
    except Exception:
        pass
    try:
        os.setsid()
    except Exception:
        pass


def _run(
    cmd: list[str],
    *,
    cwd: Path,
    timeout: float,
    env: dict[str, str] | None = None,
    use_limits: bool = True,
) -> subprocess.CompletedProcess[str]:
    merged = _clean_env()
    if env:
        merged.update(env)

    proc = subprocess.Popen(
        cmd,
        cwd=str(cwd),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        env=merged,
        start_new_session=True,
        preexec_fn=_limit_resources if use_limits else None,
    )
    try:
        stdout, stderr = proc.communicate(timeout=timeout)
        return subprocess.CompletedProcess(cmd, proc.returncode, stdout, stderr)
    except subprocess.TimeoutExpired:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except Exception:
            proc.kill()
        stdout, stderr = proc.communicate(timeout=1)
        raise subprocess.TimeoutExpired(cmd, timeout, output=stdout, stderr=stderr)


def _have_bwrap() -> bool:
    """True only if bubblewrap can actually create an isolated namespace."""
    global _BWRAP_OK
    if _BWRAP_OK is not None:
        return _BWRAP_OK
    if shutil.which("bwrap") is None:
        _BWRAP_OK = False
        return False
    try:
        probe = subprocess.run(
            [
                "bwrap",
                "--unshare-all",
                "--die-with-parent",
                "--ro-bind",
                "/usr",
                "/usr",
                "--ro-bind",
                "/lib",
                "/lib",
                "--dev",
                "/dev",
                "--proc",
                "/proc",
                "--tmpfs",
                "/tmp",
                "--dir",
                "/work",
                "--chdir",
                "/work",
                "--uid",
                "65534",
                "--gid",
                "65534",
                "/usr/bin/true" if Path("/usr/bin/true").exists() else "/bin/true",
            ],
            capture_output=True,
            text=True,
            timeout=3,
        )
        # lib64 may be required on some hosts; retry with it if needed
        if probe.returncode != 0 and Path("/lib64").exists():
            probe = subprocess.run(
                [
                    "bwrap",
                    "--unshare-all",
                    "--die-with-parent",
                    "--ro-bind",
                    "/usr",
                    "/usr",
                    "--ro-bind",
                    "/lib",
                    "/lib",
                    "--ro-bind",
                    "/lib64",
                    "/lib64",
                    "--dev",
                    "/dev",
                    "--proc",
                    "/proc",
                    "--tmpfs",
                    "/tmp",
                    "--dir",
                    "/work",
                    "--chdir",
                    "/work",
                    "--uid",
                    "65534",
                    "--gid",
                    "65534",
                    "/usr/bin/true" if Path("/usr/bin/true").exists() else "/bin/true",
                ],
                capture_output=True,
                text=True,
                timeout=3,
            )
        _BWRAP_OK = probe.returncode == 0
    except Exception:
        _BWRAP_OK = False
    return _BWRAP_OK


def _have_docker() -> bool:
    if shutil.which("docker") is None:
        return False
    try:
        probe = subprocess.run(
            ["docker", "info"],
            capture_output=True,
            text=True,
            timeout=5,
        )
        return probe.returncode == 0
    except Exception:
        return False


def toolchain_status() -> dict[str, bool]:
    return {
        "bwrap": _have_bwrap(),
        "docker": _have_docker(),
        "python": shutil.which("python3") is not None,
        "js": shutil.which("node") is not None,
        "cpp": shutil.which("g++") is not None,
        "java": shutil.which("javac") is not None and shutil.which("java") is not None,
        "go": shutil.which("go") is not None,
        "bash": shutil.which("bash") is not None,
        "sql": True,
    }


def _bwrap_prefix(work: Path) -> list[str]:
    """Minimal rootfs view + no network/pid share with host; drop to nobody."""
    binds: list[str] = []
    for path in (
        "/usr",
        "/lib",
        "/lib64",
        "/bin",
        "/sbin",
        "/etc/alternatives",
        "/etc/ld.so.cache",
        "/etc/ssl",
        "/etc/java-21-openjdk",
        "/etc/nsswitch.conf",
        "/etc/hosts",
        "/etc/resolv.conf",
    ):
        if Path(path).exists():
            binds.extend(["--ro-bind", path, path])

    for path in ("/usr/lib/go-1.22", "/usr/lib/go", "/usr/lib/jvm", "/usr/share/go-1.22"):
        if Path(path).exists():
            binds.extend(["--ro-bind", path, path])

    # Minimal identity files so some runtimes start without host /etc/passwd.
    passwd = work / ".sandbox-passwd"
    group = work / ".sandbox-group"
    if not passwd.exists():
        passwd.write_text("nobody:x:65534:65534:nobody:/work:/usr/sbin/nologin\n", encoding="utf-8")
    if not group.exists():
        group.write_text("nogroup:x:65534:\n", encoding="utf-8")

    return [
        "bwrap",
        "--unshare-all",
        "--die-with-parent",
        "--new-session",
        "--hostname",
        "sandbox",
        "--uid",
        "65534",
        "--gid",
        "65534",
        "--dev",
        "/dev",
        "--proc",
        "/proc",
        "--tmpfs",
        "/tmp",
        "--dir",
        "/work",
        "--bind",
        str(work),
        "/work",
        "--ro-bind",
        str(passwd),
        "/etc/passwd",
        "--ro-bind",
        str(group),
        "/etc/group",
        "--chdir",
        "/work",
        "--setenv",
        "HOME",
        "/work",
        "--setenv",
        "USER",
        "nobody",
        "--setenv",
        "PATH",
        "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
        "--setenv",
        "LANG",
        "C.UTF-8",
        "--setenv",
        "PYTHONDONTWRITEBYTECODE",
        "1",
        "--setenv",
        "NODE_OPTIONS",
        "--max-old-space-size=128",
        "--setenv",
        "JAVA_HOME",
        "/usr/lib/jvm/java-21-openjdk-amd64",
        "--setenv",
        "JAVA_TOOL_OPTIONS",
        JAVA_TOOL_OPTIONS,
        "--setenv",
        "GOPATH",
        "/tmp/go",
        "--setenv",
        "GOCACHE",
        "/tmp/go-cache",
        "--setenv",
        "GOTOOLCHAIN",
        "local",
        "--setenv",
        "CGO_ENABLED",
        "0",
        "--setenv",
        "GOMAXPROCS",
        "2",
        *binds,
    ]


def prepare_sources(lang: Lang, code: str, work: Path) -> tuple[Path, list[str], list[str]]:
    code = code.replace("\r\n", "\n").strip() + "\n"

    if lang == "python":
        path = work / "main.py"
        path.write_text(code, encoding="utf-8")
        return path, [], ["python3", "-I", "-S", "-B", str(path)]

    if lang == "js":
        path = work / "main.js"
        path.write_text(code, encoding="utf-8")
        return path, [], ["node", "--no-warnings", "--no-deprecation", str(path)]

    if lang == "bash":
        path = work / "main.sh"
        path.write_text(code, encoding="utf-8")
        path.chmod(0o700)
        return path, [], ["bash", "--noprofile", "--norc", str(path)]

    if lang == "sql":
        path = work / "main.sql"
        path.write_text(code, encoding="utf-8")
        runner = work / "run_sql.py"
        runner.write_text(
            textwrap.dedent(
                """\
                import sqlite3
                from pathlib import Path

                sql = Path("main.sql").read_text(encoding="utf-8")
                con = sqlite3.connect(":memory:")
                con.enable_load_extension(False)
                cur = con.cursor()
                for stmt in sql.split(";"):
                    s = stmt.strip()
                    if not s:
                        continue
                    low = s.lstrip().lower()
                    if low.startswith(("attach", "detach", "load_extension")):
                        raise SystemExit("blocked SQL")
                    cur.execute(s)
                    if low.startswith(("select", "pragma", "with")):
                        rows = cur.fetchall()
                        cols = [d[0] for d in (cur.description or [])]
                        if cols:
                            print(" | ".join(cols))
                        for row in rows:
                            print(" | ".join("" if v is None else str(v) for v in row))
                """
            ),
            encoding="utf-8",
        )
        return path, [], ["python3", "-I", "-S", "-B", str(runner)]

    if lang == "cpp":
        path = work / "main.cpp"
        if "#include" not in code:
            code = (
                "#include <iostream>\n#include <string>\n#include <vector>\n"
                "using namespace std;\n\n" + code
            )
        if "main(" not in code:
            code += "\nint main(){ return 0; }\n"
        path.write_text(code, encoding="utf-8")
        out = work / "main"
        return (
            path,
            ["g++", "-std=c++17", "-O0", "-pipe", "-fno-asm", str(path), "-o", str(out)],
            [str(out)],
        )

    if lang == "go":
        path = work / "main.go"
        if "package " not in code:
            code = "package main\n\n" + code
        if "func main(" not in code:
            code += "\nfunc main() {}\n"
        path.write_text(code, encoding="utf-8")
        return path, [], ["go", "run", str(path)]

    if lang == "java":
        path = work / "Main.java"
        if "class " not in code:
            code = (
                "public class Main {\n"
                "  public static void main(String[] args) throws Exception {\n"
                + textwrap.indent(code.rstrip(), "    ")
                + "\n  }\n}\n"
            )
        else:
            code = re.sub(r"public\s+class\s+\w+", "public class Main", code, count=1)
            if "public class Main" not in code:
                code = re.sub(r"class\s+\w+", "public class Main", code, count=1)
        path.write_text(code, encoding="utf-8")
        return (
            path,
            ["javac", *JAVA_C_FLAGS, str(path)],
            ["java", *JAVA_FLAGS, "-cp", str(work), "Main"],
        )

    if lang == "csharp":
        raise ValueError("本机沙盒暂未配置 C# 运行时")

    raise ValueError(f"不支持的语言: {lang}")


def _wrap_cmd(cmd: list[str], work: Path, prefer_bwrap: bool = True) -> list[str]:
    if prefer_bwrap and _have_bwrap():
        rewritten: list[str] = []
        work_s = str(work)
        for part in cmd:
            if part.startswith(work_s):
                rewritten.append("/work" + part[len(work_s) :])
            else:
                rewritten.append(part)
        return [*_bwrap_prefix(work), *rewritten]
    return cmd


def _require_toolchain(lang: Lang) -> str | None:
    tools = toolchain_status()
    if lang == "python" and not tools["python"]:
        return "未安装 python3"
    if lang == "js" and not tools["js"]:
        return "未安装 node"
    if lang == "cpp" and not tools["cpp"]:
        return "未安装 g++"
    if lang == "java" and not tools["java"]:
        return "未安装 javac/java"
    if lang == "go" and not tools["go"]:
        return "未安装 go"
    if lang == "bash" and not tools["bash"]:
        return "未安装 bash"
    return None


def run_local(lang: Lang, code: str, timeout: float = DEFAULT_TIMEOUT) -> RunResult:
    missing = _require_toolchain(lang)
    if missing:
        return RunResult(ok=False, status="Unsupported", stdout="", stderr=missing, engine="local")

    use_bwrap = _have_bwrap()
    # Bash is higher risk: require bubblewrap
    if lang == "bash" and not use_bwrap:
        return RunResult(
            ok=False,
            status="Blocked",
            stdout="",
            stderr="Bash 需要 bubblewrap 隔离才能运行（当前环境 bwrap 不可用）",
            engine="local",
        )

    work = Path(tempfile.mkdtemp(prefix="topc-sandbox-"))
    engine = "bwrap" if use_bwrap else "local-rlimit"
    prefer_bwrap = use_bwrap
    try:
        # nobody (65534) must write here inside bwrap
        os.chmod(work, 0o777)
        _, compile_cmd, run_cmd = prepare_sources(lang, code, work)
        t0 = time.perf_counter()

        def _exec(cmd: list[str]) -> subprocess.CompletedProcess[str]:
            nonlocal prefer_bwrap, engine
            wrapped = _wrap_cmd(cmd, work, prefer_bwrap=prefer_bwrap)
            result = _run(wrapped, cwd=work, timeout=timeout)
            # If bwrap suddenly fails (policy change), invalidate cache and retry once without it
            if (
                prefer_bwrap
                and result.returncode != 0
                and "bwrap:" in (result.stderr or "")
                and lang != "bash"
            ):
                global _BWRAP_OK
                _BWRAP_OK = False
                prefer_bwrap = False
                engine = "local-rlimit"
                return _run(cmd, cwd=work, timeout=timeout)
            return result

        if compile_cmd:
            compiled = _exec(compile_cmd)
            if compiled.returncode != 0:
                return RunResult(
                    ok=False,
                    status="Compilation Error",
                    stdout=_clip(compiled.stdout),
                    stderr=_clip(compiled.stderr or compiled.stdout),
                    time=round(time.perf_counter() - t0, 3),
                    engine=engine,
                )

        ran = _exec(run_cmd)
        elapsed = round(time.perf_counter() - t0, 3)
        ok = ran.returncode == 0
        return RunResult(
            ok=ok,
            status="Accepted" if ok else f"Runtime Error ({ran.returncode})",
            stdout=_clip(ran.stdout.rstrip("\n")),
            stderr=_clip(ran.stderr.rstrip("\n")),
            time=elapsed,
            engine=engine,
        )
    except subprocess.TimeoutExpired:
        return RunResult(
            ok=False,
            status="Time Limit Exceeded",
            stdout="",
            stderr=f"执行超时（>{timeout}s），进程组已强杀",
            engine=engine,
        )
    except Exception as exc:  # noqa: BLE001
        return RunResult(
            ok=False,
            status="Sandbox Error",
            stdout="",
            stderr=str(exc),
            engine=engine,
        )
    finally:
        shutil.rmtree(work, ignore_errors=True)


def run_docker(lang: Lang, code: str, timeout: float = DEFAULT_TIMEOUT) -> RunResult:
    if lang == "sql":
        return run_local(lang, code, timeout)
    if lang == "csharp":
        return RunResult(
            ok=False,
            status="Unsupported",
            stdout="",
            stderr="Docker 沙盒暂未配置 C# 镜像",
            engine="docker",
        )

    image = DOCKER_IMAGES.get(lang)
    if not image:
        return RunResult(
            ok=False,
            status="Unsupported",
            stdout="",
            stderr=f"无 Docker 镜像映射: {lang}",
            engine="docker",
        )

    work = Path(tempfile.mkdtemp(prefix="topc-docker-"))
    try:
        os.chmod(work, 0o777)
        prepare_sources(lang, code, work)

        if lang == "python":
            inner = "python -I -S -B /work/main.py"
        elif lang == "js":
            inner = "node --no-warnings /work/main.js"
        elif lang == "bash":
            inner = "bash --noprofile --norc /work/main.sh"
        elif lang == "cpp":
            inner = "g++ -std=c++17 -O0 -fno-asm /work/main.cpp -o /work/main && /work/main"
        elif lang == "go":
            inner = "go run /work/main.go"
        elif lang == "java":
            jf = " ".join(JAVA_FLAGS)
            jcf = " ".join(JAVA_C_FLAGS)
            inner = f"javac {jcf} /work/Main.java && java {jf} -cp /work Main"
        else:
            inner = "true"

        cmd = [
            "docker",
            "run",
            "--rm",
            "--network",
            "none",
            "--memory",
            "256m",
            "--memory-swap",
            "256m",
            "--cpus",
            "0.5",
            "--pids-limit",
            "64",
            "--read-only",
            "--tmpfs",
            "/tmp:rw,exec,nosuid,size=64m",
            "--security-opt",
            "no-new-privileges",
            "--cap-drop",
            "ALL",
            "--user",
            "65534:65534",
            "-e",
            "HOME=/work",
            "-e",
            "GOCACHE=/tmp/go-cache",
            "-e",
            "GOPATH=/tmp/go",
            "-e",
            "GOTOOLCHAIN=local",
            "-e",
            "CGO_ENABLED=0",
            "-e",
            "NODE_OPTIONS=--max-old-space-size=128",
            "-v",
            f"{work}:/work:rw",
            "-w",
            "/work",
            image,
            "sh",
            "-c",
            inner,
        ]

        t0 = time.perf_counter()
        inspect = subprocess.run(
            ["docker", "image", "inspect", image],
            capture_output=True,
            text=True,
            timeout=5,
        )
        if inspect.returncode != 0:
            pull = subprocess.run(
                ["docker", "pull", image],
                capture_output=True,
                text=True,
                timeout=120,
            )
            if pull.returncode != 0:
                return RunResult(
                    ok=False,
                    status="Docker Pull Failed",
                    stdout="",
                    stderr=_clip(pull.stderr or pull.stdout),
                    engine="docker",
                )

        ran = _run(cmd, cwd=work, timeout=timeout + 2, use_limits=False)
        elapsed = round(time.perf_counter() - t0, 3)
        ok = ran.returncode == 0
        return RunResult(
            ok=ok,
            status="Accepted" if ok else f"Runtime Error ({ran.returncode})",
            stdout=_clip(ran.stdout.rstrip("\n")),
            stderr=_clip(ran.stderr.rstrip("\n")),
            time=elapsed,
            engine="docker",
        )
    except subprocess.TimeoutExpired:
        return RunResult(
            ok=False,
            status="Time Limit Exceeded",
            stdout="",
            stderr=f"执行超时（>{timeout}s）",
            engine="docker",
        )
    except Exception as exc:  # noqa: BLE001
        return RunResult(ok=False, status="Sandbox Error", stdout="", stderr=str(exc), engine="docker")
    finally:
        shutil.rmtree(work, ignore_errors=True)


def execute(lang: Lang, code: str, mode: Mode | None = None, timeout: float = DEFAULT_TIMEOUT) -> RunResult:
    verdict = inspect_code(lang, code)
    if not verdict.ok:
        return RunResult(
            ok=False,
            status="Blocked",
            stdout="",
            stderr=verdict.reason,
            engine="policy",
        )

    timeout = max(0.5, min(float(timeout), 5.0))
    chosen: Mode = mode or ("docker" if os.getenv("SANDBOX_MODE", "local") == "docker" else "local")

    acquired = _run_slots.acquire(blocking=False)
    if not acquired:
        return RunResult(
            ok=False,
            status="Busy",
            stdout="",
            stderr=f"沙盒繁忙（并发上限 {MAX_CONCURRENT}），请稍后再试",
            engine="policy",
        )

    try:
        if chosen == "docker":
            result = run_docker(lang, code, timeout)
            if result.status == "Sandbox Error" and "docker" in (result.stderr or "").lower():
                local = run_local(lang, code, timeout)
                local.engine = f"{local.engine}-fallback"
                return local
            return result

        return run_local(lang, code, timeout)
    finally:
        _run_slots.release()
