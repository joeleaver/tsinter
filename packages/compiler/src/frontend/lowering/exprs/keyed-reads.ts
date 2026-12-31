/* Keyed reads of records and dynamic values: record keys, checked
 * dynamic gets, and the inherited-key helper. */
import { refuseAddedKeyedAccess } from "../rest-keys.js";
import * as ts from "../../ts7/adapter.js";
import { guardDynKeyLoc, lateKey } from "../objmodel/keys.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  DYN,
  IrExpr,
  IrRecordShape,
  IrStmt,
  IrType,
  JSVAL,
  STRING,
  SrcLoc,
  typeEquals,
} from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { isJsSourceFileName } from "../../shared.js";
import { keyIs, keyText, lowerKeyValue, provenKey, readableAfter, receiverThenKey } from "./literal-key.js";
import { otherKeyRead, undefinedIn } from "./other-key.js";
import { neverRead } from "./empty-keys-loop.js";
import { keyedReadSurface } from "../../../ir/keyed-read-surface.js";
import { undefinedAsText } from "./undef-values.js";
import { lowerRecordUnionRead, recordUnionKeys } from "./record-union-key.js";

/** `r[k]` over a (non-tuple) record shape. A LITERAL key naming a declared
   * field is the bracket spelling of field access (the ONLY spelling tsc
   * permits for signature-declared fields under
   * noPropertyAccessFromIndexSignature) — an ordinary recordGet. Everything
   * else is a runtime-keyed read (recordKeyGet): declared fields answer
   * first via an emitted string-switch, index-signature shapes fall through
   * to the overflow map. The result type is the CHECKER's for the access —
   * the index signature's value type (dyn for `unknown`), or its
   * undefined-armed union under noUncheckedIndexedAccess. Every declared
   * field must be able to SURFACE as that type (equal, an arm of it, or —
   * for dyn results — JSON-safe for the dyn conversion); shapes mixing in
   * fields outside that stay fenced. Declared-only shapes support reads
   * whose key type proves membership (tsc's keyof check): all fields must
   * share the result type, and a smuggled miss traps. */
  export function lowerRecordKeyRead(L: Lowerer, expr: ts.ElementAccessExpression, shapeId: string, shape: IrRecordShape,): IrExpr {
    const loc = locOf(expr);
    const keyNode = expr.argumentExpression;
    refuseAddedKeyedAccess(L, keyNode, shape);
    // Literal declared keys are plain field reads (narrowing included).
    // NUMERIC literals are their canonical string spelling — JS object keys
    // ARE strings (`r[1]` reads `r["1"]`), so `b[1]` hits a declared field
    // named "1" (a mapped type over a numeric enum) exactly like `b["1"]`.
    // A key IDENTIFIER whose TYPE names one literal (a literal-typed
    // binding, a keyof-constrained type parameter bound to a literal inside
    // a generic instance) is the same read while the key holds that value,
    // which is tested unless it is proven (literal-key.ts).
    const litKey = recordKeyLiteralText(keyNode) ?? recordKeyTypeLiteralText(L, keyNode);
    const proven = litKey !== null && provenKey(L, keyNode, litKey);
    // The receiver lowers FIRST (both branches below read it, and JS
    // evaluates the receiver before the key).
    const obj = L.lowerExpr(expr.expression);
    // A record-mapped CHECKER type over a VALUE living in the checked-dynamic tree (a JS
    // file-scope object-literal global): the checked-dynamic keyed read —
    // dynKeyGet against the runtime keys (a missing key answers the checked-dynamic tree
    // undefined, exactly JS); consumers validate (dynCheck) where a
    // static type is required, the member-read discipline.
    if (obj.type.kind === "dyn") {
      let dk =
        proven
          ? ({ kind: "strLit", value: litKey!, type: STRING, loc: locOf(keyNode) } satisfies IrExpr)
          : L.lowerExpr(keyNode);
      // Number AND checked-dynamic keys ride the JS-exact formatter —
      // property keys ARE strings (o[k] is o[String(k)] in JS), and a dyn
      // key (agent.sockets[agent.getName(...)]) stringifies the same way.
      if (dk.type.kind === "f64" || dk.type.kind === "dyn") dk = L.ensureString(dk, keyNode);
      if (dk.type.kind !== "string") {
        L.unsupported("SC1090", keyNode, "indexing records with non-string or non-number keys");
      }
      return L.maybeNarrow(checkedDynKeyGet(L, { kind: "dynKeyGet", key: lateKey(dk), value: obj, type: DYN, loc }), expr);
    }
    if (litKey !== null) {
      // A record with no declared field reads the run-time key it is.
      if (!proven && shape.fields.length === 0 && shape.indexValue) return L.maybeNarrow(runtimeKeyRead(L, expr, obj, shape, keyText(L, lowerKeyValue(L, keyNode), keyNode, loc), false), expr);
      if (proven || obj.type.kind !== "record" || obj.type.shapeId !== shapeId) return L.maybeNarrow(literalKeyRead(L, expr, obj, shape, litKey), expr);
      const key = lowerKeyValue(L, keyNode);
      // The receiver would need a local of its own (literal-key.ts
      // readableAfter): the call's arguments evaluate it instead, and the
      // function tests this key first.
      if (!readableAfter(L, expr.expression, obj, [key])) {
        const { type } = literalKeyRead(L, expr, obj, shape, litKey);
        return L.maybeNarrow(otherKeyRead(L, obj, shape, keyText(L, key, keyNode, loc), type, loc, litKey), expr);
      }
      const read = receiverThenKey(L, expr, obj, key, (o, k): IrExpr => {
        const then = literalKeyRead(L, expr, o, shape, litKey);
        const else_ = otherKeyRead(L, o, shape, keyText(L, k, keyNode, loc), then.type, loc);
        return { kind: "ternary", cond: keyIs(k, litKey, loc), then, else_, type: then.type, loc };
      });
      return L.maybeNarrow(read, expr);
    }
    // A key whose TYPE is a union of literals naming declared fields reads
    // the named field (record-union-key.ts), whatever the other fields'
    // types. (A record of another shape behind a cast has other fields:
    // it keeps the paths below.)
    const ownShape = obj.type.kind === "record" && obj.type.shapeId === shapeId;
    const unionKeys = ownShape ? recordUnionKeys(L, keyNode, shape) : null;
    if (unionKeys !== null) return lowerRecordUnionRead(L, expr, obj, shape, unionKeys);
    let key = L.lowerExpr(keyNode);
    // Runtime NUMBER keys ride the JS-exact formatter (o[n] is o[String(n)]
    // in JS — the number-keyed-signature access path).
    if (key.type.kind === "f64") key = L.ensureString(key, keyNode);
    if (key.type.kind !== "string") {
      L.unsupported("SC1090", keyNode, "indexing records with non-string or non-number keys");
    }
    return L.maybeNarrow(runtimeKeyRead(L, expr, obj, shape, key, false), expr);
  }

  /** `r[k]` where `k` is the literal `name`: the declared field, or the
   * run-time read of a name no field declares. */
  function literalKeyRead(L: Lowerer, expr: ts.ElementAccessExpression, obj: IrExpr, shape: IrRecordShape, name: string): IrExpr {
    const field = shape.fields.find((f) => f.name === name);
    if (field) return { kind: "recordGet", obj, shapeId: shape.id, field: field.name, type: field.type, loc: locOf(expr) };
    return runtimeKeyRead(L, expr, obj, shape, { kind: "strLit", value: name, type: STRING, loc: locOf(expr.argumentExpression) }, true);
  }

  /** The run-time keyed read (recordKeyGet); `undeclared`: the key is a
   * literal naming no declared field. */
  function runtimeKeyRead(L: Lowerer, expr: ts.ElementAccessExpression, obj: IrExpr, shape: IrRecordShape, key: IrExpr, undeclared: boolean): IrExpr {
    const loc = locOf(expr);
    const shapeId = shape.id;
    // The DECLARED result type of the access — the index signature's value
    // type (armed with undefined under noUncheckedIndexedAccess), or the
    // declared fields' one common type on signature-free shapes (tsc's
    // keyof check proved membership; a smuggled miss traps). The checker
    // may have NARROWED this occurrence (assignment CFA on literal keys) —
    // maybeNarrow bridges to the narrowed arm exactly like a field read.
    let declared: IrType | null = null;
    if (shape.indexValue) {
      declared = shape.indexValue;
      if (L.program.getCompilerOptions().noUncheckedIndexedAccess) {
        declared = L.withUndefinedArmOf(declared);
        if (!declared) L.badType(expr, L.typeOf(expr));
      }
    } else if (
      shape.fields.length > 0 &&
      shape.fields.every((f) => typeEquals(f.type, shape.fields[0]!.type))
    ) {
      declared = shape.fields[0]!.type;
    }
    if (!declared) {
      // A read in a loop over the keys of a literal `{}` never runs.
      const never = shape.fields.length === 0 && neverRead(L, expr) ? L.mapTypeOf(L.typeOf(expr)) : null;
      if (never !== null && never.kind !== "void") return undefinedIn(L, never, loc);
      L.unsupported(
        "SC1090",
        expr,
        `dynamic keyed reads of '${L.fmt({ kind: "record", shapeId })}' (the declared fields have no one common type)`,
      );
    }
    // A LITERAL key naming no declared field can only hit the overflow:
    // the declared-field surfacing constraint doesn't apply.
    const overflowOnly = undeclared && !!shape.indexValue;
    if (!recordKeyResultOk(L, overflowOnly ? { ...shape, fields: [] } : shape, declared)) {
      L.unsupported(
        "SC1090",
        expr,
        `dynamic keyed reads of '${L.fmt({ kind: "record", shapeId })}' as '${L.fmt(declared)}' (every declared field must be readable at that type)`,
      );
    }
    return { kind: "recordKeyGet", obj, shapeId, key: undefinedAsText(key, loc), written: true, ...(overflowOnly ? { overflowOnly: true as const } : {}), type: declared, loc };
  }

  /** The compile-time string spelling of a record key literal: a string
   * literal's text, or a NON-NEGATIVE numeric literal's canonical JS
   * spelling (`1` → "1", `1e21` → "1e+21" — String(Number(text)), which is
   * exactly the key JS derives; negative/computed keys stay runtime
   * expressions and canonicalize through ensureString instead). Null for
   * everything else. */
  export function recordKeyLiteralText(node: ts.Expression): string | null {
    if (ts.isStringLiteral(node)) return node.text;
    if (ts.isNumericLiteral(node)) return String(Number(node.text));
    return null;
  }

  /** The key an expression's TYPE names (it may hold another one by the
   * time it is read: literal-key.ts): a key variable whose (narrowed) type is one string/number literal — `const k: "a" = …; o[k]`,
   * and the generic-body form where k's type is a keyof-constrained
   * parameter bound to a literal (`pick(o, "a")`'s instance reads `o[k]`
   * with K = "a", resolved through typeParamTsBindings). Null anywhere the type keeps more than one
   * key. */
  export function recordKeyTypeLiteralText(L: Lowerer, node: ts.Expression): string | null {
    let t: ts.Type = L.typeOf(node);
    if (t.flags & ts.TypeFlags.TypeParameter) {
      const bound = L.typeParamTsResolver(t);
      if (!bound) return null;
      t = bound;
    }
    if (t.isStringLiteralType()) return t.value;
    if (t.isNumberLiteralType()) {
      const n = t.value;
      return Number.isFinite(n) && n >= 0 ? String(n) : null;
    }
    return null;
  }

  /** Can every value a dynamic key can reach (declared fields + the
   * overflow) surface as the read's result type? The surfacing rule is
   * the IR's own (keyed-read-surface.ts — the validator and the emitter
   * ask the same one); the frontend adds only its dyn fence: a dyn
   * conversion needs a dyn-convertible field (JSON-safe, with the
   * undefined arm allowed at the top — an optional field's undefined
   * becomes the undefined dyn value, exactly what the missing-key path
   * produces), and a dyn result needs a dyn overflow value. */
  export function recordKeyResultOk(L: Lowerer, shape: IrRecordShape, type: IrType): boolean {
    const surfaces = (t: IrType): boolean => {
      const s = keyedReadSurface(t, type, (id) => L.unions.get(id)?.arms);
      return s !== null && (s.kind !== "dyn" || L.dynConvertible(t));
    };
    if (!shape.fields.every((f) => surfaces(f.type))) return false;
    if (shape.indexValue) {
      if (type.kind === "dyn") return shape.indexValue.kind === "dyn";
      if (!surfaces(shape.indexValue)) return false;
    }
    return true;
  }

