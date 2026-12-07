/* The strings units' module prescans: which bindings are read flat, read
 * through a window, or accumulate (S1-S3), and whether the module builds
 * concatenations or slice views at all. */
import type { WModule } from "../statemachine.js";
import { reachableFunctionNames } from "./reach/core.js";

/** Child keys of an IR node whose expression only MOVES into value
 * storage — exactly the operands the emitter walks with walkValue (a
 * store's value, a return, call arguments, literal elements/fields, an
 * element/field set, a union wrap). Every other operand position is
 * walked with walkExpr, i.e. read FLAT. */
const VALUE_POSITIONS: ReadonlyMap<string, readonly string[]> = new Map([
  ["varDecl", ["init"]],
  ["assign", ["value"]],
  ["return", ["value"]],
  ["arraySet", ["value"]],
  ["recordSet", ["value"]],
  ["call", ["args"]],
  ["callValue", ["args"]],
  ["arrayLit", ["elems"]],
  ["unionWrap", ["value"]],
]);

/** Strings unit S2's extra value positions (a module with concatenation
 * nodes: Assembler.nodesLive): a class-field write and an assignment
 * expression move their value. */
const ROPE_VALUE_POSITIONS: ReadonlyMap<string, readonly string[]> = new Map([
  ["fieldSet", ["value"]],
  ["assignExpr", ["value"]],
]);

/** The ids among `ids` that some `varRef` in `roots` reads in a
 * NON-value position — the bindings with a code-unit read (strings unit
 * S1: their flat shadow is filled at every write rather than tested at
 * every read). A pure performance prescan: a binding it misses still
 * reads correctly through the tested (lazy) path, and one it wrongly
 * includes only pays a flatten per write. */
export function flatReadIds(roots: unknown, ids: ReadonlySet<string>, ropes: boolean, views = false): Set<string> {
  const out = new Set<string>();
  const seen = new Set<object>();
  const visit = (v: unknown, valuePos: boolean): void => {
    if (v === null || typeof v !== "object" || seen.has(v)) return;
    seen.add(v);
    if (Array.isArray(v)) {
      for (const x of v) visit(x, valuePos);
      return;
    }
    const o = v as { kind?: unknown; localId?: unknown; fields?: unknown };
    if (o.kind === "varRef") {
      if (!valuePos && typeof o.localId === "string" && ids.has(o.localId)) out.add(o.localId);
      return;
    }
    // A concatenation's operands are read as it is: values when it
    // builds a value (a node, strings unit S2), flat when it is read flat.
    if (ropes && o.kind === "strConcat") {
      const sc = o as { left?: unknown; right?: unknown };
      visit(sc.left, valuePos);
      visit(sc.right, valuePos);
      return;
    }
    // A string ternary's arms and a sequence's result are read as the
    // whole expression is.
    if (ropes && (o.kind === "ternary" || o.kind === "seqExpr") && (o as { type?: { kind?: unknown } }).type?.kind === "string") {
      const t = o as { cond?: unknown; then?: unknown; else_?: unknown; stmts?: unknown; result?: unknown };
      if (o.kind === "ternary") {
        visit(t.cond, false);
        visit(t.then, valuePos);
        visit(t.else_, valuePos);
      } else {
        visit(t.stmts, false);
        visit(t.result, valuePos);
      }
      return;
    }
    // `.length` reads a value's stored length, never its code units.
    if (ropes && o.kind === "strIntrinsic" && (o as { method?: unknown }).method === "length") {
      visit((o as { receiver?: unknown }).receiver, true);
      return;
    }
    // An undefined test of a string reads its value (the null test).
    if (o.kind === "isUndef" && (o as { operand?: { type?: { kind?: unknown } } }).operand?.type?.kind === "string") {
      visit((o as { operand?: unknown }).operand, true);
      return;
    }
    // Strings unit S3: a window reader takes its receiver (a regex
    // method its subject) as a VALUE — reading a view in place.
    // ...and an array push moves its elements (the emitter's push case).
    if (views && o.kind === "arrIntrinsic" && (o as { method?: unknown }).method === "push") {
      const r = o as { receiver?: unknown; args?: unknown };
      visit(r.receiver, false);
      visit(r.args, true);
      return;
    }
    if (views && (o.kind === "strIntrinsic" || o.kind === "regexIntrinsic")) {
      const r = o as { method?: unknown; receiver?: unknown; args?: unknown };
      const m = typeof r.method === "string" ? r.method : "";
      const recvValue = o.kind === "strIntrinsic" ? VIEW_READER_METHODS.has(m) : VIEW_REGEX_SUBJECT_RECV.has(m);
      const arg0Value = o.kind === "regexIntrinsic" && VIEW_REGEX_SUBJECT_ARG0.has(m);
      if (recvValue || arg0Value) {
        visit(r.receiver, recvValue);
        if (Array.isArray(r.args)) r.args.forEach((a, i) => visit(a, i === 0 && arg0Value));
        return;
      }
    }
    const moves = typeof o.kind === "string" ? (VALUE_POSITIONS.get(o.kind) ?? (ropes ? ROPE_VALUE_POSITIONS.get(o.kind) : undefined)) : undefined;
    for (const [k, x] of Object.entries(o)) {
      if (o.kind === "recordLit" && k === "fields" && Array.isArray(x)) {
        for (const f of x) {
          if (f !== null && typeof f === "object") {
            for (const [fk, fx] of Object.entries(f as object)) visit(fx, fk === "value");
          }
        }
        continue;
      }
      visit(x, moves !== undefined && moves.includes(k));
    }
  };
  visit(roots, false);
  return out;
}

