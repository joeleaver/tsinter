/* The C subset's preprocessor (csubset.ts): #define / #undef with
 * rescanning, #if / #else / #endif, and macro expansion over the lexer's
 * tokens. */
import { CSubsetError } from "./error.js";
import { type Tok, lex } from "./lex.js";
import { intLiteral } from "./literals.js";

/* ── preprocessor ──────────────────────────────────────────────────────────── */

export interface Macro {
  params: string[] | null; // null: object-like
  body: Tok[];
}

export type PpItem = Tok | { define: string; macro: Macro | null };

export function isEvent(x: PpItem): x is { define: string; macro: Macro | null } {
  return (x as { define?: string }).define !== undefined;
}

export function preprocess(src: string, predefined: Record<string, string>): Tok[] {
  const toks = lex(src);
  const lines: Tok[][] = [[]];
  for (const t of toks) {
    if (t.k === "nl") lines.push([]);
    else lines[lines.length - 1]!.push(t);
  }
  const defined = new Set<string>(Object.keys(predefined));
  const items: PpItem[] = [];
  for (const [name, body] of Object.entries(predefined)) {
    items.push({ define: name, macro: { params: null, body: lex(body).filter((t) => t.k !== "nl") } });
  }
  // #if stack: whether the current group is live, whether a branch was taken
  const conds: { live: boolean; taken: boolean; parentLive: boolean }[] = [];
  const live = (): boolean => conds.length === 0 || conds[conds.length - 1]!.live;
  const evalIf = (ts: Tok[], line: number): boolean => {
    let i = 0;
    const prim = (): number => {
      const t = ts[i++];
      if (t === undefined) throw new CSubsetError(`line ${line}: truncated #if`);
      if (t.v === "!") return prim() ? 0 : 1;
      if (t.v === "(") {
        const v = or();
        if (ts[i++]?.v !== ")") throw new CSubsetError(`line ${line}: #if: expected )`);
        return v;
      }
      if (t.v === "defined") {
        const paren = ts[i]?.v === "(";
        if (paren) i++;
        const name = ts[i++];
        if (name?.k !== "id") throw new CSubsetError(`line ${line}: #if defined: expected a name`);
        if (paren && ts[i++]?.v !== ")") throw new CSubsetError(`line ${line}: #if defined: expected )`);
        return defined.has(name.v) ? 1 : 0;
      }
      if (t.k === "num") return Number(intLiteral(t.v, line).v); // suffixes as C reads them; a float refuses
      if (t.k === "id") {
        if (defined.has(t.v)) throw new CSubsetError(`line ${line}: #if over a defined macro's value is outside the subset`);
        return 0;
      }
      throw new CSubsetError(`line ${line}: #if: unexpected ${t.v}`);
    };
    const and = (): number => {
      let v = prim();
      while (ts[i]?.v === "&&") {
        i++;
        const r = prim();
        v = v && r ? 1 : 0;
      }
      return v;
    };
    const or = (): number => {
      let v = and();
      while (ts[i]?.v === "||") {
        i++;
        const r = and();
        v = v || r ? 1 : 0;
      }
      return v;
    };
    const v = or();
    if (i !== ts.length) throw new CSubsetError(`line ${line}: #if: trailing tokens`);
    return v !== 0;
  };
  for (const ln of lines) {
    if (ln.length === 0) continue;
    if (ln[0]!.v !== "#") {
      if (live()) items.push(...ln);
      continue;
    }
    const d = ln[1]?.v ?? "";
    const line = ln[0]!.line;
    const rest = ln.slice(2);
    if (d === "if" || d === "ifdef" || d === "ifndef") {
      const parentLive = live();
      let v = false;
      if (parentLive) {
        if (d === "if") v = evalIf(rest, line);
        else v = defined.has(rest[0]?.v ?? "") === (d === "ifdef");
      }
      conds.push({ live: parentLive && v, taken: v, parentLive });
      continue;
    }
    if (d === "else" || d === "elif") {
      const c = conds[conds.length - 1];
      if (c === undefined) throw new CSubsetError(`line ${line}: #${d} without #if`);
      const v = !c.taken && (d === "else" || (c.parentLive && evalIf(rest, line)));
      c.live = c.parentLive && v;
      c.taken = c.taken || v;
      continue;
    }
    if (d === "endif") {
      if (conds.pop() === undefined) throw new CSubsetError(`line ${line}: #endif without #if`);
      continue;
    }
    if (!live()) continue;
    if (d === "include" || d === "pragma") continue;
    if (d === "define") {
      const name = rest[0];
      if (name?.k !== "id") throw new CSubsetError(`line ${line}: #define: expected a name`);
      let params: string[] | null = null;
      let at = 1;
      if (rest[1]?.v === "(" && !rest[1].sp) {
        params = [];
        at = 2;
        while (rest[at]?.v !== ")") {
          const p = rest[at++];
          if (p?.k !== "id") throw new CSubsetError(`line ${line}: #define ${name.v}: bad parameter list`);
          params.push(p.v);
          if (rest[at]?.v === ",") at++;
        }
        at++;
      }
      const body = rest.slice(at);
      if (body.some((t) => t.v === "#" || t.v === "##")) {
        throw new CSubsetError(`line ${line}: #define ${name.v}: # and ## are outside the subset`);
      }
      defined.add(name.v);
      items.push({ define: name.v, macro: { params, body } });
      continue;
    }
    if (d === "undef") {
      const name = rest[0]?.v ?? "";
      defined.delete(name);
      items.push({ define: name, macro: null });
      continue;
    }
    throw new CSubsetError(`line ${line}: #${d} is outside the subset`);
  }
  if (conds.length > 0) throw new CSubsetError("unterminated #if");
  return expandAll(items);
}

