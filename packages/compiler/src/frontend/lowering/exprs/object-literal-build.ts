/* Accessor and data members of an object literal's field-by-field desugar, and
 * the state they share (exprs/object-literal.ts's lowerObjectLiteralCore
 * dispatches here). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { IrExpr, IrType, typeEquals, IrRecordShape } from "../../../ir/nodes.js";
import { isJsSourceFile } from "../../program.js";
import { PoisonError } from "../lower-errors.js";
import { isGenericCallableMemberType } from "../../types/record-type.js";
import { computedMember } from "./computed-member.js";
import { fenceClosureProbe } from "./dyn-object-literal.js";
import { lowerEmptyListMap } from "../containers/empty-list-map.js";
import { genericMember, stripParens, type FnMember } from "../calls/generic-any-value.js";
import { closedSlotValue } from "../calls/closed-slot.js";
import { forwardedGetter } from "../calls/forwarded-member.js";
import { genericValuesOn } from "../calls/generic-lowering.js";
import { isUnseenLoss } from "./confined-literal.js";
import { writesGenericMember } from "./object-literal-generic.js";
import { isUndefLit } from "../island-views/view-of.js";
import { asDynOperand } from "./unary.js";
import { settledDropNames, propNameText } from "./object-literal-keys.js";
import { isLengthConstant } from "../tuple-length.js";
import { inSlot } from "./slot-map.js";
import { carriesTests } from "./carried-tests.js";

/** The field-by-field desugar's shared state: lowerObjectLiteralCore builds it
 * once, before its property loop, and each member lowerer reads it. `type` and
 * `shape` are the literal's build target for the whole loop (the core narrows
 * them only after it); `fields`, `conditionalNames` and `droppedNames` are
 * the accumulators the members fill in source order. */
export interface ObjectLiteralBuild {
  readonly expr: ts.ObjectLiteralExpression;
  readonly tsType: ts.Type;
  readonly type: IrType & { kind: "record" };
  readonly shape: IrRecordShape;
  readonly fieldTypes: Map<string, IrType>;
  readonly fields: { name: string; value: IrExpr; overflow?: true; drop?: true }[];
  readonly conditionalNames: Set<string>;
  readonly droppedNames: Set<string>;
  readonly shapeMismatch: (node: ts.Node) => never;
  /** With TSINTER_CARRY_SCAN=1: the spreads of records, each with its read. */
  readonly carried: Map<ts.Node, IrExpr>;
}

// A get/set accessor member of the field-by-field desugar: its closure fills
// the shape's reserved %get:/%set: slot.
export function lowerAccessorMember(
  L: Lowerer,
  cx: ObjectLiteralBuild,
  prop: ts.GetAccessorDeclaration | ts.SetAccessorDeclaration,
): void {
  const { expr, type, fieldTypes, fields, shapeMismatch } = cx;
  // JS accessor entries carry no storage (narrowed away in lowerObjectLiteralCore); TS
  // accessors fill the shape's reserved closure slots — the getter
  // body lowers as an ordinary zero-arg closure invoked per property
  // READ, the setter as a one-arg closure invoked per WRITE
  // (fieldGetExpr/fieldSetStmt dispatch on the slots). Creating the
  // closures is side-effect-free, so their position among the data
  // fields' source-order evaluation is unobservable — exactly JS,
  // where accessor definitions evaluate nothing.
  // (an npm package's JS literal whose shape carries the slot — types.ts
  // maps those accessors, @clack/prompts' spinner result — fills it too)
  if (isJsSourceFile(expr.getSourceFile())) {
    const jsName = ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) ? prop.name.text : null;
    if (jsName === null || !fieldTypes.has(`${ts.isGetAccessorDeclaration(prop) ? "%get" : "%set"}:${jsName}`)) return;
  }
  const name = propNameText(L, prop.name); // key-form-checked in fenceObjectLiteralMembers
  const slotName = `${ts.isGetAccessorDeclaration(prop) ? "%get" : "%set"}:${name}`;
  const slotT = fieldTypes.get(slotName);
  if (!slotT || slotT.kind !== "func") {
    // The contextual shape stores a DATA value under this name
    // (`const p: { x: number } = { get x() {...} }` — tsc lets a
    // live accessor satisfy a data member): the slot would freeze
    // one getter answer where Node keeps the accessor live.
    if (fieldTypes.has(name)) {
      // For a METHOD it can be lifted (refusal-lifts.ts). Where it is, the
      // member is dual, its literal has the slots, and nothing comes here.
      if (L.typeCtx.dualMembers?.getterMethods.has(name) === true) L.refusalLifts.takes("getter for a method", prop);
      L.unsupported(
        "SC1090",
        prop,
        `a get/set accessor satisfying the data property '${name}' of '${L.fmt(type)}' (the record slot stores a plain value — Node would keep the accessor live through this type)`,
      );
    }
    throw shapeMismatch(prop);
  }
  const closure = forwardedGetter(L, prop, slotT) ?? L.coerceInto(prop, L.lowerLambda(prop), slotT);
  if (!typeEquals(closure.type, slotT)) L.badType(prop, L.typeOf(prop));
  for (const f of computedMember(L, cx, prop, name, closure)) fields.push({ name: slotName, value: f.value });
}

