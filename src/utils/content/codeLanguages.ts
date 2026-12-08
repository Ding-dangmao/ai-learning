/** Programming languages for code-focused content preferences */
export const CODE_LANGUAGE_OPTIONS = [
  { value: "auto", labelKey: "langAuto" as const },
  { value: "c", labelKey: "langC" as const },
  { value: "cpp", labelKey: "langCpp" as const },
  { value: "python", labelKey: "langPython" as const },
  { value: "java", labelKey: "langJava" as const },
  { value: "javascript", labelKey: "langJavaScript" as const },
  { value: "typescript", labelKey: "langTypeScript" as const },
  { value: "go", labelKey: "langGo" as const },
  { value: "rust", labelKey: "langRust" as const },
  { value: "csharp", labelKey: "langCSharp" as const },
  { value: "shell", labelKey: "langShell" as const },
  { value: "sql", labelKey: "langSql" as const },
] as const;

export type CodeLanguage = (typeof CODE_LANGUAGE_OPTIONS)[number]["value"];

export const CODE_LANGUAGE_PROMPT_LABELS: Record<CodeLanguage, string> = {
  auto: "Match the topic / textbook language automatically",
  c: "C",
  cpp: "C++",
  python: "Python",
  java: "Java",
  javascript: "JavaScript",
  typescript: "TypeScript",
  go: "Go",
  rust: "Rust",
  csharp: "C#",
  shell: "Shell / Bash",
  sql: "SQL",
};

export function isCodeLanguage(value: unknown): value is CodeLanguage {
  return (
    typeof value === "string" &&
    CODE_LANGUAGE_OPTIONS.some((o) => o.value === value)
  );
}
