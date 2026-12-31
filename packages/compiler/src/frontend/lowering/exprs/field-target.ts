/* Assignable field targets (FieldTarget): resolving one, symbol-keyed
 * fields, and reading, writing and compound-assigning through it. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { checkedRead } from "../record-families.js";
import { DYN, F64, IrExpr, IrStmt, IrType, STRING, SrcLoc, VOID } from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { CompoundOp } from "../surfaces/syntax.js";
import { classUnionReceiver, lowerClassReceiver } from "../lower-class-unions.js";
import { bigArith, bigLitOf, bigStep } from "../lower-bigint.js";
import { keySetReceiver, orderedRecordWrite, steadyKeyWrite, undefWriteGuard } from "./element-write.js";
import { checkedDynKeyGet } from "./keyed-reads.js";
import { phantomRead } from "./phantom-read.js";
import { probeLowerDyn } from "./probes.js";
import { ensureConcatString } from "./to-string.js";
import { anyIncDecSteps, asDynOperand } from "./unary.js";
import { undefPlusGuard } from "./undef-values.js";
import { isIndexTargetRecord } from "../index-targets.js";
import { lowerUnionFieldWrite } from "./union-field-write.js";
import { fitsIndexValue, isDataProperty } from "../../types/keyed-index.js";

/** An assignable `obj.field` target — a class field, a record field, or a
 * class ACCESSOR property (reads become getter calls, writes setter calls;
 * fieldType is the property's one type). */
export type FieldTarget =
  | { container: "class"; obj: IrExpr; className: string; field: string; fieldType: IrType }
  | { container: "record"; obj: IrExpr; shapeId: string; field: string; fieldType: IrType }
  // An UNDECLARED key of an index-signature shape in dot spelling
  // (`r.openai` on `Record<string, T>`): the same overflow read/write path
  // as the bracket form — fieldType is the index signature's VALUE type
  // (the write-slot type; reads arm it with undefined under
  // noUncheckedIndexedAccess in fieldGetExpr).
  | { container: "recordOvf"; obj: IrExpr; shapeId: string; field: string; fieldType: IrType }
  | { container: "accessor"; obj: IrExpr; className: string; field: string; fieldType: IrType }
  // A RECORD accessor property (an object-literal `get x()`/`set x(v)` —
  // the shape carries %get:/%set: closure slots): reads call the getter
  // closure, writes the setter; fieldType is the property's one value type
  // (getter return = setter param — divergent pairs never map). The slot
  // types ride along so the dispatch needs no shape re-lookup.
  | {
      container: "recordAccessor";
      obj: IrExpr;
      shapeId: string;
      field: string;
      fieldType: IrType;
      getType?: IrType & { kind: "func" };
      setType?: IrType & { kind: "func" };
    };

/** Is the access assigned, or read and assigned (`+=`, `++`)? */
function isWriteTarget(access: ts.PropertyAccessExpression): boolean {
  const p = access.parent;
  if (ts.isBinaryExpression(p)) {
    const op = p.operatorToken.kind;
    return p.left === access && op >= ts.SyntaxKind.FirstAssignment && op <= ts.SyntaxKind.LastAssignment;
  }
  return (ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p)) && (p.operator === ts.SyntaxKind.PlusPlusToken || p.operator === ts.SyntaxKind.MinusMinusToken);
}

