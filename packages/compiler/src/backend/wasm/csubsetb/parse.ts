/* The C subset's parser (csubset.ts): preprocessed tokens to a CUnit, and
 * the compile-time values of `static` initializers. */
import type { CT, Expr, Declarator, Stmt, CFunc, CConst, CUnit } from "./ast.js";
import { CSubsetError } from "./error.js";
import type { Tok } from "./lex.js";
import { numLiteral } from "./literals.js";
import { preprocess } from "./preprocess.js";

/* ── parser ────────────────────────────────────────────────────────────────── */

export const TYPE_NAMES: Record<string, CT> = {
  double: "double",
  int: "int",
  int32_t: "int",
  uint32_t: "uint",
  uint64_t: "u64",
  // signed 64-bit: + - * << >> (arithmetic) and every comparison; signed
  // 64-bit / and % stay outside the subset (they refuse at the operator)
  int64_t: "i64",
  // only with a CExt: see CExt below
  elem_t: "el",
  ctx_t: "ctx",
};
export const SPECIFIERS = new Set(["static", "const", "volatile", "inline"]);

export class Parser {
  private i = 0;
  constructor(private readonly t: Tok[]) {}

  private peek(o = 0): Tok | undefined {
    return this.t[this.i + o];
  }
  private line(): number {
    return (this.t[this.i] ?? this.t[this.t.length - 1])?.line ?? 0;
  }
  private err(msg: string): never {
    throw new CSubsetError(`line ${this.line()}: ${msg} (at ${JSON.stringify(this.peek()?.v ?? "EOF")})`);
  }
  private is(v: string, o = 0): boolean {
    return this.peek(o)?.v === v && this.peek(o)?.k !== "num";
  }
  private eat(v: string): boolean {
    if (this.is(v)) {
      this.i++;
      return true;
    }
    return false;
  }
  private expect(v: string): void {
    if (!this.eat(v)) this.err(`expected ${JSON.stringify(v)}`);
  }
  private ident(): string {
    const t = this.peek();
    if (t?.k !== "id") this.err("expected a name");
    this.i++;
    return t.v;
  }

  /** At a declaration's start: specifiers then a type name. */
  private atDecl(): boolean {
    let o = 0;
    while (this.peek(o)?.k === "id" && SPECIFIERS.has(this.peek(o)!.v)) o++;
    const t = this.peek(o);
    return t?.k === "id" && Object.hasOwn(TYPE_NAMES, t.v);
  }

  /** Specifiers and the base type; returns [type, isStatic]. A `static`
   * VARIABLE must also be `const` or `volatile` (staticVar checks that): this
   * subset holds statics as compile-time constants, which mutable static state
   * is not. */
  private declSpec(): [CT, boolean, boolean] {
    let isStatic = false;
    let qualified = false;
    const spec = (): void => {
      const v = this.peek()!.v;
      if (v === "static") isStatic = true;
      if (v === "const" || v === "volatile") qualified = true;
      this.i++;
    };
    while (this.peek()?.k === "id" && SPECIFIERS.has(this.peek()!.v)) spec();
    const name = this.ident();
    const t = TYPE_NAMES[name];
    if (t === undefined) this.err(`type ${name} is outside the subset`);
    while (this.peek()?.k === "id" && SPECIFIERS.has(this.peek()!.v)) spec();
    return [t, isStatic, qualified];
  }

  private pointerTo(t: CT): CT {
    return t === "double" ? "fa" : t === "int" ? "ia" : t === "el" ? "ea" : this.err("pointer type outside the subset");
  }

  private staticVar(isStatic: boolean, qualified: boolean): void {
    if (isStatic && !qualified) {
      this.err("a static variable that is neither const nor volatile (mutable static state) is outside the subset");
    }
  }

  /** A type name inside <...> of a cast. */
  private typeName(): CT {
    while (this.peek()?.k === "id" && SPECIFIERS.has(this.peek()!.v)) this.i++;
    const name = this.ident();
    let t = TYPE_NAMES[name];
    if (t === undefined) this.err(`type ${name} is outside the subset`);
    if (this.eat("*")) t = this.pointerTo(t);
    return t;
  }