/** Strings unit S3: the ids among `ids` read DIRECTLY (a bare varRef) as
 * a window reader's operand — a VIEW_READER_METHODS receiver, a regex
 * method's subject. The emitter gives those with no flat read a window
 * shadow. A pure performance prescan, like flatReadIds. */
export function windowReadIds(roots: unknown, ids: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  const seen = new Set<object>();
  const bare = (x: unknown): void => {
    const r = x as { kind?: unknown; localId?: unknown } | null;
    if (r !== null && typeof r === "object" && r.kind === "varRef" && typeof r.localId === "string" && ids.has(r.localId)) out.add(r.localId);
  };
  const visit = (v: unknown): void => {
    if (v === null || typeof v !== "object" || seen.has(v)) return;
    seen.add(v);
    if (Array.isArray(v)) {
      for (const x of v) visit(x);
      return;
    }
    const o = v as { kind?: unknown; method?: unknown; receiver?: unknown; args?: unknown };
    const m = typeof o.method === "string" ? o.method : "";
    if (o.kind === "strIntrinsic" && VIEW_READER_METHODS.has(m)) bare(o.receiver);
    if (o.kind === "regexIntrinsic" && VIEW_REGEX_SUBJECT_RECV.has(m)) bare(o.receiver);
    if (o.kind === "regexIntrinsic" && VIEW_REGEX_SUBJECT_ARG0.has(m) && Array.isArray(o.args)) bare(o.args[0]);
    for (const x of Object.values(o)) visit(x);
  };
  visit(roots);
  return out;
}

/** The ids among `ids` with an ACCUMULATING write (strings unit S2): an
 * assign/declaration/assignExpr whose value is a concatenation or reads
 * the binding itself (`s += x`, `s = "a" + s`, `s = f(s)`). Such a
 * binding stays LAZY even when read flat: an eager shadow would flatten
 * the fresh node at every write, turning a linear accumulation loop back
 * into a quadratic one; lazily, the flatten happens at the next flat read
 * (and once, if the reads come after the loop). */
export function accumulatingIds(roots: unknown, ids: ReadonlySet<string>, views = false): Set<string> {
  const out = new Set<string>();
  const seen = new Set<object>();
  const mentions = (v: unknown, id: string, seen2: Set<object>): boolean => {
    if (v === null || typeof v !== "object" || seen2.has(v)) return false;
    seen2.add(v);
    if (Array.isArray(v)) return v.some((x) => mentions(x, id, seen2));
    const o = v as { kind?: unknown; localId?: unknown };
    if (o.kind === "varRef" && o.localId === id) return true;
    return Object.values(o).some((x) => mentions(x, id, seen2));
  };
  const visit = (v: unknown): void => {
    if (v === null || typeof v !== "object" || seen.has(v)) return;
    seen.add(v);
    if (Array.isArray(v)) {
      for (const x of v) visit(x);
      return;
    }
    const o = v as { kind?: unknown; localId?: unknown; value?: unknown; init?: unknown };
    if ((o.kind === "assign" || o.kind === "assignExpr" || o.kind === "varDecl") && typeof o.localId === "string" && ids.has(o.localId)) {
      const value = o.kind === "varDecl" ? o.init : o.value;
      if (value !== null && typeof value === "object") {
        const vk = value as { kind?: unknown; method?: unknown };
        // Strings unit S3: a view-producing write (`rest = src.slice(i)`)
        // stays lazy too — an eager shadow would copy the view's span at
        // every write, where the window readers need no copy at all.
        const view = views && vk.kind === "strIntrinsic" && typeof vk.method === "string" && VIEW_PRODUCER_METHODS.has(vk.method);
        if (vk.kind === "strConcat" || view || mentions(value, o.localId, new Set())) out.add(o.localId);
      }
    }
    for (const x of Object.values(o)) visit(x);
  };
  visit(roots);
  return out;
}