/** Prototype member names by receiver kind (functions only, as Node's
 * `Object.getOwnPropertyNames(<C>.prototype)` lists them; `constructor`
 * is on every chain) — the S015 keyed-read fence's tables. */
const INHERITED_ALL = ["constructor", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "toString", "valueOf",
  "toLocaleString", "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__", "__proto__"];

const INHERITED_BY_KIND: [("array" | "string" | "function" | "number" | "boolean"), string[]][] = [
  ["array", ["at", "concat", "copyWithin", "fill", "find", "findIndex", "findLast", "findLastIndex", "lastIndexOf", "pop",
    "push", "reverse", "shift", "unshift", "slice", "sort", "splice", "includes", "indexOf", "join", "keys", "entries",
    "values", "forEach", "filter", "flat", "flatMap", "map", "every", "some", "reduce", "reduceRight", "toReversed",
    "toSorted", "toSpliced", "with"]],
  ["string", ["anchor", "at", "big", "blink", "bold", "charAt", "charCodeAt", "codePointAt", "concat", "endsWith",
    "fontcolor", "fontsize", "fixed", "includes", "indexOf", "isWellFormed", "italics", "lastIndexOf", "link",
    "localeCompare", "match", "matchAll", "normalize", "padEnd", "padStart", "repeat", "replace", "replaceAll", "search",
    "slice", "small", "split", "strike", "sub", "substr", "substring", "sup", "startsWith", "toWellFormed", "trim",
    "trimStart", "trimLeft", "trimEnd", "trimRight", "toLocaleLowerCase", "toLocaleUpperCase", "toLowerCase", "toUpperCase"]],
  ["function", ["apply", "bind", "call"]],
  ["number", ["toFixed", "toExponential", "toPrecision"]],
];