/** Recognizes `obj.field` as an assignable field target: receiver is a
   * known class instance OR a record, and the member is a field or (class
   * receivers) a declared accessor property. Returns the pieces of a
   * fieldSet/recordSet/accessor-call (minus value/kind) or null. */
  /** The class a member access reads through: the checker's, except for a
   * private member of a dynamic value narrowed to a subclass, whose brand
   * check (private-dyn.ts) yields the declaring class's instance (a base
   * instance holds the brand): the access reads it as that class. */
  function privateOwnerOf(access: ts.PropertyAccessExpression, obj: IrExpr, checkerClass: string): string {
    return ts.isPrivateIdentifier(access.name) && obj.type.kind === "object" ? obj.type.className : checkerClass;
  }

  export function fieldTarget(L: Lowerer, access: ts.PropertyAccessExpression): FieldTarget | null {
    if (L.chainBlocked(access)) return null;
    const mappedIr = L.mapTypeOf(L.typeOf(access.expression));
    // GH #171: a write through a union of classes is their common ancestor's
    // (a read asks lowerUnionProperty, every arm by its tag).
    const receiverIr = (mappedIr?.kind === "union" && isWriteTarget(access) ? classUnionReceiver(L, access) : null) ?? mappedIr;
    if (receiverIr?.kind === "object") {
      const info = L.classes.get(receiverIr.className);
      if (!info) {
        // A receiver typed as a class whose collection deferred: the
        // deferred diagnostics are what explains the miss.
        L.flushDeferredClass(receiverIr.className);
        return null;
      }
      const fieldType = info.fields.get(access.name.text);
      if (fieldType) {
        const obj = lowerClassReceiver(L, access.expression, receiverIr);
        return { container: "class", obj, className: privateOwnerOf(access, obj, receiverIr.className), field: access.name.text, fieldType };
      }
      // Accessor property: either half declared anywhere on the chain
      // makes the name an accessor target (fields and accessors share a
      // namespace — tsc rejects mixing them, so the halves agree on kind).
      const getF = L.findMethodOn(info, `get:${access.name.text}`);
      const setF = L.findMethodOn(info, `set:${access.name.text}`);
      if (getF || setF) {
        const obj = lowerClassReceiver(L, access.expression, receiverIr);
        return {
          container: "accessor",
          obj,
          className: privateOwnerOf(access, obj, receiverIr.className),
          field: access.name.text,
          fieldType: getF ? getF.sig.ret : setF!.sig.params[0]!.type,
        };
      }
      return null;
    }
    if (receiverIr?.kind === "record") {
      const shape = L.shapes.get(receiverIr.shapeId);
      const fieldType = shape?.fields.find((f) => f.name === access.name.text)?.type;
      if (fieldType) {
        const obj = L.lowerExpr(access.expression);
        // A checker-record receiver whose VALUE stayed dyn (the erased
        // all-unknown-fields cast — `(err as { code?: unknown }).code`):
        // decline, and the dyn keyed-read fallback answers.
        if (obj.type.kind !== "record") return null;
        // The VALUE's record is not the checker's (a package value typed
        // by its declarations while the implementation built its own
        // record — SEMANTICS.md S133): the read uses the value's own
        // shape; the declared-type crossing applies to the result.
        if (obj.type.shapeId !== receiverIr.shapeId) {
          const own = L.shapes.get(obj.type.shapeId)?.fields.find((f) => f.name === access.name.text);
          if (!own) return null;
          return { container: "record", obj, shapeId: obj.type.shapeId, field: access.name.text, fieldType: own.type };
        }
        return { container: "record", obj, shapeId: receiverIr.shapeId, field: access.name.text, fieldType };
      }
      // A RECORD accessor property: either slot present makes the name an
      // accessor target (get/set share the property namespace — tsc
      // rejects mixing an accessor with a data property, so the halves
      // agree). Reads dispatch the %get: closure, writes the %set: one.
      {
        const getSlot = shape?.fields.find((f) => f.name === `%get:${access.name.text}`)?.type;
        const setSlot = shape?.fields.find((f) => f.name === `%set:${access.name.text}`)?.type;
        if (getSlot?.kind === "func" || setSlot?.kind === "func") {
          const obj = L.lowerExpr(access.expression);
          if (obj.type.kind !== "record") return null; // dyn-valued receiver: the keyed fallback answers
          const getType = getSlot?.kind === "func" ? getSlot : undefined;
          const setType = setSlot?.kind === "func" ? setSlot : undefined;
          return {
            container: "recordAccessor",
            obj,
            shapeId: receiverIr.shapeId,
            field: access.name.text,
            fieldType: getType ? getType.ret : setType!.params[0]!,
            ...(getType ? { getType } : {}),
            ...(setType ? { setType } : {}),
          };
        }
      }
      // Dot access to an UNDECLARED key of an index-signature shape: tsc
      // types it through the signature — the access resolves to NO property
      // symbol (mapped types like Record<string, T>) or to the signature's
      // own `__index` symbol (interface-declared signatures). A real member
      // symbol means a lib member like `toString` — not an index access;
      // those keep their fences below. It IS the bracket access in dot
      // spelling — the same overflow path.
      const nameSym = L.checker.getSymbolAtLocation(access.name);
      if (shape?.indexValue && !shape.tuple) {
        // A member the shape CANONICALIZATION dropped into the overflow
        // (the header family: @types declares `host?: string` on
        // IncomingHttpHeaders while the canonical shape is a pure index
        // record) is the bracket access in dot spelling too: a PROPERTY
        // declaration whose own type fits within the index value. METHOD
        // members (`toString` — the lib's inherited surface) keep their
        // fences: JS finds the prototype function, never an overflow miss.
        // The keyed representation (types/keyed-index.ts) does the same
        // for a program shape's named members, a mapped type's synthetic
        // ones (`asserts o is R & { readonly [P in K]: V }`) included.
        const canonicalized = (): boolean => {
          if (!nameSym || !isDataProperty(nameSym)) return false;
          const nameDecls = L.checker.declarationsOf(nameSym);
          if (nameDecls.some((d) => !ts.isPropertySignature(d) && !ts.isPropertyAssignment(d) && !ts.isShorthandPropertyAssignment(d))) return false;
          const declared = L.mapTypeOf(L.typeOf(access));
          return declared !== null && declared !== undefined && fitsIndexValue(declared, shape.indexValue!, (id) => L.unions.get(id)?.arms);
        };
        if (!nameSym || nameSym.name === ts.InternalSymbolName.Index || canonicalized()) {
          const obj = keySetReceiver(L, L.lowerExpr(access.expression), receiverIr, access);
          return { container: "recordOvf", obj, shapeId: receiverIr.shapeId, field: access.name.text, fieldType: shape.indexValue };
        }
      }
      return null;
    }
    return null;
  }

