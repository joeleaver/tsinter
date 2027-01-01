/* Index-signature records: the merge literal (`{ ...a, ...b, K: v }`) and an
 * env-shaped record flattened into execSync's string pairs. */
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  DYN,
  F64,
  IrExpr,
  IrLocal,
  IrParam,
  IrStmt,
  IrType,
  NULL_T,
  STRING,
  SrcLoc,
  UNDEFINED_T,
  arrayOf,
  isRefCounted,
  shapeHasReservedFields,
  typeEquals,
} from "../../../ir/nodes.js";
import { not, whenHeld } from "../record-order/ir.js";
import { orderedFieldStmts } from "../record-order/key-walk.js";
import { fastPresent, orderFields, orderedShape } from "../record-order/shape.js";
import { noteUndecided } from "../record-order/undecided.js";
import { addedKeyWalk } from "../rest-keys.js";
import { WidthLift } from "../width-lift.js";

/** One contributor of a pure-index-record MERGE literal: a full spread of
 * an index-signature record, or one explicit key. */
export type IndexMergeContributor =
  | { kind: "spread"; shapeId: string; value: IrExpr }
  | { kind: "field"; name: string; value: IrExpr }
  /** A RUNTIME-keyed property (`{ ...m, ["a" + "b"]: v }`, `{ [K]: v }`
   * over a runtime string K): the key is its own helper argument, passed
   * immediately BEFORE its value (JS's per-property key-then-value order
   * rides the call's argument evaluation), already stringified by the
   * caller (ToPropertyKey). */
  | { kind: "keyedField"; key: IrExpr; value: IrExpr }
  /** `...(cond ? { k: v } : {})` at its literal position: the key writes
   * only when the spread's condition held, an undefined value included (a
   * key left out stays out). Two helper arguments, like keyedField's: the
   * condition, then the value (`cond ? v : <any value of the slot>`, so `v`
   * evaluates lazily). */
  | { kind: "condField"; name: string; when: IrExpr; value: IrExpr };

/** The merge helper's arguments, in evaluation order. */
export function indexMergeArgs(contributors: IndexMergeContributor[]): IrExpr[] {
  return contributors.flatMap((c) => (c.kind === "keyedField" ? [c.key, c.value] : c.kind === "condField" ? [c.when, c.value] : [c.value]));
}