/** Does any emitted function contain a string concatenation (strConcat)?
 * Strings unit S2: only a concatenation in value position builds a
 * concatenation node, so a module with none holds flat strings only and
 * keeps S1's plain-cast flatten crossing — byte-identical to a build
 * before ropes existed. Scans the same reachable set as libCallWhere. */
export function hasStrConcat(mod: WModule): boolean {
  const reachable = reachableFunctionNames(mod);
  let found = false;
  const scan = (node: unknown): void => {
    if (found) return;
    if (Array.isArray(node)) {
      for (const item of node) scan(item);
      return;
    }
    if (node !== null && typeof node === "object") {
      const rec = node as Record<string, unknown>;
      if (rec["kind"] === "strConcat") {
        found = true;
        return;
      }
      for (const value of Object.values(rec)) scan(value);
    }
  };
  for (const fn of mod.functions) {
    if (reachable.has(fn.name)) scan(fn.body);
  }
  return found;
}

/** Strings unit S3 (slices.ts): the string methods whose result can be a
 * slice VIEW (in value position), and whose receiver a reader can take as
 * a window. */
export const VIEW_PRODUCER_METHODS: ReadonlySet<string> = new Set(["slice", "substring", "trim", "trimStart", "trimEnd"]);

/** The string methods that read their receiver through a window (no
 * materialisation): the hot readers and the producers. */
export const VIEW_READER_METHODS: ReadonlySet<string> = new Set([
  "charCodeAt", "charAt", "cpAt", "indexOf", "includes", "startsWith", "endsWith",
  "slice", "substring", "trim", "trimStart", "trimEnd",
]);

/** Regex methods that build pieces (rows, global-match and split pieces —
 * views at 13 units or more). */
const VIEW_REGEX_PIECE_METHODS: ReadonlySet<string> = new Set([
  "exec", "execInto", "match", "matchInto", "matchAll", "matchAllInto", "split", "splitLimit",
]);

/** Regex methods whose SUBJECT a window reader takes (the subject is the
 * receiver for match/search, args[0] for test/exec). */
const VIEW_REGEX_SUBJECT_RECV: ReadonlySet<string> = new Set(["match", "matchInto", "search"]);

const VIEW_REGEX_SUBJECT_ARG0: ReadonlySet<string> = new Set(["test", "exec", "execInto"]);

/** Does any emitted function build a slice view (strings unit S3)? A
 * view-producing string method (VIEW_PRODUCER_METHODS), a split, or a
 * regex method that builds pieces. A module with none holds no view and
 * is byte-identical to one built before views existed. Scans the same
 * reachable set as hasStrConcat. */
export function hasStrView(mod: WModule): boolean {
  const reachable = reachableFunctionNames(mod);
  let found = false;
  const scan = (node: unknown): void => {
    if (found) return;
    if (Array.isArray(node)) {
      for (const item of node) scan(item);
      return;
    }
    if (node !== null && typeof node === "object") {
      const rec = node as Record<string, unknown>;
      const m = rec["method"];
      if (typeof m === "string") {
        if ((rec["kind"] === "strIntrinsic" && (VIEW_PRODUCER_METHODS.has(m) || m === "split")) || (rec["kind"] === "regexIntrinsic" && VIEW_REGEX_PIECE_METHODS.has(m))) {
          found = true;
          return;
        }
      }
      for (const value of Object.values(rec)) scan(value);
    }
  };
  for (const fn of mod.functions) {
    if (reachable.has(fn.name)) scan(fn.body);
  }
  return found;
}