/** A STATICALLY-RESOLVABLE unique-symbol key: an identifier whose value
   * resolves (imports included) to a module-level `const k = Symbol(...)`
   * with no description or a literal one. tsc types such a const `unique
   * symbol` — a compile-time identity — so a `this[k]` member is an
   * ordinary hidden field of the static layout, named in Node's inspect
   * spelling (`Symbol(limit)`). Everything else is null and keeps the
   * symbol fences: `symbol`-typed parameters and locals (identity known
   * only at runtime), `Symbol.for(...)` consts (two distinct consts can
   * alias ONE runtime symbol through the global registry — tsc still
   * types them as distinct unique symbols, so static slots would split
   * what JS shares), and computed descriptions (the field name below
   * must BE Node's, for inspect). */
  export function uniqueSymbolKeyOf(L: Lowerer, key: ts.Expression): { sym: ts.Symbol; fieldName: string } | null {
    if (!ts.isIdentifier(key)) return null;
    const t = L.typeOf(key);
    // tsgo WIDENS a unique-symbol const's type to plain `symbol` through a
    // CJS require alias (5.9.3 kept `unique symbol` — the finding-5
    // family), so plain symbol passes this early filter too: every
    // correctness-bearing check is the DECLARATION-shape battery below
    // (module-level const initialized by a literal-description Symbol()),
    // which a runtime-identity symbol value can never satisfy.
    if (!(t.flags & (ts.TypeFlags.UniqueESSymbol | ts.TypeFlags.ESSymbol))) return null;
    const sym = L.resolveValueSymbol(key);
    const decl = sym ? L.checker.valueDeclarationOf(sym) : undefined;
    if (!sym || !decl || !ts.isVariableDeclaration(decl)) return null;
    if (!(ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const)) return null;
    // Module level only: a unique-symbol const inside a FUNCTION is a
    // fresh runtime identity per call — one static slot would conflate
    // what JS keeps distinct.
    if (!ts.isVariableStatement(decl.parent.parent) || !ts.isSourceFile(decl.parent.parent.parent)) return null;
    const init = decl.initializer;
    if (!init || !ts.isCallExpression(init) || init.questionDotToken) return null;
    if (!ts.isIdentifier(init.expression) || init.expression.text !== "Symbol") return null;
    if (!L.isStdlibSymbol(L.checker.getSymbolAtLocation(init.expression))) return null;
    const arg = init.arguments.length === 0 ? null : init.arguments.length === 1 ? init.arguments[0]! : undefined;
    if (arg === undefined) return null;
    if (arg !== null && !ts.isStringLiteral(arg) && !ts.isNoSubstitutionTemplateLiteral(arg)) return null;
    // Symbol() and Symbol('') both print `Symbol()` — Node's toString.
    return { sym, fieldName: `Symbol(${arg?.text ?? ""})` };
  }