/** A checked-dynamic keyed read in a TypeScript program on the one-world
 * lanes (U1a, SEMANTICS.md S015): routed through `%idx.inherited` so a miss
 * on a key naming an inherited member is the named fence, not the own-only
 * `undefined`. A literal key that names no inherited member, an optional
 * (chain-guarded) read, and every read outside those programs stay as
 * they are. */
export function checkedDynKeyGet(L: Lowerer, e0: IrExpr): IrExpr {
  // A program's runtime string key: the reserved symbol-key prefix stops
  // by name (objmodel/keys.ts guardDynKey; a symbol's own key passes).
  let e = e0;
  const symKey = e.kind === "dynKeyGet" && e.key.kind === "libCall" && e.key.fn === "sym.keyStr";
  if (e.kind === "dynKeyGet" && L.sharedDynamic && !symKey) {
    const guarded = guardDynKeyLoc(L, e.key);
    if (guarded !== e.key) e = { ...e, key: guarded };
  }
  if (e.kind !== "dynKeyGet" || !L.sharedDynamic || e.optional) return e;
  // A symbol value's own key (a user symbol: no well-known symbol is a
  // value on this tier, symbols.ts) names no inherited member of any
  // receiver, so the read is an own read (S015's user-symbol amendment):
  // `(x as any)[sym]` on a plain array or a number is undefined, as in Node.
  if (symKey) return e;
  // A JavaScript source keeps the JS lane's own-members answer (S015's
  // body; U1b parity): the fence is U1a's TypeScript amendment.
  if (isJsSourceFileName(e.loc.file)) return e;
  if (e.key.kind === "strLit" && !INHERITED_NAMES.has(e.key.value)) return e;
  // GH #135: a literal `constructor` read answers in the backend (an
  // error's class, a primitive's or an array's; the S015 fence otherwise).
  if (e.key.kind === "strLit" && e.key.value === "constructor") return e;
  const loc = e.loc;
  const call: IrExpr = {
    kind: "call",
    callee: inheritedKeyReadHelper(L, loc),
    args: [{ kind: "jsMarshal", value: e.value, type: JSVAL, loc }, { kind: "jsMarshal", value: e.key, type: JSVAL, loc }],
    type: JSVAL,
    loc,
  };
  return { kind: "dynFromJsval", value: call, type: DYN, loc };
}