export function expandAll(items: PpItem[]): Tok[] {
  const macros = new Map<string, Macro>();
  const work = items.slice();
  const out: Tok[] = [];
  const expandList = (toks: Tok[]): Tok[] => {
    // expand a macro argument completely, with the macro table as it stands
    const res: Tok[] = [];
    const w = toks.slice();
    let i = 0;
    while (i < w.length) {
      const r = tryExpand(w, i);
      if (r) continue;
      res.push(w[i]!);
      i++;
    }
    return res;
  };
  /** If w[i] starts a macro invocation, replace it in place by its expansion
   * and return true (the caller rescans at i). */
  const tryExpand = (w: PpItem[], i: number): boolean => {
    const t = w[i]!;
    if (isEvent(t) || t.k !== "id") return false;
    const m = macros.get(t.v);
    if (m === undefined || t.hide?.has(t.v)) return false;
    const hide = new Set(t.hide ?? []);
    hide.add(t.v);
    if (m.params === null) {
      w.splice(i, 1, ...m.body.map((b) => ({ ...b, line: t.line, hide })));
      return true;
    }
    const open = w[i + 1];
    if (open === undefined || isEvent(open) || open.v !== "(") return false;
    const args: Tok[][] = [[]];
    let depth = 0;
    let j = i + 2;
    for (;; j++) {
      const a = w[j];
      if (a === undefined) throw new CSubsetError(`line ${t.line}: unterminated call of macro ${t.v}`);
      if (isEvent(a)) throw new CSubsetError(`line ${t.line}: a directive inside the arguments of ${t.v}`);
      if (a.v === "(") depth++;
      if (a.v === ")") {
        if (depth === 0) break;
        depth--;
      }
      if (a.v === "," && depth === 0) {
        args.push([]);
        continue;
      }
      args[args.length - 1]!.push(a);
    }
    if (args.length === 1 && args[0]!.length === 0 && m.params.length === 0) args.length = 0;
    if (args.length !== m.params.length) {
      throw new CSubsetError(`line ${t.line}: macro ${t.v} takes ${m.params.length} arguments, got ${args.length}`);
    }
    const expanded = args.map(expandList);
    const body: Tok[] = [];
    for (const b of m.body) {
      const p = b.k === "id" ? m.params.indexOf(b.v) : -1;
      if (p >= 0) body.push(...expanded[p]!);
      else body.push({ ...b, line: t.line, hide });
    }
    w.splice(i, j - i + 1, ...body);
    return true;
  };
  let i = 0;
  while (i < work.length) {
    const t = work[i]!;
    if (isEvent(t)) {
      if (t.macro === null) macros.delete(t.define);
      else macros.set(t.define, t.macro);
      i++;
      continue;
    }
    if (tryExpand(work, i)) continue;
    out.push(t);
    i++;
  }
  return out;
}