/** The declared symbol-keyed field (class name / layout field / type)
   * `expr` resolves to, WITHOUT lowering the receiver — the routing test
   * for the wiring sites (statement dispatch must not emit anything when
   * it declines). Null off class receivers, for non-static keys, and for
   * keys no class on the chain declares. */
  export function symbolFieldInfo(L: Lowerer, expr: ts.ElementAccessExpression,): { className: string; field: string; fieldType: IrType } | null {
    if (L.chainBlocked(expr)) return null;
    const receiverIr = L.mapTypeOf(L.typeOf(expr.expression));
    if (receiverIr?.kind !== "object") return null;
    const info = L.classes.get(receiverIr.className);
    if (!info) {
      L.flushDeferredClass(receiverIr.className);
      return null;
    }
    const key = uniqueSymbolKeyOf(L, expr.argumentExpression);
    if (!key) return null;
    const field = info.symbolFields?.get(key.sym);
    if (field === undefined) return null;
    const fieldType = info.fields.get(field);
    if (!fieldType) return null;
    return { className: receiverIr.className, field, fieldType };
  }

/** `obj[k]` as an assignable field target — the symbol-keyed twin of
   * fieldTarget's class branch (the receiver lowers here, exactly once). */
  export function symbolFieldTarget(L: Lowerer, expr: ts.ElementAccessExpression): FieldTarget | null {
    const info = symbolFieldInfo(L, expr);
    if (!info) return null;
    const obj = lowerClassReceiver(L, expr.expression, { kind: "object", className: info.className });
    return { container: "class", obj, className: info.className, field: info.field, fieldType: info.fieldType };
  }

