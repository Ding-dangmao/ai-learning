/** Client for TOPC article code sandbox (proxied via /sandbox-api). */

export type SandboxLang = "cpp" | "java" | "python" | "go" | "js" | "csharp" | "bash" | "sql";

/** Fence languages we expose "Run" for in articles (basic syntax). */
const ARTICLE_RUNNABLE = new Set([
  "python",
  "py",
  "javascript",
  "js",
  "typescript",
  "ts",
  "cpp",
  "c++",
  "c",
  "sql",
]);

const WINSOCK_HINT =
  /\bwinsock2?\.h\b|\bWSAStartup\b|\bSOCKET\b|\bWSAGetLastError\b|\bclosesocket\b/i;

export function normalizeSandboxLang(fenceLang: string): SandboxLang | null {
  const l = (fenceLang || "").toLowerCase().trim();
  if (l === "python" || l === "py") return "python";
  if (l === "javascript" || l === "js" || l === "typescript" || l === "ts") return "js";
  if (l === "cpp" || l === "c++" || l === "c") return "cpp";
  if (l === "sql") return "sql";
  if (l === "java") return "java";
  if (l === "go" || l === "golang") return "go";
  if (l === "bash" || l === "shell" || l === "sh") return "bash";
  if (l === "csharp" || l === "cs" || l === "c#") return "csharp";
  return null;
}

export function isArticleRunnable(fenceLang: string, code: string): boolean {
  const l = (fenceLang || "").toLowerCase();
  if (!ARTICLE_RUNNABLE.has(l)) return false;
  if ((l === "cpp" || l === "c++" || l === "c") && WINSOCK_HINT.test(code)) {
    return false;
  }
  return true;
}

export function prepareCode(lang: SandboxLang, code: string): string {
  const trimmed = code.replace(/\r\n/g, "\n").trim();

  if (lang === "cpp") {
    let next = trimmed;
    if (!/#include\s*</.test(next)) {
      next =
        "#include <iostream>\n#include <string>\n#include <vector>\nusing namespace std;\n\n" +
        next;
    }
    if (!/\bmain\s*\(/.test(next)) {
      next +=
        "\n\nint main() {\n  // 片段示例：请补充可执行逻辑与输出\n  return 0;\n}\n";
    }
    return next;
  }

  if (lang === "java") {
    if (/public\s+class\s+\w+/.test(trimmed)) {
      return trimmed.replace(/public\s+class\s+\w+/, "public class Main");
    }
    if (/class\s+\w+/.test(trimmed) && !/public\s+class/.test(trimmed)) {
      return trimmed.replace(/class\s+\w+/, "public class Main");
    }
    return `public class Main {\n  public static void main(String[] args) throws Exception {\n${indent(trimmed, 4)}\n  }\n}\n`;
  }

  if (lang === "go") {
    let next = trimmed;
    if (!/^package\s+/m.test(next)) next = "package main\n\n" + next;
    if (!/\bfunc\s+main\s*\(/.test(next)) {
      next += "\n\nfunc main() {\n  // 片段示例：请补充可执行逻辑与输出\n}\n";
    }
    if (/\bfmt\./.test(next) && !/"fmt"/.test(next)) {
      next = next.replace(/package main\n/, 'package main\n\nimport "fmt"\n');
    }
    return next;
  }

  return trimmed;
}

function indent(text: string, spaces: number): string {
  const pad = " ".repeat(spaces);
  return text
    .split("\n")
    .map((line) => (line ? pad + line : line))
    .join("\n");
}

export interface RunResult {
  ok: boolean;
  status: string;
  stdout: string;
  stderr: string;
  time?: string;
  engine?: string;
}

const API_BASE = "/sandbox-api";

export async function runCode(fenceLang: string, code: string): Promise<RunResult> {
  const lang = normalizeSandboxLang(fenceLang);
  if (!lang) {
    return {
      ok: false,
      status: "不支持",
      stdout: "",
      stderr: `暂不支持在线运行 ${fenceLang}`,
      engine: "policy",
    };
  }

  if (!isArticleRunnable(fenceLang, code) && !(lang === "java" || lang === "go" || lang === "bash")) {
    return {
      ok: false,
      status: "不支持",
      stdout: "",
      stderr: "该代码块不适合在线运行（例如 Windows 网络 API）",
      engine: "policy",
    };
  }

  try {
    const health = await fetch(`${API_BASE}/health`, { method: "GET" });
    if (!health.ok) {
      return {
        ok: false,
        status: "沙盒不可用",
        stdout: "",
        stderr: `健康检查失败 (${health.status})`,
        engine: "local",
      };
    }

    const res = await fetch(`${API_BASE}/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        language: lang,
        code: prepareCode(lang, code),
      }),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`sandbox ${res.status}: ${text.slice(0, 200)}`);
    }

    const data = (await res.json()) as {
      ok: boolean;
      status: string;
      stdout: string;
      stderr: string;
      time?: number | null;
      engine?: string;
    };

    return {
      ok: data.ok,
      status: data.status,
      stdout: data.stdout ?? "",
      stderr: data.stderr ?? "",
      time: data.time != null ? String(data.time) : undefined,
      engine: data.engine,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      status: "沙盒不可用",
      stdout: "",
      stderr: msg,
      engine: "local",
    };
  }
}