  unit(): CUnit {
    const funcs = new Map<string, CFunc>();
    const globals = new Map<string, CConst>();
    let depth = 0;
    while (this.i < this.t.length) {
      if (this.eat("namespace")) {
        if (this.peek()?.k === "id") this.i++;
        this.expect("{");
        depth++;
        continue;
      }
      if (this.eat("}")) {
        if (depth-- === 0) this.err("unbalanced }");
        continue;
      }
      if (!this.atDecl()) this.err("expected a declaration");
      const line = this.line();
      const [spec, isStatic, qualified] = this.declSpec();
      // a function answering a GC array (`int* f(...)`, bigint-src.ts)
      const t = this.is("*") && this.peek(2)?.v === "(" ? (this.i++, this.pointerTo(spec)) : spec;
      const name = this.ident();
      const fresh = (n: string): void => {
        if (funcs.has(n) || globals.has(n)) this.err(`a second file-scope definition of ${n}`);
      };
      if (this.is("(")) {
        const params = this.params();
        if (this.eat(";")) continue; // a prototype
        fresh(name);
        const body = this.block();
        funcs.set(name, { name, ret: t, params, body, line });
        continue;
      }
      // a file-scope variable: only constant scalars/arrays
      if (!isStatic) this.err("a non-static file-scope variable");
      this.staticVar(isStatic, qualified);
      const decls = this.declRest(t, name);
      for (const d of decls) {
        fresh(d.name);
        globals.set(d.name, constOf(d, line));
      }
    }
    if (depth !== 0) this.err("unbalanced namespace braces");
    return { funcs, globals };
  }

  private params(): { name: string; t: CT }[] {
    this.expect("(");
    const ps: { name: string; t: CT }[] = [];
    if (this.eat(")")) return ps;
    for (;;) {
      let [t] = this.declSpec();
      if (this.eat("*")) t = this.pointerTo(t);
      const name = this.ident();
      ps.push({ name, t });
      if (this.eat(")")) return ps;
      this.expect(",");
    }
  }

  /** Declarators after the first name, through the `;`. */
  private declRest(t: CT, first: string): Declarator[] {
    const out: Declarator[] = [];
    let name = first;
    for (;;) {
      const d: Declarator = { name, t };
      if (this.eat("[")) {
        if (this.eat("]")) d.arr = -1;
        else {
          const n = this.expr();
          if (n.k !== "num" || typeof n.v !== "number") this.err("array length must be a literal");
          d.arr = n.v;
          this.expect("]");
        }
      }
      if (this.eat("=")) {
        if (d.arr !== undefined) {
          this.expect("{");
          d.list = [];
          while (!this.eat("}")) {
            d.list.push(this.assign());
            if (!this.eat(",")) {
              this.expect("}");
              break;
            }
          }
        } else d.init = this.assign();
      }
      out.push(d);
      if (this.eat(";")) return out;
      this.expect(",");
      if (this.eat("*")) this.err("pointer declarators outside parameters");
      name = this.ident();
    }
  }

  private block(): Stmt[] {
    this.expect("{");
    const body: Stmt[] = [];
    while (!this.eat("}")) body.push(this.stmt());
    return body;
  }

  private stmt(): Stmt {
    const line = this.line();
    if (this.is("{")) return { k: "block", body: this.block() };
    if (this.atDecl()) {
      const [spec, isStatic, qualified] = this.declSpec();
      this.staticVar(isStatic, qualified);
      const t = this.eat("*") ? this.pointerTo(spec) : spec;
      const name = this.ident();
      return { k: "decl", isStatic, decls: this.declRest(t, name), line };
    }
    if (this.eat(";")) return { k: "empty" };
    if (this.eat("if")) {
      this.expect("(");
      const c = this.expr();
      this.expect(")");
      const t = this.stmt();
      if (this.eat("else")) return { k: "if", c, t, e: this.stmt() };
      return { k: "if", c, t };
    }
    if (this.eat("while")) {
      this.expect("(");
      const c = this.expr();
      this.expect(")");
      return { k: "while", c, body: this.stmt() };
    }
    if (this.eat("do")) {
      const body = this.stmt();
      if (!this.eat("while")) this.err("expected while");
      this.expect("(");
      const c = this.expr();
      this.expect(")");
      this.expect(";");
      return { k: "do", body, c };
    }
    if (this.eat("for")) {
      this.expect("(");
      let init: Stmt | undefined;
      if (this.atDecl()) {
        const [t, isStatic, qualified] = this.declSpec();
        this.staticVar(isStatic, qualified);
        init = { k: "decl", isStatic, decls: this.declRest(t, this.ident()), line };
      } else if (!this.eat(";")) {
        init = { k: "expr", e: this.expr() };
        this.expect(";");
      }
      const c = this.is(";") ? undefined : this.expr();
      this.expect(";");
      const step = this.is(")") ? undefined : this.expr();
      this.expect(")");
      return { k: "for", init, c, step, body: this.stmt() };
    }
    if (this.eat("switch")) {
      this.expect("(");
      const e = this.expr();
      this.expect(")");
      this.expect("{");
      const clauses: { labels: (number | "default")[]; body: Stmt[] }[] = [];
      while (!this.eat("}")) {
        if (this.is("case") || this.is("default")) {
          let label: number | "default";
          if (this.eat("default")) label = "default";
          else {
            this.i++;
            const v = this.expr();
            const n = v.k === "num" && typeof v.v === "number" ? v.v : this.err("case label must be an integer literal");
            label = n;
          }
          this.expect(":");
          const last = clauses[clauses.length - 1];
          if (last !== undefined && last.body.length === 0) last.labels.push(label);
          else clauses.push({ labels: [label], body: [] });
          continue;
        }
        const last = clauses[clauses.length - 1];
        if (last === undefined) this.err("a statement before the first case label");
        last.body.push(this.stmt());
      }
      return { k: "switch", e, clauses, line };
    }
    if (this.eat("break")) {
      this.expect(";");
      return { k: "break", line };
    }
    if (this.is("continue")) this.err("continue is outside the subset");
    if (this.eat("return")) {
      if (this.eat(";")) return { k: "ret", line };
      const e = this.expr();
      this.expect(";");
      return { k: "ret", e, line };
    }
    if (this.eat("goto")) {
      const label = this.ident();
      this.expect(";");
      return { k: "goto", label, line };
    }
    if (this.peek()?.k === "id" && this.is(":", 1)) {
      const label = this.ident();
      this.expect(":");
      return { k: "label", label, s: this.stmt() };
    }
    const e = this.expr();
    this.expect(";");
    return { k: "expr", e };
  }