/** The read expression for a field target (fieldGet / recordGet /
   * getter call). `blame` locates the rejection of a setter-only read —
   * tsc-clean (the property types as the setter's param), but Node yields
   * undefined, which these property types cannot represent. */
  export function fieldGetExpr(L: Lowerer, target: FieldTarget, loc: SrcLoc, blame: ts.Node): IrExpr {
    // A record-shaped CHECKER target whose receiver VALUE lives in the checked-dynamic tree
    // (a JS file-scope object-literal global): the checked-dynamic keyed
    // read — dynKeyGet (a missing key answers the dyn undefined, exactly
    // JS); consumers validate (dynCheck) where a static type is required.
    if (
      (target.container === "record" || target.container === "recordOvf") &&
      target.obj.type.kind === "dyn"
    ) {
      return checkedDynKeyGet(L, {
        kind: "dynKeyGet",
        key: { kind: "strLit", value: target.field, type: STRING, loc },
        value: target.obj,
        type: DYN,
        loc,
      });
    }
    if (target.container === "accessor") {
      const getF = L.findMethodOn(L.classes.get(target.className) ?? null, `get:${target.field}`);
      if (!getF) {
        L.unsupported(
          "SC1090",
          blame,
          `reading a property that has only a setter ('${target.field}' — Node would yield undefined)`,
        );
      }
      return L.accessorCall(target.className, `get:${target.field}`, target.obj, [], getF.sig.ret, loc);
    }
    // Record accessor properties: the read IS a call of the %get: closure
    // — once per read, side effects and all (JS's evaluation). The
    // setter-only read keeps the class-path fence: the property types as
    // the setter's param where Node yields undefined.
    if (target.container === "recordAccessor") {
      if (!target.getType) {
        L.unsupported(
          "SC1090",
          blame,
          `reading a property that has only a setter ('${target.field}' — Node would yield undefined)`,
        );
      }
      const closure: IrExpr = {
        kind: "recordGet",
        obj: target.obj,
        shapeId: target.shapeId,
        field: `%get:${target.field}`,
        type: target.getType,
        loc,
      };
      return { kind: "callValue", callee: closure, args: [], type: target.getType.ret, loc };
    }
    // Overflow dot reads: exactly the bracket read with a literal key —
    // recordKeyGet, overflowOnly (the name declares no field by
    // construction), typed as the index value armed with undefined under
    // noUncheckedIndexedAccess (mirroring lowerRecordKeyRead).
    if (target.container === "recordOvf") {
      let t: IrType = target.fieldType;
      if (L.program.getCompilerOptions().noUncheckedIndexedAccess) {
        const armed = L.withUndefinedArmOf(t);
        if (!armed) L.badType(blame, L.typeOf(blame));
        t = armed;
      }
      return {
        kind: "recordKeyGet",
        obj: target.obj,
        shapeId: target.shapeId,
        key: { kind: "strLit", value: target.field, type: STRING, loc },
        overflowOnly: true,
        written: true,
        type: t,
        loc,
      };
    }
    if (target.container === "class") {
      const read: IrExpr = { kind: "fieldGet", obj: target.obj, className: target.className, field: target.field, type: target.fieldType, loc };
      // DEFERRED-INIT fields (`stream!: T` assigned past the constructor's
      // top level — ClassInfo.deferredInitFields): the SLOT is the
      // undefined-armed union; the read CHECKED-extracts the declared type
      // — a genuinely unassigned read throws the catchable TypeError
      // where Node reads an undefined the declared type cannot hold.
      if (
        L.classes.get(target.className)?.deferredInitFields?.has(target.field) === true &&
        target.fieldType.kind === "union"
      ) {
        const inner = L.stripUndefinedArm(target.fieldType);
        const helper = L.deferredReadHelper(target.fieldType.unionId, inner, loc);
        if (helper) return { kind: "call", callee: helper, args: [read], type: inner, loc };
      }
      return read;
    }
    return phantomRead(L, { kind: "recordGet", obj: target.obj, shapeId: target.shapeId, field: target.field, type: target.fieldType, loc }, blame);
  }

/** The write statement for a field target (fieldSet / recordSet / setter
   * call). A write to a getter-only property never gets here in a clean
   * program (tsc's TS2540 is the fence); the rejection is the backstop. */
  export function fieldSetStmt(L: Lowerer, target: FieldTarget, value: IrExpr, loc: SrcLoc, blame: ts.Node): IrStmt {
    // A record-shaped CHECKER target whose receiver VALUE lives in the checked-dynamic tree:
    // the checked-dynamic keyed write — dyn.keySet (later writes win,
    // insertion order; Node's TypeErrors on non-object receivers), the
    // value converting into the checked-dynamic tree.
    if (
      (target.container === "record" || target.container === "recordOvf") &&
      target.obj.type.kind === "dyn"
    ) {
      const v = L.coerceToExpected(value, DYN);
      if (v.type.kind !== "dyn") {
        L.unsupported(
          "SC1101",
          blame,
          `storing '${L.fmt(value.type)}' values in a checked-dynamic object (the value cannot convert into the checked-dynamic tree)`,
        );
      }
      return {
        kind: "exprStmt",
        expr: {
          kind: "libCall",
          fn: "dyn.keySet",
          args: [target.obj, { kind: "strLit", value: target.field, type: STRING, loc }, v],
          type: VOID,
          loc,
        },
        loc,
      };
    }
    if (target.container === "accessor") {
      const setF = L.findMethodOn(L.classes.get(target.className) ?? null, `set:${target.field}`);
      if (!setF) L.unsupported("SC1090", blame, `assignment to the getter-only property '${target.field}'`);
      return {
        kind: "exprStmt",
        expr: L.accessorCall(target.className, `set:${target.field}`, target.obj, [value], VOID, loc),
        loc,
      };
    }
    // Record accessor properties: the write calls the %set: closure with
    // the coerced value. A getter-only write never gets here in a clean
    // program (tsc's TS2540); the rejection is the backstop.
    if (target.container === "recordAccessor") {
      if (!target.setType) {
        L.unsupported("SC1090", blame, `assignment to the getter-only property '${target.field}'`);
      }
      const closure: IrExpr = {
        kind: "recordGet",
        obj: target.obj,
        shapeId: target.shapeId,
        field: `%set:${target.field}`,
        type: target.setType,
        loc,
      };
      return {
        kind: "exprStmt",
        expr: { kind: "callValue", callee: closure, args: [value], type: VOID, loc },
        loc,
      };
    }
    // Overflow dot writes: the bracket write with a literal key — a pure
    // overflow insert (recordKeySet, overflowOnly: the name declares no
    // field, so no declared collision exists to validate). The value was
    // coerced into the index-value slot type by the caller.
    if (target.container === "recordOvf") {
      return steadyKeyWrite(L, {
        kind: "recordKeySet",
        obj: target.obj,
        shapeId: target.shapeId,
        key: { kind: "strLit", value: target.field, type: STRING, loc },
        value,
        overflowOnly: true,
        written: true,
        loc,
      });
    }
    if (target.container !== "class") {
      return orderedRecordWrite(L, { kind: "recordSet", obj: target.obj, shapeId: target.shapeId, field: target.field, value, loc }, true);
    }
    return undefWriteGuard(L, { kind: "fieldSet", obj: target.obj, className: target.className, field: target.field, value, loc });
  }

