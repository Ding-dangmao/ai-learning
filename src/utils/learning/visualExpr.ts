/**
 * Whitelist expression evaluator for Mechanism Explorer.
 * Supports: numbers, ids, + - * / , min/max, comparisons, ternary, (), single-quoted strings.
 * No property access, no function calls beyond min/max, no arbitrary JS.
 */

export type ExprValue = number | string | boolean;

type Tok =
  | { t: "num"; v: number }
  | { t: "str"; v: string }
  | { t: "id"; v: string }
  | { t: "op"; v: string }
  | { t: "punc"; v: string };

const OP_CHARS = new Set(["+", "-", "*", "/", "<", ">", "=", "!", "?", ":"]);

function tokenize(src: string): Tok[] {
  const s = String(src || "").trim();
  const out: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === "'" || c === '"') {
      const q = c;
      i++;
      let buf = "";
      while (i < s.length && s[i] !== q) {
        if (s[i] === "\\" && i + 1 < s.length) {
          buf += s[i + 1];
          i += 2;
          continue;
        }
        buf += s[i++];
      }
      if (s[i] === q) i++;
      out.push({ t: "str", v: buf });
      continue;
    }
    if (/[0-9.]/.test(c)) {
      let buf = c;
      i++;
      while (i < s.length && /[0-9.]/.test(s[i])) buf += s[i++];
      const n = Number(buf);
      if (!Number.isFinite(n)) throw new Error(`bad number ${buf}`);
      out.push({ t: "num", v: n });
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let buf = c;
      i++;
      while (i < s.length && /[A-Za-z0-9_]/.test(s[i])) buf += s[i++];
      out.push({ t: "id", v: buf });
      continue;
    }
    if (c === "(" || c === ")" || c === ",") {
      out.push({ t: "punc", v: c });
      i++;
      continue;
    }
    if (OP_CHARS.has(c)) {
      let buf = c;
      i++;
      if (
        (c === "<" || c === ">" || c === "=" || c === "!") &&
        i < s.length &&
        s[i] === "="
      ) {
        buf += "=";
        i++;
      }
      out.push({ t: "op", v: buf });
      continue;
    }
    throw new Error(`unexpected char ${c}`);
  }
  return out;
}

class Parser {
  private i = 0;
  constructor(
    private toks: Tok[],
    private env: Record<string, ExprValue>,
  ) {}

  private peek(): Tok | undefined {
    return this.toks[this.i];
  }
  private take(): Tok {
    const t = this.toks[this.i++];
    if (!t) throw new Error("unexpected end");
    return t;
  }
  private matchOp(v: string): boolean {
    const t = this.peek();
    if (t?.t === "op" && t.v === v) {
      this.i++;
      return true;
    }
    return false;
  }
  private matchPunc(v: string): boolean {
    const t = this.peek();
    if (t?.t === "punc" && t.v === v) {
      this.i++;
      return true;
    }
    return false;
  }

  parse(): ExprValue {
    const v = this.parseTernary();
    if (this.i < this.toks.length) throw new Error("trailing tokens");
    return v;
  }

  private parseTernary(): ExprValue {
    const cond = this.parseOr();
    if (this.matchOp("?")) {
      const a = this.parseTernary();
      if (!this.matchOp(":")) throw new Error("expected :");
      const b = this.parseTernary();
      return this.truthy(cond) ? a : b;
    }
    return cond;
  }

  private parseOr(): ExprValue {
    // no || — use comparisons only; keep chain as compare
    return this.parseCompare();
  }

  private parseCompare(): ExprValue {
    const left = this.parseAdd();
    const t = this.peek();
    if (t?.t === "op" && ["<", ">", "<=", ">=", "==", "!="].includes(t.v)) {
      const op = this.take().v;
      const right = this.parseAdd();
      const ln = this.asNum(left);
      const rn = this.asNum(right);
      switch (op) {
        case "<":
          return ln < rn;
        case ">":
          return ln > rn;
        case "<=":
          return ln <= rn;
        case ">=":
          return ln >= rn;
        case "==":
          return left === right || ln === rn;
        case "!=":
          return left !== right && ln !== rn;
      }
    }
    return left;
  }

  private parseAdd(): ExprValue {
    let left = this.parseMul();
    while (this.peek()?.t === "op" && (this.peek()!.v === "+" || this.peek()!.v === "-")) {
      const op = this.take().v;
      const right = this.parseMul();
      if (op === "+" && (typeof left === "string" || typeof right === "string")) {
        left = `${this.asStr(left)}${this.asStr(right)}`;
      } else if (op === "+") {
        left = this.asNum(left) + this.asNum(right);
      } else {
        left = this.asNum(left) - this.asNum(right);
      }
    }
    return left;
  }

