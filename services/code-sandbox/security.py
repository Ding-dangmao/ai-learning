"""Static checks against obviously malicious sandbox payloads."""

from __future__ import annotations

import re
from dataclasses import dataclass

from sandbox_types import Lang

MAX_CODE_BYTES = 40_000
MAX_LINES = 800


@dataclass
class SecurityVerdict:
    ok: bool
    reason: str = ""


COMMON_DENY = [
    (r"(?i)\bcurl\b|\bwget\b|\bnc\b|\bncat\b|\bnetcat\b|\bsocat\b", "禁止网络工具"),
    (r"(?i)\bchmod\b|\bchown\b|\bmkfs\b|\bmount\b|\bumount\b", "禁止系统权限操作"),
    (r"(?i)/etc/passwd|/etc/shadow|/proc/|/sys/|/dev/[sd]|/root/|/home/", "禁止访问敏感路径"),
    (r"(?i)\brm\s+-rf\s+/|\bdd\s+if=", "禁止破坏性系统命令"),
    (r"(?i)\bcrontab\b|\bsystemctl\b|\bservice\b|\bkill\s+-9\s+1\b", "禁止控制系统服务"),
    (r":\(\)\s*\{\s*:\|:&\s*\}\s*;?", "禁止 fork bomb"),
    (r"(?i)\bbase64\s+-d\b|\bopenssl\s+enc\b", "禁止隐蔽载荷解码"),
]

PYTHON_DENY = [
    (
        r"(?i)\bimport\s+(os|sys|subprocess|socket|ctypes|multiprocessing|signal|shutil|pathlib|urllib|requests|httpx|ftplib|telnetlib|webbrowser|importlib|pty|fcntl|resource|pickle|marshal|code|codeop|builtins)\b",
        "Python 禁止高危模块",
    ),
    (
        r"(?i)\bfrom\s+(os|sys|subprocess|socket|ctypes|multiprocessing|urllib|requests|httpx|importlib|builtins)\b",
        "Python 禁止高危模块",
    ),
    (r"(?i)\b__import__\s*\(|\beval\s*\(|\bexec\s*\(|\bcompile\s*\(", "Python 禁止动态执行"),
    (r"(?i)\binput\s*\(", "Python 禁止交互输入"),
    (r"(?i)\bopen\s*\(\s*['\"]/", "Python 禁止打开绝对路径"),
    (r"(?i)\bgetattr\s*\(\s*(builtins|__builtins__)", "Python 禁止反射绕过"),
]

JS_DENY = [
    (r"(?i)\brequire\s*\(\s*['\"]child_process['\"]", "JS 禁止 child_process"),
    (r"(?i)\brequire\s*\(\s*['\"]fs['\"]|\brequire\s*\(\s*['\"]fs/promises['\"]", "JS 禁止 fs"),
    (
        r"(?i)\brequire\s*\(\s*['\"]net['\"]|\brequire\s*\(\s*['\"]http['\"]|\brequire\s*\(\s*['\"]https['\"]|\brequire\s*\(\s*['\"]dgram['\"]|\brequire\s*\(\s*['\"]dns['\"]",
        "JS 禁止网络模块",
    ),
    (r"(?i)\brequire\s*\(\s*['\"]worker_threads['\"]|\brequire\s*\(\s*['\"]vm['\"]", "JS 禁止 worker/vm"),
    (r"(?i)\bprocess\.env\b|\bprocess\.exit\b|\bprocess\.kill\b|\bprocess\.binding\b", "JS 禁止 process 敏感操作"),
    (r"(?i)\beval\s*\(|\bFunction\s*\(|\bWebAssembly\b", "JS 禁止动态执行"),
]

CPP_DENY = [
    (
        r"(?i)#\s*include\s*<\s*(unistd|sys/socket|sys/wait|fcntl|signal|dlfcn)\.h\s*>",
        "C++ 禁止系统调用头文件",
    ),
    (r"(?i)\bsystem\s*\(|\bpopen\s*\(|\bfork\s*\(|\bexecl?\b|\bdlopen\s*\(", "C++ 禁止进程/动态库调用"),
    (r"(?i)\bsocket\s*\(|\bconnect\s*\(", "C++ 禁止网络调用"),
]

JAVA_DENY = [
    (r"(?i)\bRuntime\.getRuntime\b|\bProcessBuilder\b", "Java 禁止进程创建"),
    (r"(?i)\bjava\.net\b|\bSocket\b|\bURLConnection\b|\bHttpClient\b", "Java 禁止网络类"),
    (
        r"(?i)\bjava\.nio\.file\b|\bFile(Input|Output)Stream\b|\bRandomAccessFile\b",
        "Java 禁止文件 IO",
    ),
    (r"(?i)\bSystem\.exit\b|\bSystem\.getenv\b", "Java 禁止敏感 System 调用"),
]

GO_DENY = [
    (r"(?i)\"os/exec\"|\"syscall\"|\"net\"|\"net/http\"|\"unsafe\"", "Go 禁止高危包"),
    (r"(?i)\bos\.Open\b|\bos\.Create\b|\bos\.Remove\b|\bos\.Exit\b", "Go 禁止文件/退出操作"),
    (r"(?i)\bexec\.Command\b|\bhttp\.(Get|Post|ListenAndServe)\b", "Go 禁止命令执行/网络"),
]

BASH_DENY = [
    (
        r"(?i)\b(curl|wget|nc|ncat|ssh|scp|ftp|python|perl|ruby|node|php)\b",
        "Bash 禁止外部解释器/网络",
    ),
    (r"(?i)\b>\s*/|\bee\s+/", "Bash 禁止写系统路径"),
    (r"(?i)`|\$\(", "Bash 禁止命令替换"),
    (r"(?i)\bsource\b|\b\.\s+/", "Bash 禁止 source"),
    (r"(?i)\bexport\b|\benv\b|\bexec\b|\beval\b", "Bash 禁止环境/动态执行"),
]

SQL_DENY = [
    (r"(?i)\battach\b|\bdetach\b|\bload_extension\b", "SQL 禁止扩展/附加库"),
    (r"(?i)\bpragma\s+(database_list|writable_schema|temp_store_directory)", "SQL 禁止危险 PRAGMA"),
]

LANG_DENY: dict[Lang, list[tuple[str, str]]] = {
    "python": PYTHON_DENY,
    "js": JS_DENY,
    "cpp": CPP_DENY,
    "java": JAVA_DENY,
    "go": GO_DENY,
    "bash": BASH_DENY,
    "sql": SQL_DENY,
    "csharp": [],
}


def inspect_code(lang: Lang, code: str) -> SecurityVerdict:
    if not code or not code.strip():
        return SecurityVerdict(False, "代码为空")

    raw = code.encode("utf-8", errors="ignore")
    if len(raw) > MAX_CODE_BYTES:
        return SecurityVerdict(False, f"代码过长（>{MAX_CODE_BYTES} bytes）")

    if len(code.splitlines()) > MAX_LINES:
        return SecurityVerdict(False, f"行数过多（>{MAX_LINES}）")

    if "\x00" in code:
        return SecurityVerdict(False, "禁止二进制/空字节内容")

    for pattern, reason in COMMON_DENY + LANG_DENY.get(lang, []):
        if re.search(pattern, code):
            return SecurityVerdict(False, f"安全策略拒绝：{reason}")

    if lang == "bash" and len(code) > 2000:
        return SecurityVerdict(False, "Bash 脚本过长")

    return SecurityVerdict(True)