/** `obj.f op= e` (and `obj.f++` with rhs null ≡ 1) — the element spelling
   * `obj[k] op= e` included when k is a declared symbol-keyed field.
   * Restricted to side-effect-free receivers (identifier or `this`)
   * because the desugar evaluates the receiver twice. */
  export function lowerFieldCompound(L: Lowerer, access: ts.PropertyAccessExpression | ts.ElementAccessExpression,
    op: CompoundOp,
    rhsNode: ts.Expression | null,
    loc: SrcLoc,): IrStmt {
    if (access.expression.kind === ts.SyntaxKind.SuperKeyword) {
      L.unsupported("SC1090", access, "compound assignment through 'super' (read and write separately)");
    }
    if (!ts.isIdentifier(access.expression) && access.expression.kind !== ts.SyntaxKind.ThisKeyword) {
      L.unsupported("SC1090", access, "compound assignment to fields of computed receivers");
    }
    // A CHECKED-DYNAMIC receiver (`context.actual++` — test/common's call
    // accounting; dot spelling only — symbol-keyed element targets are
    // static fields): read the member (dynKeyGet), VALIDATE it as a
    // number (dynCheck — a non-number member throws the catchable
    // TypeError where JS would ToNumber-coerce; loud, never a silent
    // NaN — SEMANTICS.md), combine, write back (dyn.keySet). The
    // receiver is an identifier (checked above), so evaluating it for
    // read and write matches JS's once-evaluation observably. A
    // TypeScript source's `o.n++` is Node's ToNumeric update instead
    // (anyMemberUpdate).
    if (ts.isPropertyAccessExpression(access)) {
      const probed = probeLowerDyn(L, access.expression);
      if (probed?.type.kind === "dyn") {
        const key: IrExpr = { kind: "strLit", value: access.name.text, type: STRING, loc: locOf(access.name) };
        const read: IrExpr = { kind: "dynKeyGet", key, value: probed, type: DYN, loc };
        const update = anyMemberUpdate(access, rhsNode);
        if (update !== null) {
          const step = anyIncDecSteps(L, update, read, op === "+");
          const recv = L.lowerExpr(access.expression);
          const write: IrExpr = {
            kind: "libCall",
            fn: "dyn.keySet",
            args: [L.sharedDynamic ? asDynOperand(recv) : recv, { ...key }, L.coerceInto(update, step.next, DYN)],
            type: VOID,
            loc,
          };
          return { kind: "block", body: [...step.stmts, { kind: "exprStmt", expr: write, loc }], loc };
        }
        const cur: IrExpr = { kind: "dynCheck", value: read, type: F64, loc };
        const rhs: IrExpr = rhsNode
          ? L.lowerExpr(rhsNode)
          : { kind: "numLit", value: 1, type: F64, loc };
        if (rhs.type.kind !== "f64") L.unsupported("SC1043", access);
        const value: IrExpr = { kind: "bin", op, left: cur, right: rhs, type: F64, loc };
        const recv20 = L.lowerExpr(access.expression);
        const recv2 = L.sharedDynamic ? asDynOperand(recv20) : recv20;
        const boxed: IrExpr = { kind: "dynFrom", value, type: DYN, loc };
        return {
          kind: "exprStmt",
          expr: { kind: "libCall", fn: "dyn.keySet", args: [recv2, { ...key }, boxed], type: VOID, loc },
          loc,
        };
      }
    }
    const targetOf = (): FieldTarget | null =>
      ts.isPropertyAccessExpression(access) ? L.fieldTarget(access) : symbolFieldTarget(L, access);
    const target = targetOf();
    if (!target) {
      // A member every arm of a record union shares (union-field-write.ts).
      const viaUnion = ts.isPropertyAccessExpression(access)
        ? lowerUnionFieldWrite(L, access, (cur, ft) => compoundValue(L, access, op, rhsNode, ft, cur(), false, loc), loc)
        : null;
      if (viaUnion) return viaUnion;
      L.unsupported("SC1090", access, "compound assignment to unsupported field targets");
    }
    // Through an accessor target this desugars to get, op, set — with the
    // receiver an identifier/this, the observable order matches JS exactly:
    // getter, rhs side effects, setter (verified against Node).
    // One world (U1b): an island-typed field (an implicit-any JS field)
    // is the checked-dynamic field's value; its compound assignment takes
    // the same checked arm, and the result goes back as the island value.
    const islandField = L.sharedDynamic && target.fieldType.kind === "jsval";
    const got = L.fieldGetExpr(target, locOf(access), access);
    // A field that is a key of the layout (index-targets.ts) reads as `T |
    // undefined` under noUncheckedIndexedAccess, and the arithmetic below takes
    // the bare value. Only for the layout: in a JavaScript file a refusal is a
    // stop at run time, and what a plain Record gets here is not this form's.
    if (target.container === "recordOvf" && got.type.kind === "union" && target.fieldType.kind !== "union" && isIndexTargetRecord(L, L.shapes.get(target.shapeId)!)) {
      L.unsupported("SC1090", access, "compound assignment to a key of an index-signature record under noUncheckedIndexedAccess (read and write separately)");
    }
    const checked = checkedRead(L, got, L.mapTypeOf(L.typeOf(access)) ?? got.type, loc);
    const value0 = compoundValue(L, access, op, rhsNode, checked?.type ?? target.fieldType, checked ?? got, islandField, loc);
    const value = checked === null ? value0 : L.coerceInto(access, value0, target.fieldType);
    // Second, independent evaluation of the (side-effect-free) receiver.
    const target2 = targetOf()!;
    return L.fieldSetStmt(target2, islandField ? L.jsvalIn(value, access) : value, loc, access);
  }

