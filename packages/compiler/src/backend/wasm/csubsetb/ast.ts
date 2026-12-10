/* The C subset's AST (csubset.ts): its types, expressions, statements,
 * functions, constants and the parsed unit. */

/* ── AST ───────────────────────────────────────────────────────────────────── */

/** C scalar and reference types: int/int32_t = "int", uint32_t = "uint",
 * long = "i64", uint64_t = "u64"; "fa"/"ia" are double / int32 arrays. */
export type CT = "double" | "int" | "uint" | "i64" | "u64" | "fa" | "ia" | "el" | "ea" | "ctx";

export type Expr =
  | { k: "num"; t: CT; v: number | bigint; line: number }
  | { k: "id"; name: string; line: number }
  | { k: "bin"; op: string; a: Expr; b: Expr; line: number }
  | { k: "un"; op: string; a: Expr; line: number }
  | { k: "asg"; op: string; a: Expr; b: Expr; line: number }
  | { k: "inc"; pre: boolean; d: 1 | -1; a: Expr; line: number }
  | { k: "cond"; c: Expr; a: Expr; b: Expr; line: number }
  | { k: "call"; name: string; args: Expr[]; line: number }
  | { k: "idx"; a: Expr; i: Expr; line: number }
  | { k: "cast"; t: CT; a: Expr; line: number }
  | { k: "bitcast"; t: CT; a: Expr; line: number }
  | { k: "wrap"; op: "neg" | "sub"; t: CT; args: Expr[]; line: number }
  | { k: "lim"; v: "snan" | "qnan" | "inf"; line: number }
  | { k: "comma"; a: Expr; b: Expr; line: number };

export interface Declarator {
  name: string;
  t: CT;
  /** array length for a local array; -1 for `[]` sized by its initializer */
  arr?: number;
  init?: Expr;
  list?: Expr[];
}

export type Stmt =
  | { k: "block"; body: Stmt[] }
  | { k: "decl"; isStatic: boolean; decls: Declarator[]; line: number }
  | { k: "expr"; e: Expr }
  | { k: "if"; c: Expr; t: Stmt; e?: Stmt }
  | { k: "while"; c: Expr; body: Stmt }
  | { k: "do"; body: Stmt; c: Expr }
  | { k: "for"; init: Stmt | undefined; c: Expr | undefined; step: Expr | undefined; body: Stmt }
  | { k: "switch"; e: Expr; clauses: { labels: (number | "default")[]; body: Stmt[] }[]; line: number }
  | { k: "break"; line: number }
  | { k: "ret"; e?: Expr; line: number }
  | { k: "goto"; label: string; line: number }
  | { k: "label"; label: string; s: Stmt }
  | { k: "empty" };

export interface CFunc {
  name: string;
  ret: CT;
  params: { name: string; t: CT }[];
  body: Stmt[];
  line: number;
}

export interface CConst {
  t: CT;
  v?: number | bigint;
  vals?: (number | bigint)[];
}

export interface CUnit {
  funcs: Map<string, CFunc>;
  globals: Map<string, CConst>;
}