  /* expressions, by C precedence */

  expr(): Expr {
    let e = this.assign();
    while (this.is(",")) {
      const line = this.line();
      this.i++;
      e = { k: "comma", a: e, b: this.assign(), line };
    }
    return e;
  }

  private assign(): Expr {
    const a = this.cond();
    const op = this.peek();
    if (op?.k === "p" && ["=", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<=", ">>="].includes(op.v)) {
      this.i++;
      if (a.k !== "id" && a.k !== "idx") this.err("assignment to a non-lvalue");
      return { k: "asg", op: op.v, a, b: this.assign(), line: op.line };
    }
    return a;
  }

  private cond(): Expr {
    const c = this.binary(0);
    if (this.is("?")) {
      const line = this.line();
      this.i++;
      const a = this.expr();
      this.expect(":");
      const b = this.cond();
      return { k: "cond", c, a, b, line };
    }
    return c;
  }

  private static readonly LEVELS: string[][] = [
    ["||"], ["&&"], ["|"], ["^"], ["&"], ["==", "!="], ["<", ">", "<=", ">="], ["<<", ">>"], ["+", "-"], ["*", "/", "%"],
  ];

  private binary(level: number): Expr {
    if (level === Parser.LEVELS.length) return this.unary();
    let a = this.binary(level + 1);
    for (;;) {
      const op = this.peek();
      if (op?.k !== "p" || !Parser.LEVELS[level]!.includes(op.v)) return a;
      this.i++;
      a = { k: "bin", op: op.v, a, b: this.binary(level + 1), line: op.line };
    }
  }

  private unary(): Expr {
    const t = this.peek();
    const line = this.line();
    if (t?.k === "p") {
      if (t.v === "-" || t.v === "+" || t.v === "!" || t.v === "~") {
        this.i++;
        return { k: "un", op: t.v, a: this.unary(), line };
      }
      if (t.v === "++" || t.v === "--") {
        this.i++;
        const a = this.unary();
        if (a.k !== "id") this.err("++/-- on a non-variable");
        return { k: "inc", pre: true, d: t.v === "++" ? 1 : -1, a, line };
      }
      if (t.v === "*") {
        // only `*const_cast<volatile double*>(&lvalue)`: a volatile read
        this.i++;
        if (!this.eat("const_cast")) this.err("pointer dereference outside the subset");
        this.expect("<");
        this.typeName();
        this.expect(">");
        this.expect("(");
        this.expect("&");
        const lv = this.unary();
        this.expect(")");
        if (lv.k !== "idx" && lv.k !== "id") this.err("address of a non-lvalue");
        return lv;
      }
      if (t.v === "(" && this.peek(1)?.k === "id" && Object.hasOwn(TYPE_NAMES, this.peek(1)!.v)) {
        // `(T)x` between arithmetic types is exactly static_cast<T>(x)
        // (bigint-src.ts); a pointer cast stays outside the subset
        const line = this.line();
        this.i++;
        const to = this.typeName();
        if (to === "fa" || to === "ia" || to === "ea") this.err("pointer casts are outside the subset");
        this.expect(")");
        return { k: "cast", t: to, a: this.unary(), line };
      }
    }
    return this.postfix(this.primary());
  }

  private postfix(e: Expr): Expr {
    for (;;) {
      const line = this.line();
      if (this.eat("[")) {
        const i = this.expr();
        this.expect("]");
        e = { k: "idx", a: e, i, line };
        continue;
      }
      if (this.is("++") || this.is("--")) {
        const d = this.peek()!.v === "++" ? 1 : -1;
        this.i++;
        if (e.k !== "id") this.err("++/-- on a non-variable");
        e = { k: "inc", pre: false, d, a: e, line };
        continue;
      }
      return e;
    }
  }

  private templArgType(): CT {
    this.expect("<");
    const t = this.typeName();
    this.expect(">");
    return t;
  }

  private callArgs(): Expr[] {
    this.expect("(");
    const args: Expr[] = [];
    if (this.eat(")")) return args;
    for (;;) {
      args.push(this.assign());
      if (this.eat(")")) return args;
      this.expect(",");
    }
  }

  private primary(): Expr {
    const t = this.peek();
    const line = this.line();
    if (t === undefined) this.err("unexpected end");
    if (t.k === "num") {
      this.i++;
      return numLiteral(t.v, line);
    }
    if (this.eat("(")) {
      const e = this.expr();
      this.expect(")");
      return e;
    }
    if (t.k !== "id") this.err("expected an expression");
    this.i++;
    switch (t.v) {
      case "static_cast": {
        const to = this.templArgType();
        const [a] = this.oneArg();
        return { k: "cast", t: to, a, line };
      }
      case "base": {
        this.expect("::");
        if (!this.eat("bit_cast")) this.err("only base::bit_cast is in the subset");
        const to = this.templArgType();
        const [a] = this.oneArg();
        return { k: "bitcast", t: to, a, line };
      }
      case "std": {
        this.expect("::");
        if (!this.eat("numeric_limits")) this.err("only std::numeric_limits is in the subset");
        if (this.templArgType() !== "double") this.err("numeric_limits of a non-double");
        this.expect("::");
        const which = this.ident();
        this.expect("(");
        this.expect(")");
        if (which === "signaling_NaN") return { k: "lim", v: "snan", line };
        if (which === "quiet_NaN") return { k: "lim", v: "qnan", line };
        if (which === "infinity") return { k: "lim", v: "inf", line };
        return this.err(`numeric_limits<double>::${which} is outside the subset`);
      }
      case "NegateWithWraparound": {
        const ty = this.templArgType();
        return { k: "wrap", op: "neg", t: ty, args: this.callArgs(), line };
      }
      case "false":
      case "true":
        return { k: "num", t: "int", v: t.v === "true" ? 1 : 0, line };
      case "SubWithWraparound":
        return { k: "wrap", op: "sub", t: "int", args: this.callArgs(), line };
      default:
        break;
    }
    if (this.is("(")) return { k: "call", name: t.v, args: this.callArgs(), line };
    return { k: "id", name: t.v, line };
  }

  private oneArg(): [Expr] {
    const args = this.callArgs();
    if (args.length !== 1) this.err("expected one argument");
    return [args[0]!];
  }
}

/** The compile-time value of a `static` declarator's initializer. */
export function constOf(d: Declarator, line: number): CConst {
  const val = (e: Expr): number | bigint => {
    if (e.k === "num") return convertConst(e.v, e.t, d.t);
    if (e.k === "un" && e.op === "-" && e.a.k === "num") {
      if (e.a.t === "double") return convertConst(-(e.a.v as number), "double", d.t);
      return convertConst(-BigInt(e.a.v), e.a.t, d.t);
    }
    throw new CSubsetError(`line ${line}: ${d.name}: initializer is not a literal`);
  };
  if (d.arr !== undefined) {
    // tables live in i32 or f64 GC arrays: any other element type would be stored wrongly
    if (d.t !== "int" && d.t !== "double") {
      throw new CSubsetError(`line ${line}: static table ${d.name} of ${d.t} (only int/int32_t and double tables are in the subset)`);
    }
    if (d.list === undefined) throw new CSubsetError(`line ${line}: static array ${d.name} without initializer`);
    if (d.arr >= 0 && d.arr !== d.list.length) throw new CSubsetError(`line ${line}: ${d.name}: partial initializer`);
    return { t: d.t, vals: d.list.map(val) };
  }
  if (d.init === undefined) throw new CSubsetError(`line ${line}: static ${d.name} without initializer`);
  return { t: d.t, v: val(d.init) };
}

export function convertConst(v: number | bigint, from: CT, to: CT): number | bigint {
  if (to === "double") return typeof v === "bigint" ? Number(v) : v;
  if (from === "double") throw new CSubsetError(`a floating initializer for an integer constant`);
  const b = BigInt(v);
  if (to === "int") return Number(BigInt.asIntN(32, b));
  if (to === "uint") return Number(BigInt.asUintN(32, b));
  return BigInt.asUintN(64, b);
}

export function parseC(src: string, predefined: Record<string, string>): CUnit {
  return new Parser(preprocess(src, predefined)).unit();
}