// A data member of the field-by-field desugar (`k: v`, shorthand `k`, or a
// method): its value lowers into the target field, an overflow entry, or one
// of the drop paths that store nothing.
export function lowerPlainMember(
  L: Lowerer,
  cx: ObjectLiteralBuild,
  prop: ts.PropertyAssignment | ts.ShorthandPropertyAssignment | ts.MethodDeclaration,
): void {
  const { expr, tsType, shape, fieldTypes, fields, conditionalNames, droppedNames, shapeMismatch } = cx;
  const name = propNameText(L, prop.name!); // key-form-checked in fenceObjectLiteralMembers
  const fieldType = fieldTypes.get(name);
  // An undeclared name against an index-signature shape is an OVERFLOW
  // entry (tsc typechecked it against the signature's value type);
  // against a plain shape it is the width mismatch it always was —
  // EXCEPT the PromiseSettledResult honest subset's dropped fields
  // (value/reason — SEMANTICS.md 46): those evaluate for effect in
  // their source-order slot and store nothing.
  // A GENERIC-callable member (a generic method `m<T>(x: T) {...}` or a
  // generic arrow/function-expression property): excluded from the
  // record shape (isGenericCallableMemberType — no single closure slot
  // can hold it), so the literal stores nothing for it. Pure
  // function-creating forms skip outright (creating a closure has no
  // side effects; calls resolve statically against this declaration);
  // a computed initializer would need its evaluation kept — fenced.
  // A literal built for a dynamic slot, and a type whose field is `unknown`,
  // have a dynamic field for it (object-literal-generic.ts), as an index
  // signature of `unknown` has: the function is that field's value.
  const dynamicField = fieldType ?? shape.indexValue;
  const generic = dynamicField?.kind === "dyn" || dynamicField?.kind === "jsval" ? genericMember(L, prop) : null;
  const genericFn = generic !== null && genericValuesOn(L, prop) ? generic : null;
  if (!fieldType && genericFn === null && !ts.isSpreadAssignment(prop)) {
    const memberSym = prop.name && L.checker.getSymbolAtLocation(prop.name);
    const memberT = memberSym ? L.checker.getTypeOfSymbol(memberSym) : undefined;
    if (memberT && isGenericCallableMemberType(memberT, L.checker)) {
      const pureInit = (() => {
        if (ts.isMethodDeclaration(prop)) return true;
        if (ts.isShorthandPropertyAssignment(prop)) return true; // a pure read
        if (!ts.isPropertyAssignment(prop)) return false;
        let init: ts.Expression = prop.initializer;
        while (ts.isParenthesizedExpression(init)) init = init.expression;
        return ts.isArrowFunction(init) || ts.isFunctionExpression(init) || ts.isIdentifier(init);
      })();
      if (!pureInit) {
        L.unsupported(
          "SC1090",
          prop,
          `generic-function-valued properties with computed initializers ('${name}' has no record slot — its evaluation would be dropped; bind the function to a top-level declaration instead)`,
        );
      }
      L.keysLeftOut.add(shape.id);
      if (!isUnseenLoss(L, expr)) L.generics.leaveOut(prop);
      return;
    }
  }
  if (!fieldType && !shape.indexValue) {
    if (settledDropNames(L, tsType)?.has(name)) {
      L.keysLeftOut.add(shape.id);
      // Identifier and shorthand initializers are effect-free reads —
      // skipped outright. The caught `reason` MUST skip: lowering the
      // read would hit the catch-binding narrowness fence, and the
      // snapshot it names needs no evaluation.
      if (ts.isPropertyAssignment(prop) && !ts.isIdentifier(prop.initializer)) {
        const v = L.lowerExpr(prop.initializer);
        // Effect-free lowerings (literals, plain reads) drop at
        // compile time; anything else — the awaited mapper — runs
        // (and may throw into the enclosing catch) with its result
        // released by the statement frame.
        if (
          v.kind !== "unitLit" && v.kind !== "numLit" && v.kind !== "strLit" &&
          v.kind !== "boolLit" && v.kind !== "varRef" && v.kind !== "closure" && !isLengthConstant(v) || carriesTests(v)
        ) {
          fields.push({ name, value: v, drop: true });
        }
      }
      return;
    }
    throw shapeMismatch(prop);
  }

  let value: IrExpr;
  let valueNode: ts.Node = prop;
  const propDiagsBefore = L.diags.length;
  try {
  const sole = fieldType === undefined ? null : closedSlotValue(L, prop, fieldType);
  if (sole !== null) {
    value = sole;
  } else if (genericFn !== null) {
    if (ts.isPropertyAssignment(genericFn)) valueNode = genericFn.initializer;
    value = lowerGenericMember(L, genericFn);
  } else if (ts.isPropertyAssignment(prop)) {
    valueNode = prop.initializer;
    // ARRAY-LITERAL initializers route through the expected-type
    // lowering: a union field with one array-family arm builds the
    // literal AS that arm (lowerExprExpecting's IR-directed rule —
    // the option-table `default: [{ value: [] }]` shape), where the
    // bare lowering would take the JS dyn fallback and fence.
    let init: ts.Expression = prop.initializer;
    while (ts.isParenthesizedExpression(init)) init = init.expression;
    value =
      fenceClosureProbe(L, prop.initializer, fieldType, () => L.lowerExpr(prop.initializer)) ??
      (fieldType !== undefined ? lowerEmptyListMap(L, init, fieldType) : null) ??
      (fieldType !== undefined && ts.isArrayLiteralExpression(init)
        ? L.lowerExprExpecting(prop.initializer, fieldType)
        : inSlot(L, prop.initializer, fieldType, () => L.lowerExpr(prop.initializer)));
  } else if (ts.isShorthandPropertyAssignment(prop)) {
    value = L.lowerShorthandValue(prop);
  } else if (ts.isMethodDeclaration(prop)) {
    value =
      fenceClosureProbe(L, prop, fieldType, () => L.lowerLambda(prop)) ?? L.lowerLambda(prop);
  } else {
    L.unsupported("SC1090", prop, `syntax '${ts.SyntaxKind[(prop as ts.Node).kind]}'`);
  }
  } catch (err) {
    // A member VALUE a JS file cannot lower (a namespace object in an
    // export aggregate — the sharedWithCli `errors` member): the
    // member NARROWS AWAY like a CJS export-table accessor entry —
    // the diagnostics defer to the runtime-fence ledger, the shape
    // drops the field, and each READ of it meets its own per-site
    // fence. Pure member forms only (identifier/shorthand reads);
    // TypeScript, probe mode, and ICEs keep the poison.
    const pureMember =
      ts.isShorthandPropertyAssignment(prop) ||
      (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.initializer));
    if (
      !(err instanceof PoisonError) ||
      !pureMember ||
      !isJsSourceFile(expr.getSourceFile()) ||
      L.diagSink !== null ||
      L.diags.length <= propDiagsBefore ||
      L.diags.slice(propDiagsBefore).some((d) => d.code === "SC9001")
    ) {
      throw err;
    }
    L.runtimeFences.record("rejected", ...L.diags.splice(propDiagsBefore));
    droppedNames.add(name);
    return;
  }
  if (!fieldType) {
    // Overflow entry: the value flows into the index signature's value
    // slot — dyn slots take a dyn conversion (dynFrom), typed slots the
    // ordinary coercion path. Later duplicates override (map semantics
    // are last-write-wins already; a duplicate literal key is a tsc
    // error anyway).
    const slotted = L.intoIndexValueSlot(value, shape.indexValue!, valueNode);
    for (const f of computedMember(L, cx, prop, name, slotted)) fields.push({ ...f, overflow: true });
    return;
  }
  // A nested literal with generic members lifts as the literal around it
  // would lift it (object-literal-generic.ts nestedType).
  if (fieldType.kind === "dyn" && genericFn === null && ts.isPropertyAssignment(prop) && writesGenericMember(L, prop.initializer)) {
    value = asDynOperand(L.jsvalIn(value, valueNode));
  }
  value = L.coerceInto(valueNode, value, fieldType); // union-typed fields wrap arm values
  if (!typeEquals(value.type, fieldType)) L.badType(valueNode, L.typeOf(valueNode));
  if (isUndefLit(value)) L.spelledUndefined.add(value);
  // An explicit property overrides a spread-copied field: JS
  // last-write-wins. The entry moves to the END so explicit property
  // values keep their source-order evaluation among themselves. A
  // conditional-spread entry cannot be overridden (its ternary IS the
  // spread's evaluation; splicing it out would drop that).
  if (conditionalNames.has(name)) {
    L.unsupported(
      "SC1090",
      prop,
      `'${name}' after a conditional spread of the same name (the desugar keeps one entry per name — restructure so each name has one contributor)`,
    );
  }
  const at = fields.findIndex((x) => x.name === name);
  if (at >= 0) fields.splice(at, 1);
  fields.push(...computedMember(L, cx, prop, name, value));
}

/** A generic function member's value, for a field that is a dynamic slot. */
function lowerGenericMember(L: Lowerer, prop: FnMember): IrExpr {
  L.genericAnySlots.add(ts.isPropertyAssignment(prop) ? stripParens(prop.initializer) : ts.isShorthandPropertyAssignment(prop) ? prop.name : prop);
  if (ts.isPropertyAssignment(prop)) return L.lowerExpr(prop.initializer);
  return ts.isShorthandPropertyAssignment(prop) ? L.lowerShorthandValue(prop) : L.lowerLambda(prop);
}