const INHERITED_NAMES: ReadonlySet<string> = new Set([...INHERITED_ALL, ...INHERITED_BY_KIND.flatMap(([, ns]) => ns)]);

/** `%idx.inherited(o, k)`: the island keyed read `o[k]`, then — when it
 * answered `undefined`, `k` is a string `o` does not own, and `k` names a
 * member `o`'s prototype chain carries — the S015 fence (Node would answer
 * the inherited member). Interned once per module. */
export function inheritedKeyReadHelper(L: Lowerer, loc: SrcLoc): string {
  const hkey = "idx:inherited";
  const hit = L.retagHelpers.get(hkey);
  if (hit) return hit;
  const name = `%idx.inherited.${L.retagHelpers.size}`;
  L.retagHelpers.set(hkey, name);
  const o: IrExpr = { kind: "varRef", localId: "o.0", type: JSVAL, loc };
  const k: IrExpr = { kind: "varRef", localId: "k.0", type: JSVAL, loc };
  const r: IrExpr = { kind: "varRef", localId: "r.0", type: JSVAL, loc };
  const ks: IrExpr = { kind: "varRef", localId: "ks.0", type: STRING, loc };
  const dynOf = (e: IrExpr): IrExpr => ({ kind: "dynFromJsval", value: e, type: DYN, loc });
  const test = (t: "undefined" | "string" | "array" | "function" | "number" | "boolean", e: IrExpr): IrExpr =>
    ({ kind: "dynTest", test: t, value: dynOf(e), type: BOOL, loc });
  const or = (xs: IrExpr[]): IrExpr => xs.reduce((a, b) => ({ kind: "logical", op: "||", left: a, right: b, type: BOOL, loc }));
  const and = (a: IrExpr, b: IrExpr): IrExpr => ({ kind: "logical", op: "&&", left: a, right: b, type: BOOL, loc });
  const named = (names: string[]): IrExpr =>
    or(names.map((nm): IrExpr => ({ kind: "strEq", negated: false, left: ks, right: { kind: "strLit", value: nm, type: STRING, loc }, type: BOOL, loc })));
  const inherited = or([named(INHERITED_ALL), ...INHERITED_BY_KIND.map(([kind, names]) => and(test(kind, o), named(names)))]);
  const fence: IrStmt = {
    kind: "runtimeFence",
    code: "SC1090",
    message: "a keyed read of a member a dynamic value inherits from its prototype (Node answers the inherited member; this tier reads own members only — SEMANTICS.md S015)",
    loc,
  };
  L.liftedFns.push({
    name,
    params: [{ localId: "o.0", name: "o", type: JSVAL }, { localId: "k.0", name: "k", type: JSVAL }],
    returnType: JSVAL,
    locals: [
      { id: "o.0", name: "o", type: JSVAL, mutable: false },
      { id: "k.0", name: "k", type: JSVAL, mutable: false },
      { id: "r.0", name: "r", type: JSVAL, mutable: false },
      { id: "ks.0", name: "ks", type: STRING, mutable: false },
    ],
    body: [
      { kind: "varDecl", localId: "r.0", init: { kind: "jsOp", op: "getIdx", args: [o, k], type: JSVAL, loc }, loc },
      {
        kind: "if",
        cond: and(test("undefined", r), test("string", k)),
        then: [
          { kind: "varDecl", localId: "ks.0", init: { kind: "dynCheck", value: dynOf(k), type: STRING, loc }, loc },
          {
            kind: "if",
            cond: and({ kind: "unary", op: "!", operand: { kind: "libCall", fn: "dyn.hasOwn", args: [dynOf(o), ks], type: BOOL, loc }, type: BOOL, loc }, inherited),
            then: [fence],
            else_: null,
            loc,
          },
        ],
        else_: null,
        loc,
      },
      { kind: "return", value: r, loc },
    ],
    loc,
  });
  return name;
}
