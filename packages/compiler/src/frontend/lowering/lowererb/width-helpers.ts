/* Lowerer part: the width-copy helpers: record, tuple-to-array, empty-array and array
 * width helpers, object-to-record and record-to-class plans with their
 * helpers, and class statics projections.
 *
 * Installed on Lowerer.prototype by installPart (lowerer.ts). */
import { type IrExpr, type IrStmt, type IrType, type SrcLoc, BOOL, F64, UNDEFINED_T, typeKey } from "../../../ir/nodes.js";
import { ClassInfo } from "../classes/class-info.js";
import { findMethodOn, findStaticOn, findGenericMethodOn, findGenericStaticOn } from "../classes/hierarchy.js";
import { classCopyDecided } from "../record-order/any-order.js";
import { orderNoteCopy } from "../record-order/copies.js";
import { isUndef } from "../record-order/ir.js";
import { dynUndefinedExpr } from "../binding-types.js";
import type { WidthLift } from "../width-lift.js";
import type { Lowerer } from "../lowerer.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const lwWidthHelpersPart = {
  recordWidthHelper(fromId: string, toId: string, loc: SrcLoc): string | null {
    const from = this.shapes.get(fromId);
    const to = this.shapes.get(toId);
    if (!from || !to) return null;
    // Plan every target field BEFORE interning anything (interned helpers
    // are part of the emitted program; a later field's failure must not
    // orphan one).
    const plan = this.recordWidthPlan(fromId, toId);
    if (!plan) return null;
    const key = `rec:${fromId}:${toId}`;
    const existing = this.widthHelpers.get(key);
    if (existing) return existing;
    // A copy without a generic function its literal holds (GH #870).
    if ([...(this.genericShapes.get(fromId) ?? [])].some((held) => !plan.has(held))) this.generics.lost = true;
    const name = `%rec.width.${this.widthHelpers.size}`;
    // Interned BEFORE the body builds: a recursive nested-width field
    // (self-referential shapes) resolves to this helper itself.
    this.widthHelpers.set(key, name);
    const fromT: IrType = { kind: "record", shapeId: fromId };
    const toT: IrType = { kind: "record", shapeId: toId };
    const r: IrExpr = { kind: "varRef", localId: "r.0", type: fromT, loc };
    const lit: IrExpr = {
      kind: "recordLit",
      fields: to.fields.map((f) => {
        const lift = plan.get(f.name)!;
        if ("slotUndef" in lift) return { name: f.name, value: { kind: "slotUndef", type: f.type, loc } satisfies IrExpr };
        if ("absentDyn" in lift) {
          // The unset 'unknown' field: the dyn undefined — exactly
          // the absent-property read's answer.
          return { name: f.name, value: dynUndefinedExpr(loc) };
        }
        if ("absent" in lift) {
          if (f.type.kind !== "union") throw new Error("lowerer bug: absent lift against a non-union field");
          // The unset optional field: build the undefined arm.
          return {
            name: f.name,
            value: {
              kind: "unionWrap",
              unionId: f.type.unionId,
              tag: lift.utag,
              value: { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc },
              type: f.type,
              loc,
            } satisfies IrExpr,
          };
        }
        const get: IrExpr = { kind: "recordGet", obj: r, shapeId: fromId, field: f.name, spreadCopy: true, type: lift.src, loc };
        return { name: f.name, value: this.applyWidthLift(lift.lift, get, f.type, loc) };
      }),
      type: toT,
      loc,
    };
    const copy = orderNoteCopy(this, lit, toId, r, fromId, loc); // GH #132
    this.liftedFns.push({
      name,
      params: [{ localId: "r.0", name: "r", type: fromT }],
      returnType: toT,
      locals: [{ id: "r.0", name: "r", type: fromT, mutable: true }],
      body: [
        // The note reads the source's keys: a missing record has none to
        // read, and its copy is missing too.
        ...(copy === lit ? [] : [{ kind: "if", cond: isUndef(r, loc), then: [{ kind: "return", value: { kind: "slotUndef", type: toT, loc }, loc }], else_: null, loc } satisfies IrStmt]),
        { kind: "return", value: copy, loc },
      ],
      loc,
    });
    return name;
  },

  /** Interned `%arr.width.<n>(a)` — the per-element copy loop over
   * widthLiftPlan's element lift: out = []; n = a.length; for (...)
   * out.push(lift(a[i])); return out. Record elements reshape
   * (recordWidthHelper), union elements wrap or re-tag (`number[]` into
   * `(number | undefined)[]`), nested arrays recurse. Null when the
   * element pair isn't width-liftable. */
  /** Interned `%tup.arr.<n>(t)` — rebuilds a TUPLE as an ARRAY: positions
   * read in order, each lifted into the element type under widthLiftPlan.
   * Null unless the source shape really is a tuple whose every position
   * lifts (records with named fields never relate to arrays). */
  tupleArrayWidthHelper(fromId: string, toT: IrType & { kind: "array" }, loc: SrcLoc): string | null {
    const from = this.shapes.get(fromId);
    if (!from || !from.tuple) return null;
    const lifts: WidthLift[] = [];
    for (const f of from.fields) {
      const lift = this.widthLiftPlan(f.type, toT.elem);
      if (!lift) return null;
      lifts.push(lift);
    }
    const key = `tuparr:${fromId}:${typeKey(toT.elem)}`;
    const existing = this.widthHelpers.get(key);
    if (existing) return existing;
    const name = `%tup.arr.${this.widthHelpers.size}`;
    this.widthHelpers.set(key, name);
    const fromT: IrType = { kind: "record", shapeId: fromId };
    const t: IrExpr = { kind: "varRef", localId: "t.0", type: fromT, loc };
    this.liftedFns.push({
      name,
      params: [{ localId: "t.0", name: "t", type: fromT }],
      returnType: toT,
      locals: [{ id: "t.0", name: "t", type: fromT, mutable: true }],
      body: [
        {
          kind: "return",
          value: {
            kind: "arrayLit",
            elems: from.fields.map((f, i) =>
              this.applyWidthLift(
                lifts[i]!,
                { kind: "recordGet", obj: t, shapeId: fromId, field: f.name, type: f.type, loc },
                toT.elem,
                loc,
              ),
            ),
            type: toT,
            loc,
          },
          loc,
        },
      ],
      loc,
    });
    return name;
  },

  /** Interned `%arr.empty.<n>(a)` — the EMPTY-array lift's build side: a
   * unit-only-element array reshapes into any data-element array by
   * answering a FRESH empty array, after a runtime non-empty trap (a
   * genuinely inhabited `(null | undefined)[]` cannot reshape — a check
   * Node never makes, so it ends the program: SEMANTICS.md S122). */
  emptyArrayLiftHelper(fromT: IrType & { kind: "array" }, toT: IrType & { kind: "array" }, loc: SrcLoc): string {
    const key = `emptyarr:${typeKey(fromT.elem)}:${typeKey(toT.elem)}`;
    const existing = this.widthHelpers.get(key);
    if (existing) return existing;
    const name = `%arr.empty.${this.widthHelpers.size}`;
    this.widthHelpers.set(key, name);
    const a: IrExpr = { kind: "varRef", localId: "a.0", type: fromT, loc };
    this.liftedFns.push({
      name,
      params: [{ localId: "a.0", name: "a", type: fromT }],
      returnType: toT,
      locals: [{ id: "a.0", name: "a", type: fromT, mutable: true }],
      body: [
        {
          kind: "if",
          cond: {
            kind: "bin",
            op: "!==",
            left: { kind: "arrIntrinsic", method: "length", receiver: a, args: [], type: F64, loc },
            right: { kind: "numLit", value: 0, type: F64, loc },
            type: BOOL,
            loc,
          },
          // GH #86 review (SEMANTICS.md S122): a check Node never makes —
          // it ends the program; the helper is shared, so no single line.
          then: [
            {
              kind: "runtimeFence",
              code: "SC1090",
              message: `expected ${this.fmt(toT)} (a non-empty ${this.fmt(fromT)} has no elements the target can hold) [SC1090 at an empty-array conversion]`,
              loc,
            },
          ],
          else_: [],
          loc,
        },
        { kind: "return", value: { kind: "arrayLit", elems: [], type: toT, loc }, loc },
      ],
      loc,
    });
    return name;
  },

  arrayWidthHelper(fromT: IrType & { kind: "array" }, toT: IrType & { kind: "array" }, loc: SrcLoc,): string | null {
    const fromElem = fromT.elem;
    const toElem = toT.elem;
    const elemLift = this.widthLiftPlan(fromElem, toElem);
    if (!elemLift || elemLift.how === "copy") return null;
    const key = `arr:${typeKey(fromElem)}:${typeKey(toElem)}`;
    const existing = this.widthHelpers.get(key);
    if (existing) return existing;
    const name = `%arr.width.${this.widthHelpers.size}`;
    this.widthHelpers.set(key, name);
    const arrT: IrType = { kind: "array", elem: fromElem };
    const outT: IrType = { kind: "array", elem: toElem };
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const num = (value: number): IrExpr => ({ kind: "numLit", value, type: { kind: "f64" }, loc });
    const f64: IrType = { kind: "f64" };
    this.liftedFns.push({
      name,
      params: [{ localId: "a.0", name: "a", type: arrT }],
      returnType: outT,
      locals: [
        { id: "a.0", name: "a", type: arrT, mutable: true },
        { id: "out.0", name: "out", type: outT, mutable: false },
        { id: "n.0", name: "n", type: f64, mutable: false },
        { id: "i.0", name: "i", type: f64, mutable: true },
      ],
      body: [
        { kind: "varDecl", localId: "out.0", init: { kind: "arrayLit", elems: [], type: outT, loc }, loc },
        {
          kind: "varDecl",
          localId: "n.0",
          init: { kind: "arrIntrinsic", method: "length", receiver: ref("a.0", arrT), args: [], type: f64, loc },
          loc,
        },
        {
          kind: "for",
          init: { kind: "varDecl", localId: "i.0", init: num(0), loc },
          cond: { kind: "bin", op: "<", left: ref("i.0", f64), right: ref("n.0", f64), type: BOOL, loc },
          update: {
            kind: "assign",
            localId: "i.0",
            value: { kind: "bin", op: "+", left: ref("i.0", f64), right: num(1), type: f64, loc },
            loc,
          },
          body: [
            {
              kind: "exprStmt",
              expr: {
                kind: "arrIntrinsic",
                method: "push",
                receiver: ref("out.0", outT),
                args: [
                  this.applyWidthLift(
                    elemLift,
                    { kind: "arrayGet", arr: ref("a.0", arrT), index: ref("i.0", f64), type: fromElem, loc },
                    toElem,
                    loc,
                  ),
                ],
                type: f64,
                loc,
              },
              loc,
            },
          ],
          loc,
        },
        { kind: "return", value: ref("out.0", outT), loc },
      ],
      loc,
    });
    return name;
  },

  /** The planning half of objRecordWidthHelper — how a CLASS INSTANCE
   * projects into a record shape (tsc's structural view of classes makes
   * `new Point(0,0)` flow into `{x: number; y: number}` slots). Every
   * target field must be a plain instance FIELD on the class (inherited
   * included) whose type lifts, or a missing optional-flavored field
   * completing to its undefined arm — but never a field the class
   * satisfies through a METHOD or accessor (bound method references have
   * no lowering; the plan declines instead of projecting a lie). Builtin
   * runtime layouts (the Error/EventEmitter/stream chains) decline: their
   * fields aren't plain emitted storage. */
  objToRecordPlan(className: string, toId: string): Map<string, { src: IrType; lift: WidthLift } | { absent: true; utag: number }> | null {
    const info = this.classes.get(className);
    const to = this.shapes.get(toId);
    if (!info || !to || to.indexValue || to.tuple) return null;
    // Reserved slots (%call hybrids, %get:/%set: accessor closures) are
    // not projectable storage.
    if (to.fields.some((f) => f.name.startsWith("%"))) return null;
    for (let c: ClassInfo | null = info; c; c = c.base) {
      if (c.builtinError || c.builtinEmitter || c.builtinStream !== undefined || c.def.runtime) return null;
    }
    const key = `obj:${className}:${toId}`;
    if (this.widthPlanning.has(key)) return new Map();
    this.widthPlanning.add(key);
    try {
      const plan = new Map<string, { src: IrType; lift: WidthLift } | { absent: true; utag: number }>();
      for (const tf of to.fields) {
        // A method/accessor satisfying the checker has no projectable
        // value — decline the whole plan, field or not.
        if (tf.added === true && tf.type.kind === "union") {
          // An added key (GH #307) the type does not declare: copied when
          // the class has a field of it that fits, else left out.
          const ft = findMethodOn(this, info, tf.name) ? undefined : info.fields.get(tf.name);
          const lift = ft === undefined ? null : this.widthLiftPlan(ft, tf.type);
          plan.set(tf.name, ft !== undefined && lift ? { src: ft, lift } : { absent: true, utag: this.armTag(tf.type.unionId, UNDEFINED_T) });
          continue;
        }
        if (
          findMethodOn(this, info, tf.name) ||
          findMethodOn(this, info, `get:${tf.name}`) ||
          findGenericMethodOn(this, info, tf.name)
        ) {
          return null;
        }
        const ft = info.fields.get(tf.name);
        if (ft === undefined) {
          if (tf.type.kind !== "union") return null;
          const def = this.unions.get(tf.type.unionId);
          const utag = def ? def.arms.findIndex((a) => a.kind === "undefinedT") : -1;
          if (utag < 0) return null;
          plan.set(tf.name, { absent: true, utag });
          continue;
        }
        const lift = this.widthLiftPlan(ft, tf.type);
        if (!lift) return null;
        plan.set(tf.name, { src: ft, lift });
      }
      return plan;
    } finally {
      this.widthPlanning.delete(key);
    }
  },

  /** Interned `%obj.width.<n>(o)` — builds a record from a class
   * instance's fields under objToRecordPlan: the width-copy stance
   * (divergence 305 — a fresh record, mutations don't alias, extra class
   * members drop). */
  objRecordWidthHelper(className: string, toId: string, loc: SrcLoc): string | null {
    const to = this.shapes.get(toId);
    if (!to) return null;
    const plan = this.objToRecordPlan(className, toId);
    if (!plan) return null;
    this.generics.takenWhole.add(this.classes.get(className)!);
    const key = `obj:${className}:${toId}`;
    const existing = this.widthHelpers.get(key);
    if (existing) return existing;
    const name = `%obj.width.${this.widthHelpers.size}`;
    this.widthHelpers.set(key, name);
    const fromT: IrType = { kind: "object", className };
    const toT: IrType = { kind: "record", shapeId: toId };
    const o: IrExpr = { kind: "varRef", localId: "o.0", type: fromT, loc };
    this.liftedFns.push({
      name,
      params: [{ localId: "o.0", name: "o", type: fromT }],
      returnType: toT,
      locals: [{ id: "o.0", name: "o", type: fromT, mutable: true }],
      body: [
        {
          kind: "return",
          value: classCopyDecided({
            kind: "recordLit",
            fields: to.fields.map((f) => {
              const lift = plan.get(f.name)!;
              if ("absent" in lift) {
                if (f.type.kind !== "union") throw new Error("lowerer bug: absent lift against a non-union field");
                return {
                  name: f.name,
                  value: {
                    kind: "unionWrap",
                    unionId: f.type.unionId,
                    tag: lift.utag,
                    value: { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc },
                    type: f.type,
                    loc,
                  } satisfies IrExpr,
                };
              }
              const get: IrExpr = { kind: "fieldGet", obj: o, className, field: f.name, type: lift.src, loc };
              return { name: f.name, value: this.applyWidthLift(lift.lift, get, f.type, loc) };
            }),
            type: toT,
            loc,
          }, this.classes.get(className)!, to),
          loc,
        },
      ],
      loc,
    });
    return name;
  },

  /** The planning half of recordClassWidthHelper — how a RECORD enters a
   * class-instance slot. Construction IS the projection, so the class
   * must be a pure parameter-property data class: its own trivial
   * constructor (every parameter a parameter property, empty body), no
   * other fields, no methods/accessors anywhere in the chain (a
   * fabricated instance must carry no behavior the record lacks), no
   * decoration, no base beyond a generic FAMILY ancestor (fieldless and
   * methodless by construction). Each constructor parameter takes the
   * same-named source field under widthLiftPlan, or — omittable params —
   * the absent undefined arm. One entry per constructor parameter, in
   * parameter order. */
  recordToClassPlan(fromId: string, className: string): ({ field: string; src: IrType; lift: WidthLift } | { absent: true })[] | null {
    const from = this.shapes.get(fromId);
    const info = this.classes.get(className);
    if (!from || !info || from.indexValue || from.tuple) return null;
    if (from.fields.some((f) => f.name.startsWith("%"))) return null;
    if (!info.decl || info.def.abstract || info.def.runtime || info.generic) return null;
    if (info.builtinError || info.builtinEmitter || info.builtinStream !== undefined) return null;
    if (info.classDecorators) return null;
    if (info.base && !(info.base.generic && !info.base.base)) return null;
    for (let c: ClassInfo | null = info; c; c = c.base) {
      if (
        c.methods.size > 0 ||
        (c.genericMethods?.size ?? 0) > 0 ||
        (c.symbolFields?.size ?? 0) > 0 ||
        c.throwingSetters.length > 0 ||
        (c.def.abstractMethods?.length ?? 0) > 0
      ) {
        return null;
      }
    }
    if (!info.ctor || info.ctor.body === undefined || info.ctor.body.statements.length > 0) return null;
    const props = info.paramProps ?? [];
    if (props.length !== info.ctorParams.length) return null;
    // Every layout field must come from a parameter property (no declared
    // fields with initializers the projection would silently prefer).
    if (info.def.fields.length !== props.length) return null;
    const key = `cls:${fromId}:${className}`;
    if (this.widthPlanning.has(key)) return [];
    this.widthPlanning.add(key);
    try {
      const plan: ({ field: string; src: IrType; lift: WidthLift } | { absent: true })[] = [];
      for (let i = 0; i < props.length; i++) {
        const shape = info.ctorParams[i];
        if (!shape || (shape.mode !== "required" && shape.mode !== "omittable")) return null;
        const name = props[i]!.name;
        const ff = from.fields.find((f) => f.name === name);
        if (!ff) {
          if (shape.mode !== "omittable" || shape.type.kind !== "union") return null;
          const def = this.unions.get(shape.type.unionId);
          if (!def || !def.arms.some((a) => a.kind === "undefinedT")) return null;
          plan.push({ absent: true });
          continue;
        }
        const lift = this.widthLiftPlan(ff.type, shape.type);
        if (!lift) return null;
        plan.push({ field: name, src: ff.type, lift });
      }
      return plan;
    } finally {
      this.widthPlanning.delete(key);
    }
  },

  /** Interned `%cls.width.<n>(r)` — `new C(r.p1, ..., r.pn)` under
   * recordToClassPlan: the record's fields become the trivial
   * constructor's arguments (divergence 305's copy stance — a fresh
   * instance, mutations don't alias, and `instanceof C` answers true
   * where Node's plain object answers false). */
  recordClassWidthHelper(fromId: string, className: string, loc: SrcLoc): string | null {
    const info = this.classes.get(className);
    if (!info) return null;
    const plan = this.recordToClassPlan(fromId, className);
    if (!plan) return null;
    const key = `cls:${fromId}:${className}`;
    const existing = this.widthHelpers.get(key);
    if (existing) return existing;
    const name = `%cls.width.${this.widthHelpers.size}`;
    this.widthHelpers.set(key, name);
    this.noteEdge(`%${className}.constructor`);
    const fromT: IrType = { kind: "record", shapeId: fromId };
    const toT: IrType = { kind: "object", className };
    const r: IrExpr = { kind: "varRef", localId: "r.0", type: fromT, loc };
    const args = plan.map((entry, i): IrExpr => {
      const shape = info.ctorParams[i]!;
      if ("absent" in entry) {
        const u = this.wrappedUndefined(shape.type, loc);
        if (!u) throw new Error("lowerer bug: planned absent ctor arg has no undefined arm");
        return u;
      }
      const get: IrExpr = { kind: "recordGet", obj: r, shapeId: fromId, field: entry.field, type: entry.src, loc };
      return this.applyWidthLift(entry.lift, get, shape.type, loc);
    });
    this.liftedFns.push({
      name,
      params: [{ localId: "r.0", name: "r", type: fromT }],
      returnType: toT,
      locals: [{ id: "r.0", name: "r", type: fromT, mutable: true }],
      body: [
        { kind: "return", value: { kind: "new", className, args, type: toT, loc }, loc },
      ],
      loc,
    });
    return name;
  },

  /** A CLASS VALUE's statics projected into a record shape (`var f:
   * ShapeFactory = Shape`): the record literal capturing static FIELDS as
   * copies of their globals and static METHODS as the zero-capture
   * closures `const f = C.m` builds (params all required — value-form
   * completion rules stay out of coercions). Inherited statics resolve
   * like JS's class-object prototype walk. Divergence 305's copy stance:
   * later writes to a writable static field don't flow into the record
   * (Node aliases the one class object). Null when any target field has
   * no projectable static. */
  classStaticsProjection(className: string, toId: string, loc: SrcLoc): IrExpr | null {
    const info = this.classes.get(className);
    const to = this.shapes.get(toId);
    if (!info || !to || to.indexValue || to.tuple) return null;
    if (to.fields.some((f) => f.name.startsWith("%"))) return null;
    if (info.generic || !info.decl) return null;
    const fields: (IrExpr & { kind: "recordLit" })["fields"] = [];
    for (const tf of to.fields) {
      if (findGenericStaticOn(this, info, tf.name)) return null;
      const found = findStaticOn(this, info, tf.name);
      if (!found) {
        if (tf.type.kind !== "union") return null;
        const u = this.wrappedUndefined(tf.type, loc);
        if (!u) return null;
        fields.push({ name: tf.name, value: u });
        continue;
      }
      if (found.field !== undefined) {
        const read: IrExpr = { kind: "varRef", localId: found.field.globalId, type: found.field.type, loc };
        const lift = this.widthLiftPlan(found.field.type, tf.type);
        if (!lift) return null;
        fields.push({ name: tf.name, value: this.applyWidthLift(lift, read, tf.type, loc) });
        continue;
      }
      if (found.method.params.some((p) => p.mode !== "required")) return null;
      const funcType: IrType = {
        kind: "func",
        params: found.method.params.map((p) => p.type),
        ret: found.method.ret,
      };
      const lift = this.widthLiftPlan(funcType, tf.type);
      if (!lift) return null;
      const fnName = `%${found.declarer.def.name}.static:${tf.name}`;
      this.noteEdge(fnName);
      const closure: IrExpr = { kind: "closure", fnName, captures: [], type: funcType, loc };
      fields.push({ name: tf.name, value: this.applyWidthLift(lift, closure, tf.type, loc) });
    }
    // A static `then` the record has no field for is dropped, as an excess
    // field of a literal is (thenables/copy-origins.ts).
    const then = to.fields.some((f) => f.name === "then") ? null : findStaticOn(this, info, "then");
    if (then?.field !== undefined) {
      fields.push({ name: "then", drop: true, live: true, value: { kind: "varRef", localId: then.field.globalId, type: then.field.type, loc } });
    } else if (then) {
      const fnName = `%${then.declarer.def.name}.static:then`;
      this.noteEdge(fnName);
      fields.push({ name: "then", drop: true, value: { kind: "closure", fnName, captures: [], type: { kind: "func", params: then.method.params.map((p) => p.type), ret: then.method.ret }, loc } });
    }
    return { kind: "recordLit", fields, type: { kind: "record", shapeId: toId }, loc };
  },
} satisfies ThisType<Lowerer> & PartMethods;

declare module "../lowerer.js" {
  interface Lowerer {
    recordWidthHelper: (typeof lwWidthHelpersPart)["recordWidthHelper"];
    tupleArrayWidthHelper: (typeof lwWidthHelpersPart)["tupleArrayWidthHelper"];
    emptyArrayLiftHelper: (typeof lwWidthHelpersPart)["emptyArrayLiftHelper"];
    arrayWidthHelper: (typeof lwWidthHelpersPart)["arrayWidthHelper"];
    objToRecordPlan: (typeof lwWidthHelpersPart)["objToRecordPlan"];
    objRecordWidthHelper: (typeof lwWidthHelpersPart)["objRecordWidthHelper"];
    recordToClassPlan: (typeof lwWidthHelpersPart)["recordToClassPlan"];
    recordClassWidthHelper: (typeof lwWidthHelpersPart)["recordClassWidthHelper"];
    classStaticsProjection: (typeof lwWidthHelpersPart)["classStaticsProjection"];
  }
}