/** The interned merge helper behind `{ ...a, ...b, K: v }` literals whose
   * TARGET shape is a PURE index-signature record (no declared fields) —
   * the spawn-env pattern (`{ ...process.env, ...extraEnv }`). Contributors
   * apply in literal order with keyed writes, so JS's last-write-wins holds
   * for colliding runtime keys. Spread sources must be index-signature
   * records whose value slot IS the target's or LIFTS into it (a
   * `Record<string, string>` spreads into a `string | undefined` target by
   * wrapping each copied value); their declared fields copy first (skipping
   * undefined-armed absents — the unset convention), then their overflow in
   * JS own-key order. Explicit values arrive pre-coerced to the target's
   * value slot. Null when a spread source is outside that matrix (the
   * caller keeps its fence). */
  export function lowerIndexMergeHelper(L: Lowerer, toId: string,
    contributors: IndexMergeContributor[], loc: SrcLoc,): string | null {
    const to = L.shapes.get(toId);
    if (!to?.indexValue || to.tuple || to.fields.length > 0) return null;
    const tIv = to.indexValue;
    // Per-source plan: how each spread's values reach the target slot —
    // identity, a one-arm wrap, or (a SUB-UNION value slot: the
    // `{ ...proxyRes.headers }` spread into OutgoingHttpHeaders, whose
    // slot adds arms the source never carries) an arm-wise re-tag. A
    // FIXED-shape source (the `{ ...DEFAULT_TOKENS }` config-defaults
    // pattern) plans per FIELD instead: each declared field keyed-writes
    // when its type enters the slot (identity, the dyn conversion, or a
    // width lift — the capture helper's matrix); accessor/reserved slots
    // decline (a spread would need the getter's computed value).
    const srcPlans: { shapeId: string; wrapTag: number; retag: string | null; fields: Map<string, WidthLift | "dyn"> | null }[] = [];
    for (const c of contributors) {
      if (c.kind !== "spread") continue;
      const from = L.shapes.get(c.shapeId);
      if (!from || from.tuple) return null;
      if (!from.indexValue) {
        if (shapeHasReservedFields(from) || addedKeyWalk(L, c.shapeId, tIv) === null) return null;
        const fields = new Map<string, WidthLift | "dyn">();
        for (const ff of from.fields) {
          const lift = typeEquals(ff.type, tIv)
            ? ({ how: "copy" } as WidthLift)
            : tIv.kind === "dyn" && (ff.type.kind === "dyn" || L.dynConvertible(ff.type))
              ? "dyn"
              : L.widthLiftPlan(ff.type, tIv);
          if (lift === null) return null;
          fields.set(ff.name, lift);
        }
        srcPlans.push({ shapeId: c.shapeId, wrapTag: -1, retag: null, fields });
        continue;
      }
      const fIv = from.indexValue;
      let wrapTag = -1;
      let retag: string | null = null;
      if (!typeEquals(fIv, tIv)) {
        if (tIv.kind !== "union") return null;
        wrapTag = L.armTag(tIv.unionId, fIv);
        if (wrapTag < 0) {
          if (!(fIv.kind === "union" && L.unionRetagMappable(fIv.unionId, tIv.unionId))) return null;
          retag = L.unionRetagHelper(fIv.unionId, tIv.unionId, loc);
          if (retag === null) return null;
        }
      }
      for (const ff of from.fields) {
        // Declared source fields must reach the slot the same way the
        // overflow does (fields typed AS the source's own value slot); a
        // shape outside that keeps the fence.
        if (!typeEquals(ff.type, fIv)) return null;
      }
      srcPlans.push({ shapeId: c.shapeId, wrapTag, retag, fields: null });
    }
    const key =
      `ixmerge:${toId}:` +
      contributors
        .map((c) => (c.kind === "spread" ? `s${c.shapeId}` : c.kind === "condField" ? `c${c.name}` : c.kind === "keyedField" ? "k" : `f${c.name}`))
        .join(",");
    const existing = L.widthHelpers.get(key);
    if (existing) return existing;
    const name = `%rec.merge.${L.widthHelpers.size}`;
    L.widthHelpers.set(key, name);
    const toT: IrType = { kind: "record", shapeId: toId };
    const ksT = arrayOf(STRING);
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
    const outRef = ref("out.0", toT);
    const params: IrParam[] = [];
    const locals: IrLocal[] = [{ id: "out.0", name: "out", type: toT, mutable: false }];
    const body: IrStmt[] = [
      { kind: "varDecl", localId: "out.0", init: { kind: "recordLit", fields: [], type: toT, loc }, loc },
    ];
    // A key walk's scratch locals, one set per contributor.
    const contributorLocal = (ci: number) => (lname: string, type: IrType): string => {
      const id = `${lname.slice(1)}.${ci}`;
      locals.push({ id, name: `${lname.slice(1)}${ci}`, type, mutable: true });
      return id;
    };
    let spreadNo = 0;
    contributors.forEach((c, ci) => {
      if (c.kind === "keyedField") {
        // The runtime key and its value are consecutive parameters — the
        // call site's argument order IS the property's key-then-value
        // evaluation order.
        const kid = `kk.${ci}`;
        const pid = `v.${ci}`;
        params.push({ localId: kid, name: `kk${ci}`, type: STRING }, { localId: pid, name: `v${ci}`, type: tIv });
        locals.push({ id: kid, name: `kk${ci}`, type: STRING, mutable: false }, { id: pid, name: `v${ci}`, type: tIv, mutable: false });
        body.push({
          kind: "recordKeySet",
          obj: outRef,
          shapeId: toId,
          key: ref(kid, STRING),
          value: ref(pid, tIv),
          overflowOnly: true,
          loc,
        });
        return;
      }
      if (c.kind === "field" || c.kind === "condField") {
        const pid = `v.${ci}`;
        params.push({ localId: pid, name: `v${ci}`, type: tIv });
        locals.push({ id: pid, name: `v${ci}`, type: tIv, mutable: false });
        const write: IrStmt = {
          kind: "recordKeySet",
          obj: outRef,
          shapeId: toId,
          key: { kind: "strLit", value: c.name, type: STRING, loc },
          value: ref(pid, tIv),
          overflowOnly: true,
          loc,
        };
        if (c.kind === "condField") {
          const wid = `w.${ci}`;
          params.splice(-1, 0, { localId: wid, name: `w${ci}`, type: BOOL });
          locals.push({ id: wid, name: `w${ci}`, type: BOOL, mutable: false });
          body.push({ kind: "if", cond: ref(wid, BOOL), then: [write], else_: null, loc });
          return;
        }
        body.push(write);
        return;
      }
      const plan = srcPlans[spreadNo]!;
      const n = spreadNo++;
      const from = L.shapes.get(plan.shapeId)!;
      const fromT: IrType = { kind: "record", shapeId: plan.shapeId };
      const sid = `s.${ci}`;
      params.push({ localId: sid, name: `s${ci}`, type: fromT });
      locals.push({ id: sid, name: `s${ci}`, type: fromT, mutable: false });
      const sRef = ref(sid, fromT);
      // (a missing source gives no keys)
      const copy: IrStmt[] = [];
      body.push(whenHeld(sRef, copy, loc));
      L.carry?.anchors.set(`${name} ${sid}`, body[body.length - 1]!);
      // A FIXED-shape source: its own keys, in its own order (the shape's,
      // or the record's where the shape keeps one per record, keys its type
      // does not declare (GH #307) included), each keyed-writing through its
      // field's planned lift. No overflow exists to walk.
      if (plan.fields !== null) {
        const each = (ff: { name: string; type: IrType }): IrStmt[] => {
          const lift = plan.fields!.get(ff.name)!;
          const raw: IrExpr = { kind: "recordGet", obj: sRef, shapeId: plan.shapeId, field: ff.name, type: ff.type, loc };
          return [{
            kind: "recordKeySet",
            obj: outRef,
            shapeId: toId,
            key: { kind: "strLit", value: ff.name, type: STRING, loc },
            value: lift === "dyn" ? { kind: "dynFrom", value: raw, type: DYN, loc } : L.applyWidthLift(lift, raw, tIv, loc),
            overflowOnly: true,
            loc,
          }];
        };
        const fast = orderFields(from).flatMap((ff): IrStmt[] => {
          const has = fastPresent(L, ff, sRef, plan.shapeId, loc);
          return has === null ? each(ff) : [{ kind: "if", cond: has, then: each(ff), else_: null, loc }];
        });
        copy.push(...orderedFieldStmts(L, sRef, plan.shapeId, fast, each, contributorLocal(ci), loc));
        return;
      }
      const fIv = from.indexValue!;
      const intoSlot = (v: IrExpr): IrExpr =>
        plan.retag !== null
          ? { kind: "call", callee: plan.retag, args: [v], type: tIv, loc }
          : plan.wrapTag < 0
            ? v
            : { kind: "unionWrap", unionId: (tIv as IrType & { kind: "union" }).unionId, tag: plan.wrapTag, value: v, type: tIv, loc };
      // Declared source fields first (literal keys; absent optionals skip).
      const srcDeclared: IrStmt[] = [];
      const srcEach = new Map<string, IrStmt>();
      for (const ff of from.fields) {
        const raw: IrExpr = { kind: "recordGet", obj: sRef, shapeId: plan.shapeId, field: ff.name, type: ff.type, loc };
        const utag = ff.type.kind === "union" ? L.armTag(ff.type.unionId, UNDEFINED_T) : -1;
        const write: IrStmt = {
          kind: "recordKeySet",
          obj: outRef,
          shapeId: toId,
          key: { kind: "strLit", value: ff.name, type: STRING, loc },
          value: intoSlot(raw),
          overflowOnly: true,
          loc,
        };
        srcEach.set(ff.name, write);
        srcDeclared.push(
          utag >= 0 && ff.type.kind === "union"
            ? { kind: "if", cond: { kind: "unionIsTag", unionId: ff.type.unionId, tag: utag, negated: true, value: raw, type: BOOL, loc }, then: [write], else_: null, loc }
            : write,
        );
      }
      noteUndecided(L, plan.shapeId, null, loc);
      if (orderedShape(L, plan.shapeId) !== null) {
        // GH #227: a hybrid source contributes its own keys in its own order.
        copy.push(...orderedFieldStmts(L, sRef, plan.shapeId, srcDeclared, (f) => {
          const w0 = srcEach.get(f.name);
          return w0 === undefined ? [] : [w0];
        }, contributorLocal(ci), loc, (key) => [{
          kind: "recordKeySet",
          obj: outRef,
          shapeId: toId,
          key,
          value: intoSlot({ kind: "recordKeyGet", obj: sRef, shapeId: plan.shapeId, key, overflowOnly: true, type: fIv, loc }),
          loc,
        }]));
        return;
      }
      copy.push(...srcDeclared);
      // Then the source overflow, in JS own-key order.
      const ks = `ks.${ci}`;
      const iv = `i.${ci}`;
      const kv = `k.${ci}`;
      locals.push(
        { id: ks, name: `ks${n}`, type: ksT, mutable: false },
        { id: iv, name: `i${n}`, type: F64, mutable: true },
        { id: kv, name: `k${n}`, type: STRING, mutable: false },
      );
      copy.push(
        { kind: "varDecl", localId: ks, init: { kind: "recordOvfKeys", obj: sRef, shapeId: plan.shapeId, type: ksT, loc }, loc },
        {
          kind: "for",
          init: { kind: "varDecl", localId: iv, init: num(0), loc },
          cond: {
            kind: "bin",
            op: "<",
            left: ref(iv, F64),
            right: { kind: "arrIntrinsic", method: "length", receiver: ref(ks, ksT), args: [], type: F64, loc },
            type: BOOL,
            loc,
          },
          update: { kind: "assign", localId: iv, value: { kind: "bin", op: "+", left: ref(iv, F64), right: num(1), type: F64, loc }, loc },
          body: [
            { kind: "varDecl", localId: kv, init: { kind: "arrayGet", arr: ref(ks, ksT), index: ref(iv, F64), type: STRING, loc }, loc },
            {
              kind: "recordKeySet",
              obj: outRef,
              shapeId: toId,
              key: ref(kv, STRING),
              value: intoSlot({ kind: "recordKeyGet", obj: sRef, shapeId: plan.shapeId, key: ref(kv, STRING), overflowOnly: true, type: fIv, loc }),
              overflowOnly: true,
              loc,
            },
          ],
          loc,
        },
      );
    });
    body.push({ kind: "return", value: outRef, loc });
    L.liftedFns.push({ name, params, returnType: toT, locals, body, loc });
    return name;
  }