  private parseMul(): ExprValue {
    let left = this.parseUnary();
    while (this.peek()?.t === "op" && (this.peek()!.v === "*" || this.peek()!.v === "/")) {
      const op = this.take().v;
      const right = this.parseUnary();
      if (op === "*") left = this.asNum(left) * this.asNum(right);
      else {
        const d = this.asNum(right);
        left = d === 0 ? 0 : this.asNum(left) / d;
      }
    }
    return left;
  }

  private parseUnary(): ExprValue {
    if (this.matchOp("-")) return -this.asNum(this.parseUnary());
    if (this.matchOp("+")) return this.asNum(this.parseUnary());
    if (this.matchOp("!")) return !this.truthy(this.parseUnary());
    return this.parsePrimary();
  }

  private parsePrimary(): ExprValue {
    const t = this.peek();
    if (!t) throw new Error("unexpected end");
    if (t.t === "num") {
      this.i++;
      return t.v;
    }
    if (t.t === "str") {
      this.i++;
      return t.v;
    }
    if (t.t === "id") {
      this.i++;
      if (t.v === "min" || t.v === "max") {
        if (!this.matchPunc("(")) throw new Error(`expected ( after ${t.v}`);
        const args: number[] = [];
        args.push(this.asNum(this.parseTernary()));
        while (this.matchPunc(",")) args.push(this.asNum(this.parseTernary()));
        if (!this.matchPunc(")")) throw new Error("expected )");
        if (!args.length) return 0;
        return t.v === "min" ? Math.min(...args) : Math.max(...args);
      }
      if (t.v === "true") return true;
      if (t.v === "false") return false;
      if (!(t.v in this.env)) throw new Error(`unknown id ${t.v}`);
      return this.env[t.v];
    }
    if (this.matchPunc("(")) {
      const v = this.parseTernary();
      if (!this.matchPunc(")")) throw new Error("expected )");
      return v;
    }
    throw new Error("bad primary");
  }

  private asNum(v: ExprValue): number {
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "boolean") return v ? 1 : 0;
    if (typeof v === "string") {
      const n = Number(v);
      return Number.isFinite(n) ? n : 0;
    }
    return 0;
  }

  private asStr(v: ExprValue): string {
    if (typeof v === "string") return v;
    if (typeof v === "boolean") return v ? "true" : "false";
    if (typeof v === "number") {
      return Number.isInteger(v) ? String(v) : v.toFixed(1).replace(/\.0$/, "");
    }
    return "";
  }

  private truthy(v: ExprValue): boolean {
    if (typeof v === "boolean") return v;
    if (typeof v === "number") return v !== 0;
    if (typeof v === "string") return v.length > 0;
    return false;
  }
}

/** Evaluate expression against env. Returns null on failure. */
export function evalExpr(
  expr: string,
  env: Record<string, ExprValue>,
): ExprValue | null {
  try {
    const toks = tokenize(expr);
    if (!toks.length) return null;
    return new Parser(toks, env).parse();
  } catch {
    return null;
  }
}

export function evalNumber(
  expr: string,
  env: Record<string, ExprValue>,
  fallback = 0,
): number {
  const v = evalExpr(expr, env);
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "string") {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}

export function evalString(
  expr: string,
  env: Record<string, ExprValue>,
  fallback = "—",
): string {
  const v = evalExpr(expr, env);
  if (v == null) return fallback;
  if (typeof v === "string") return v;
  if (typeof v === "number") {
    return Number.isInteger(v) ? String(v) : String(Math.round(v * 10) / 10);
  }
  return v ? "true" : "false";
}

/** Interpolate {{id}} placeholders using env. */
export function interpolateInsight(
  template: string,
  env: Record<string, ExprValue>,
): string {
  return String(template || "").replace(/\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g, (_m, id) => {
    const v = env[id];
    if (v == null) return "—";
    if (typeof v === "number") {
      return Number.isInteger(v) ? String(v) : String(Math.round(v * 10) / 10);
    }
    if (typeof v === "boolean") return v ? "是" : "否";
    return String(v);
  });
}

/** Collect identifier references (excluding min/max/true/false). */
export function collectExprIds(expr: string): string[] {
  try {
    const toks = tokenize(expr);
    const skip = new Set(["min", "max", "true", "false"]);
    const ids: string[] = [];
    for (const t of toks) {
      if (t.t === "id" && !skip.has(t.v) && !ids.includes(t.v)) ids.push(t.v);
    }
    return ids;
  } catch {
    return [];
  }
}