/** The `++`/`--` over `access` when it is Node's update of an 'any'-valued
 * member in a TypeScript source (GH #625): ToNumeric of the member — a
 * string converts, a bigint steps by 1n — the steps an 'any' variable takes
 * (unary.ts anyIncDecSteps). Null for a compound assignment (`rhsNode`) and
 * in JavaScript sources, whose checked-dynamic members keep S009's
 * number-validating stance. */
function anyMemberUpdate(
  access: ts.PropertyAccessExpression | ts.ElementAccessExpression,
  rhsNode: ts.Expression | null,
): ts.PrefixUnaryExpression | ts.PostfixUnaryExpression | null {
  const update = access.parent;
  if (rhsNode !== null || isJsSourceFile(access.getSourceFile())) return null;
  return ts.isPrefixUnaryExpression(update) || ts.isPostfixUnaryExpression(update) ? update : null;
}

/** The value `obj.f op= e` (`obj.f++` with `rhsNode` null ≡ 1) writes,
 * from `read0`, the member's current value of type `fieldType`
 * (`islandField`: an island-typed field, whose value goes back as the
 * island value). lowerFieldCompound's, and the record-union write's
 * (union-field-write.ts). */
function compoundValue(
  L: Lowerer,
  access: ts.PropertyAccessExpression | ts.ElementAccessExpression,
  op: CompoundOp,
  rhsNode: ts.Expression | null,
  fieldType: IrType,
  read0: IrExpr,
  islandField: boolean,
  loc: SrcLoc,
): IrExpr {
  const read = islandField ? asDynOperand(read0) : read0;
  const update = fieldType.kind === "dyn" || fieldType.kind === "jsval" ? anyMemberUpdate(access, rhsNode) : null;
  if (update !== null) {
    const step = anyIncDecSteps(L, update, read, op === "+");
    const into = islandField ? DYN : fieldType;
    return { kind: "seqExpr", stmts: step.stmts, result: L.coerceInto(update, step.next, into), type: into, loc };
  }
  const rhs0: IrExpr = rhsNode
    ? L.lowerExpr(rhsNode)
    : fieldType.kind === "bigint"
      ? bigLitOf(1n, loc)
      : { kind: "numLit", value: 1, type: F64, loc };
  const rhs = islandField ? asDynOperand(rhs0) : rhs0;
  const fieldKind = islandField ? "dyn" : fieldType.kind;
  let value: IrExpr;
  if (op === "+" && fieldType.kind === "string") {
    value = undefPlusGuard(L, read, rhs, loc, (l, r) => ({ kind: "strConcat", left: l, right: ensureConcatString(L, r, rhsNode ?? access), type: STRING, loc }));
  } else if (fieldType.kind === "f64" && rhs.type.kind === "f64") {
    value = { kind: "bin", op, left: read, right: rhs, type: F64, loc };
  } else if (fieldType.kind === "bigint" && rhs.type.kind === "bigint" && bigArith(op, read, rhs, loc) !== null) {
    value = rhsNode === null ? bigStep(L, op === "-" ? "-" : "+", read, loc) : bigArith(op, read, rhs, loc)!;
  } else if (
    fieldKind === "dyn" &&
    isJsSourceFile(access.getSourceFile()) &&
    (op === "+" || op === "-" || op === "*" || op === "/" || op === "%" || op === "**")
  ) {
    // CHECKED-DYNAMIC fields (implicit-any ctor assignments —
    // countdown.js's `this[kLimit]` shape with a plain name) follow the
    // JS dyn-operand binary stance: arithmetic CHECKS the dyn side to
    // number (dynCheck — the catchable TypeError, never a silent
    // ToNumber; SEMANTICS.md) and computes natively; the result boxes
    // back into the field's dyn slot. `+=` with a string RHS is the
    // string-context read: check to string, concat, box back.
    const checkNum = (e: IrExpr): IrExpr =>
      e.type.kind === "dyn" ? { kind: "dynCheck", value: e, type: F64, loc: e.loc } : e;
    if (op === "+" && rhs.type.kind === "string") {
      const concat: IrExpr = {
        kind: "strConcat",
        // String-context read: JS's String(unknown) over the field —
        // the JS-exact dyn walker, never a checked cast — with `+`'s
        // DEFAULT hint (GH #134).
        left: { kind: "toString", operand: read, hint: "default", type: STRING, loc },
        right: rhs,
        type: STRING,
        loc,
      };
      value = { kind: "dynFrom", value: concat, type: DYN, loc };
    } else if (rhs.type.kind === "f64" || rhs.type.kind === "dyn") {
      const bin: IrExpr = { kind: "bin", op, left: checkNum(read), right: checkNum(rhs), type: F64, loc };
      value = { kind: "dynFrom", value: bin, type: DYN, loc };
    } else {
      L.unsupported("SC1043", access);
    }
  } else {
    L.unsupported("SC1043", access);
  }
  return value;
}