/** The interned helper flattening an env-shaped record into the
   * [k0, v0, k1, v1, ...] string[] cp.execSync consumes — declared string
   * fields first, then index-signature overflow in JS own-key order. Every
   * value source must be a string or a `string | undefined` union whose
   * value arm is a string. Null when the shape carries a non-string
   * field/value slot (the caller fences).
   *
   * `use` says what the pairs are for. A child's `env`: Node leaves an
   * undefined entry out, whatever the slot's type (a plain string slot
   * holds one written through a cast, SEMANTICS.md S119), and gives null as
   * the text "null". HTTP `headers`: the undefined and null arms are left
   * out. */
  export function lowerEnvToPairsHelper(L: Lowerer, shapeId: string, loc: SrcLoc, use: "env" | "headers"): string | null {
    const shape = L.shapes.get(shapeId);
    if (!shape || shape.tuple) return null;
    // A string | undefined value flows as its string arm; a bare string
    // flows directly. `unwrapStr` returns the code (or null → fence).
    const strArmTag = (t: IrType): number | "plain" | null => {
      if (t.kind === "string") return "plain";
      if (t.kind !== "union") return null;
      const def = L.unions.get(t.unionId);
      if (!def) return null;
      const nonUnit = def.arms.filter((a) => !isRefCounted(a) || a.kind === "string");
      // Exactly a string arm plus unit arms (string | undefined).
      const strTag = def.arms.findIndex((a) => a.kind === "string");
      if (strTag < 0) return null;
      if (!def.arms.every((a) => a.kind === "string" || a.kind === "undefinedT" || a.kind === "nullT")) {
        return null;
      }
      void nonUnit;
      return strTag;
    };
    // The HEADER value matrix (OutgoingHttpHeaders — `number | string |
    // string[] | undefined`): numbers format (Node's String(n)), arrays
    // expand to one pair per element (Node writes one line each), units
    // skip. Slots whose arms fit neither matrix keep the fence.
    const headerArms = (t: IrType): { str: number; f64: number; arr: number } | null => {
      if (t.kind !== "union") return null;
      const def = L.unions.get(t.unionId);
      if (!def) return null;
      if (!def.arms.every(
        (a) => a.kind === "string" || a.kind === "f64" ||
          (a.kind === "array" && a.elem.kind === "string") ||
          a.kind === "undefinedT" || a.kind === "nullT",
      )) {
        return null;
      }
      return {
        str: def.arms.findIndex((a) => a.kind === "string"),
        f64: def.arms.findIndex((a) => a.kind === "f64"),
        arr: def.arms.findIndex((a) => a.kind === "array"),
      };
    };
    const slotOk = (t: IrType): boolean => strArmTag(t) !== null || headerArms(t) !== null;
    for (const f of shape.fields) {
      if (!slotOk(f.type)) return null;
    }
    if (shape.indexValue && !slotOk(shape.indexValue)) return null;
    const key = `${use}.pairs:${shapeId}`;
    const existing = L.widthHelpers.get(key);
    if (existing) return existing;
    const name = `%${use}.pairs.${L.widthHelpers.size}`;
    L.widthHelpers.set(key, name);
    const recT: IrType = { kind: "record", shapeId };
    const arrT = arrayOf(STRING);
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
    const sRef = ref("s.0", recT);
    const outRef = ref("out.0", arrT);
    // The string value of a field/overflow read: unwrap the union arm, or
    // pass a plain string through.
    const asStr = (raw: IrExpr, t: IrType): IrExpr => {
      const tag = strArmTag(t);
      if (tag === "plain" || tag === null) return raw;
      if (t.kind !== "union") return raw;
      return { kind: "unionNarrow", unionId: t.unionId, tag, value: raw, type: STRING, loc };
    };
    const pushOne = (v: IrExpr): IrStmt => ({
      kind: "exprStmt",
      expr: { kind: "arrIntrinsic", method: "push", receiver: outRef, args: [v], type: F64, loc },
      loc,
    });
    const push = (k: IrExpr, v: IrExpr): IrStmt => ({ kind: "block", body: [pushOne(k), pushOne(v)], loc });
    const locals: IrLocal[] = [
      { id: "s.0", name: "s", type: recT, mutable: true },
      { id: "out.0", name: "out", type: arrT, mutable: false },
    ];
    // One write per entry: the string|undefined fast path keeps its
    // historic shape; a header slot dispatches arm-wise (string pushes,
    // f64 formats via toString, string[] expands element-wise — repeated
    // same-name pairs, one per element — and units skip).
    let siteNo = 0;
    const writeFor = (k: IrExpr, raw: IrExpr, t: IrType): IrStmt => {
      if (use === "headers") return writeArms(k, raw, t);
      const nullTag = t.kind === "union" ? L.armTag(t.unionId, NULL_T) : -1;
      const write: IrStmt = nullTag >= 0 && t.kind === "union"
        ? {
            kind: "if",
            cond: { kind: "unionIsTag", unionId: t.unionId, tag: nullTag, negated: false, value: raw, type: BOOL, loc },
            then: [push(k, { kind: "strLit", value: "null", type: STRING, loc })],
            else_: [writeArms(k, raw, t)],
            loc,
          }
        : writeArms(k, raw, t);
      // (writeArms skips the undefined a union has an arm for.)
      if (t.kind === "union" && L.armTag(t.unionId, UNDEFINED_T) >= 0) return write;
      return { kind: "if", cond: not({ kind: "isUndef", operand: raw, type: BOOL, loc }, loc), then: [write], else_: null, loc };
    };
    const writeArms = (k: IrExpr, raw: IrExpr, t: IrType): IrStmt => {
      const st = strArmTag(t);
      if (st !== null) {
        const write = push(k, asStr(raw, t));
        const utag = t.kind === "union" ? L.armTag(t.unionId, UNDEFINED_T) : -1;
        return utag >= 0 && t.kind === "union"
          ? { kind: "if", cond: { kind: "unionIsTag", unionId: t.unionId, tag: utag, negated: true, value: raw, type: BOOL, loc }, then: [write], else_: null, loc }
          : write;
      }
      if (t.kind !== "union") throw new Error("lowerer bug: header slot outside the pairs matrix");
      const ha = headerArms(t)!;
      const isTag = (tag: number): IrExpr =>
        ({ kind: "unionIsTag", unionId: t.unionId, tag, negated: false, value: raw, type: BOOL, loc });
      const narrowTo = (tag: number, nt: IrType): IrExpr =>
        ({ kind: "unionNarrow", unionId: t.unionId, tag, value: raw, type: nt, loc });
      let chain: IrStmt[] = [];
      if (ha.arr >= 0) {
        const uid = siteNo++;
        const aT = arrayOf(STRING);
        locals.push(
          { id: `a.${uid}`, name: `a${uid}`, type: aT, mutable: false },
          { id: `j.${uid}`, name: `j${uid}`, type: F64, mutable: true },
        );
        const aRef = ref(`a.${uid}`, aT);
        const jRef = ref(`j.${uid}`, F64);
        chain = [{
          kind: "if",
          cond: isTag(ha.arr),
          then: [
            { kind: "varDecl", localId: `a.${uid}`, init: narrowTo(ha.arr, aT), loc },
            {
              kind: "for",
              init: { kind: "varDecl", localId: `j.${uid}`, init: num(0), loc },
              cond: { kind: "bin", op: "<", left: jRef, right: { kind: "arrIntrinsic", method: "length", receiver: aRef, args: [], type: F64, loc }, type: BOOL, loc },
              update: { kind: "assign", localId: `j.${uid}`, value: { kind: "bin", op: "+", left: jRef, right: num(1), type: F64, loc }, loc },
              body: [push(k, { kind: "arrayGet", arr: aRef, index: jRef, type: STRING, loc })],
              loc,
            },
          ],
          else_: chain.length > 0 ? chain : null,
          loc,
        }];
      }
      if (ha.f64 >= 0) {
        chain = [{
          kind: "if",
          cond: isTag(ha.f64),
          then: [push(k, { kind: "toString", operand: narrowTo(ha.f64, F64), type: STRING, loc })],
          else_: chain.length > 0 ? chain : null,
          loc,
        }];
      }
      if (ha.str >= 0) {
        chain = [{
          kind: "if",
          cond: isTag(ha.str),
          then: [push(k, narrowTo(ha.str, STRING))],
          else_: chain.length > 0 ? chain : null,
          loc,
        }];
      }
      return { kind: "block", body: chain, loc };
    };
    const body: IrStmt[] = [
      { kind: "varDecl", localId: "out.0", init: { kind: "arrayLit", elems: [], type: arrT, loc }, loc },
    ];
    const fieldWrite = (f: { name: string; type: IrType }): IrStmt =>
      writeFor({ kind: "strLit", value: f.name, type: STRING, loc }, { kind: "recordGet", obj: sRef, shapeId, field: f.name, type: f.type, loc }, f.type);
    if (shape.indexValue && orderedShape(L, shapeId) !== null) {
      // GH #227: a hybrid's own keys in its own order.
      const iv = shape.indexValue;
      body.push(...orderedFieldStmts(L, sRef, shapeId, shape.fields.map(fieldWrite), (f) => [fieldWrite(f)], (lname, type) => {
        const id = `${lname.slice(1)}.0`;
        locals.push({ id, name: lname.slice(1), type, mutable: true });
        return id;
      }, loc, (key) => [writeFor(key, { kind: "recordKeyGet", obj: sRef, shapeId, key, overflowOnly: true, type: iv, loc }, iv)]));
      body.push({ kind: "return", value: outRef, loc });
      L.liftedFns.push({ name, params: [{ localId: "s.0", name: "s", type: recT }], returnType: arrT, locals, body, loc });
      return name;
    }
    for (const f of shape.fields) body.push(fieldWrite(f));
    if (shape.indexValue) {
      const iv = shape.indexValue;
      const ksT = arrayOf(STRING);
      locals.push(
        { id: "ks.0", name: "ks", type: ksT, mutable: false },
        { id: "i.0", name: "i", type: F64, mutable: true },
        { id: "k.0", name: "k", type: STRING, mutable: false },
        { id: "raw.0", name: "raw", type: iv, mutable: false },
      );
      const rawRead: IrExpr = { kind: "recordKeyGet", obj: sRef, shapeId, key: ref("k.0", STRING), overflowOnly: true, type: iv, loc };
      const utag = iv.kind === "union" ? L.armTag(iv.unionId, UNDEFINED_T) : -1;
      const innerBody: IrStmt[] = [
        { kind: "varDecl", localId: "k.0", init: { kind: "arrayGet", arr: ref("ks.0", ksT), index: ref("i.0", F64), type: STRING, loc }, loc },
        { kind: "varDecl", localId: "raw.0", init: rawRead, loc },
      ];
      const rawRef = ref("raw.0", iv);
      void utag;
      innerBody.push(writeFor(ref("k.0", STRING), rawRef, iv));
      body.push(
        { kind: "varDecl", localId: "ks.0", init: { kind: "recordOvfKeys", obj: sRef, shapeId, type: ksT, loc }, loc },
        {
          kind: "for",
          init: { kind: "varDecl", localId: "i.0", init: num(0), loc },
          cond: { kind: "bin", op: "<", left: ref("i.0", F64), right: { kind: "arrIntrinsic", method: "length", receiver: ref("ks.0", ksT), args: [], type: F64, loc }, type: BOOL, loc },
          update: { kind: "assign", localId: "i.0", value: { kind: "bin", op: "+", left: ref("i.0", F64), right: num(1), type: F64, loc }, loc },
          body: innerBody,
          loc,
        },
      );
    }
    body.push({ kind: "return", value: outRef, loc });
    L.liftedFns.push({ name, params: [{ localId: "s.0", name: "s", type: recT }], returnType: arrT, locals, body, loc });
    return name;
  }
