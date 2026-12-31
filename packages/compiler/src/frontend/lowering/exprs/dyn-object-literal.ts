/* Object literals that build a dynamic value (lowerDynObjectLiteral). */
import { provenComputedKey } from "./computed-member.js";
import * as ts from "../../ts7/adapter.js";
import { symbolKeyOf } from "../objmodel/keys.js";
import type { Lowerer } from "../lowerer.js";
import { DYN, IrExpr, IrLocal, IrStmt, IrType, JSVAL, STRING, VOID, funcOf } from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { stdlibGlobalNameOf } from "../surfaces/provenance.js";
import { PoisonError } from "../lower-errors.js";
import { fnProtoOfValueNode } from "../fn-box-facts.js";
import { esDefinedFuncNameOf, jsFuncNameOf, namedByKey } from "../fn-names.js";
import { onlyStubTouches } from "../stub-builtins.js";
import { isTypedErrorNode, typedErrorAsDyn } from "../typed-error-dyn.js";
import { noteSpreadRead } from "../record-order/live.js";
import { literalComputedKey } from "./object-literal-keys.js";
import { ownKeysOnly } from "../calls/object-static-helpers.js";
import { probeLower } from "./probes.js";
import { asDynOperand } from "./unary.js";
import { undefinedAsText } from "./undef-values.js";

/** The runtime-keyed JS object literal (a computed key that doesn't fold):
   * builds a dyn object member-by-member. Keys evaluate before their values,
   * properties in source order — JS's object-literal evaluation exactly.
   * Identifier/string keys are compile-time strings; numeric keys take
   * their canonical number string (`{ 0x10: v }` stores "16" — JS's
   * ToPropertyKey); computed keys evaluate and pass through ToString (the
   * dyn's String() for dyn operands — `{ [field]: v }` where field is a
   * checked-dynamic param). Values convert through the usual dyn boundary
   * (dynFrom's domain, functions box); a value with no dyn representation
   * fences per property. Spreads, accessors, and methods stay fenced —
   * none co-occur with the computed-key idiom in the wild. */
/** A JavaScript object literal the one-world lanes build as the dynamic
 * object: it spreads a dynamic value (`{ ...this._optionValues }`), or a
 * member's value is itself such a literal (commander's saveStateBeforeParse).
 * (A dynamic field read the checker narrows to its `{}` type is a checked
 * copy of the dynamic value; the dynamic value is the source.) */
/** GH #234's nested crossing: a fresh literal lifted as the island literal
 * (viewOf's `objLit`, key/value argument pairs) names each function member
 * box by the member's ES name (jsFuncNameOf), recursing into nested
 * literals. A box that already carries a name keeps it. */
function nameNestedLiteralFns(lifted: IrExpr, lit: ts.ObjectLiteralExpression): void {
  if (lifted.kind !== "jsOp" || lifted.op !== "objLit") return;
  const byKey = new Map<string, ts.ObjectLiteralElementLike>();
  for (const p of lit.properties) {
    if (ts.isSpreadAssignment(p)) continue;
    const name = p.name;
    if (ts.isIdentifier(name) || ts.isStringLiteral(name)) byKey.set(name.text, p);
  }
  const args = lifted.args;
  for (let i = 0; i + 1 < args.length; i += 2) {
    const keyArg = args[i]!;
    const keyLit = keyArg.kind === "jsMarshal" ? keyArg.value : keyArg;
    if (keyLit.kind !== "strLit") continue;
    const prop = byKey.get(keyLit.value);
    if (prop === undefined) continue;
    const val = args[i + 1] as IrExpr & { fnName?: string };
    if (ts.isPropertyAssignment(prop)) {
      let init: ts.Expression = prop.initializer;
      while (ts.isParenthesizedExpression(init)) init = init.expression;
      if (ts.isObjectLiteralExpression(init)) {
        nameNestedLiteralFns(val, init);
        continue;
      }
    }
    if ((val.kind === "jsMarshal" || val.kind === "dynFrom") && val.value.type.kind === "func" && val.fnName === undefined &&
        (ts.isMethodDeclaration(prop) || ts.isPropertyAssignment(prop))) {
      const fnName = jsFuncNameOf(prop);
      if (fnName !== null) val.fnName = fnName;
    }
  }
}

export function jsLiteralBuildsDynamic(L: Lowerer, lit: ts.ObjectLiteralExpression): boolean {
  return lit.properties.some((p) => {
    if (ts.isPropertyAssignment(p)) {
      let init: ts.Expression = p.initializer;
      while (ts.isParenthesizedExpression(init)) init = init.expression;
      return ts.isObjectLiteralExpression(init) && jsLiteralBuildsDynamic(L, init);
    }
    if (!ts.isSpreadAssignment(p)) return false;
    // A typed error spreads its own enumerable keys, which its type does
    // not describe: the dynamic object (GH #193, typed-error-dyn.ts).
    if (isTypedErrorNode(L, p.expression)) return true;
    // A source whose type declares fields keeps the field-by-field record
    // copy (corpus 2300's `{ ...conf, proto }` over a file-scope literal);
    // one whose type declares none (`{}`, `object`, `any`: commander's
    // option-value dictionary) can only be built as the dynamic object.
    try {
      if (L.checker.getPropertiesOfType(L.checker.getTypeAtLocation(p.expression)).length > 0) return false;
    } catch {
      return false;
    }
    const pr = probeLower(L, p.expression);
    const k = pr?.kind === "dynCheck" ? pr.value.type.kind : pr?.type.kind;
    return k === "dyn" || k === "jsval";
  });
}

  export function lowerDynObjectLiteral(L: Lowerer, expr: ts.ObjectLiteralExpression): IrExpr {
    const loc = locOf(expr);
    // GH #238 review, GH #244: the dynamic (JavaScript, object-model) path
    // of a literal too — `{ __proto__: v }` sets the prototype in Node.
    for (const p of expr.properties) {
      if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && p.name.text === "__proto__") {
        L.unsupported("SC1090", p, "a `__proto__: value` entry in an object literal (it sets the object's prototype, GH #244)");
      }
    }
    const fields: { key: IrExpr; value: IrExpr }[] = [];
    // A SPREAD of a dynamic value (commander's configureOutput: `{
    // ...this._outputConfiguration, ...configuration }`): the properties
    // before the first spread build the object; each later spread copies
    // its source's own enumerable members onto it in order (dyn.assign —
    // Object.assign's copy, which on a fresh object is the spread's
    // CopyDataProperties, null/undefined sources skipped), and each later
    // property sets its key — JS's left-to-right evaluation exactly.
    let tail: IrStmt[] | null = null;
    let objLocal: IrLocal | null = null;
    const objRef = (): IrExpr => ({ kind: "varRef", localId: objLocal!.id, type: DYN, loc });
    for (const prop of expr.properties) {
      if (ts.isSpreadAssignment(prop) && L.sharedDynamic) {
        const raw = typedErrorAsDyn(L, prop.expression) ?? L.lowerExpr(prop.expression);
        // A checked copy of a dynamic value (a dynamic field read narrowed to
        // the checker's type): spread the dynamic value itself.
        const unwrapped = raw.kind === "dynCheck" && raw.value.type.kind === "dyn" ? raw.value : raw;
        noteSpreadRead(L, unwrapped.type);
        const src = ownKeysOnly(L, L.coerceToExpected(asDynOperand(unwrapped), DYN));
        if (src.type.kind !== "dyn") {
          L.unsupported("SC1090", prop, `spreading '${L.fmt(src.type)}' values into a runtime-keyed object literal`);
        }
        if (tail === null) {
          objLocal = L.declareHiddenLocal("%spreadObj", DYN);
          tail = [{ kind: "varDecl", localId: objLocal.id, init: { kind: "dynObjLit", fields: fields.splice(0), type: DYN, loc }, loc }];
        }
        tail.push({ kind: "exprStmt", expr: { kind: "libCall", fn: "dyn.assign", args: [objRef(), src], type: DYN, loc: locOf(prop) }, loc: locOf(prop) });
        continue;
      }
      if (!ts.isPropertyAssignment(prop) && !ts.isShorthandPropertyAssignment(prop)) {
        L.unsupported(
          "SC1090",
          prop,
          "accessors, methods and non-dynamic spreads in a runtime-keyed (computed-key) object literal",
        );
      }
      const name = prop.name;
      let key: IrExpr;
      let runTimeKey = false;
      if (ts.isComputedPropertyName(name)) {
        const folded = provenComputedKey(L, name) ? literalComputedKey(L, name) : null;
        const symKey = folded === null ? symbolKeyOf(L, name.expression) : null;
        if (folded !== null) {
          key = { kind: "strLit", value: folded, type: STRING, loc: locOf(name) };
        } else if (symKey !== null) {
          // a symbol key: its reserved string (stream-chain's
          // `{[manySymbol]: 1, values}`)
          key = symKey;
        } else {
          let k = L.lowerExpr(name.expression);
          if (L.sharedDynamic) k = asDynOperand(k);
          if (k.type.kind === "f64" || k.type.kind === "bool" || k.type.kind === "dyn") {
            k = { kind: "toString", operand: k, type: STRING, loc: locOf(name) };
          }
          if (k.type.kind !== "string") {
            L.unsupported(
              "SC1090",
              name,
              `'${L.fmt(k.type)}'-typed computed property keys (string, number, boolean, and unknown keys stringify)`,
            );
          }
          // GH #104 (SEMANTICS.md S119): a key slot holding undefined is
          // the key "undefined".
          key = undefinedAsText(k, locOf(name));
          runTimeKey = true;
        }
      } else if (ts.isIdentifier(name) || ts.isStringLiteral(name)) {
        key = { kind: "strLit", value: name.text, type: STRING, loc: locOf(name) };
      } else if (ts.isNumericLiteral(name)) {
        key = { kind: "strLit", value: String(Number(name.text)), type: STRING, loc: locOf(name) };
      } else {
        L.unsupported("SC1090", prop, "non-identifier property names");
      }
      const valueExpr = ts.isShorthandPropertyAssignment(prop) ? (prop.name as ts.Identifier) : prop.initializer;
      // Lambda values that fail to lower become trap closures (the
      // per-call fence granularity — fenceClosureProbe) so the object
      // still builds; everything else keeps the per-property fence below.
      let raw: IrExpr;
      const propDiagsBefore = L.diags.length;
      try {
        raw =
          fenceClosureProbe(L, valueExpr, undefined, () => L.lowerExpr(valueExpr)) ??
          L.lowerExpr(valueExpr);
      } catch (err) {
        // A PURE member read a JS file cannot lower (a namespace object
        // in an export aggregate): the slot takes a boxed fence closure —
        // the diagnostics defer to the runtime-fence ledger, the object
        // builds, and only USING the member stops the run.
        // A builtin global's refused value (GH #74: `{ m: Math }` has no
        // object to hold) keeps the statement's fence: a fence CLOSURE in
        // the slot would answer typeof "function" and print as one where
        // Node has the object.
        const pureMember = ts.isIdentifier(valueExpr) && stdlibGlobalNameOf(L, valueExpr) === null && L.builtinImportOf(valueExpr) === null;
        // R2 (SEMANTICS.md S129): a stub builtin binding in the slot is a
        // TOUCH — the statement's own fence, never a closure that would
        // answer typeof "function" where Node has the module object.
        if (
          !(err instanceof PoisonError) ||
          !pureMember ||
          onlyStubTouches(L, L.diags.slice(propDiagsBefore)) ||
          L.diagSink !== null ||
          L.diags.length <= propDiagsBefore ||
          L.diags.slice(propDiagsBefore).some((d) => d.code === "SC9001")
        ) {
          throw err;
        }
        const captured = L.diags.splice(propDiagsBefore);
        L.runtimeFences.record("rejected", ...captured);
        const first = captured[0]!;
        const pos = ts.getLineAndCharacterOfPosition(
          L.program.getSourceFile(first.loc.file) ?? expr.getSourceFile(),
          first.loc.start,
        );
        const fnName = `%fn${L.lambdaCounter++}_dynfence`;
        L.liftedFns.push({
          name: fnName,
          params: [],
          returnType: VOID,
          locals: [],
          captures: [],
          body: [
            {
              kind: "runtimeFence",
              code: first.code,
              message: `${first.message} [${first.code} at ${first.loc.file}:${pos.line + 1}]`,
              loc: locOf(prop),
            },
          ],
          loc: locOf(prop),
        });
        raw = { kind: "closure", fnName, captures: [], type: funcOf([], VOID), loc: locOf(prop) };
      }
      let v = L.coerceToExpected(raw, DYN);
      // Unit U4: a function value's box knows whether it owns `prototype`
      // (an arrow or a method does not: `new` and `extends` reject it)
      if (raw.type.kind === "func" && v.kind === "dynFrom") {
        const k = fnProtoOfValueNode(L, valueExpr);
        if (k !== null) (v as { fnProto?: number }).fnProto = k;
        // GH #246: and its ES name where a definition fixes it: a function
        // or arrow defined here by its key (a named function expression by
        // its own name, async ones too), a reference by its definition
        // where that is certain (esDefinedFuncNameOf). A binding's mere
        // spelling (a const holding a call's result, a conditional or an
        // alias) names nothing here. (A computed key's
        // function is named, where its key is proven, by its definition at
        // the end of lowering: stampCloneFunctionSources; by a run-time
        // key, below: namedByKey.)
        const dv = v as { fnName?: string };
        if (dv.fnName === undefined) {
          const nm = esDefinedFuncNameOf(L, valueExpr);
          if (nm !== null) dv.fnName = nm;
        }
      }
      // GH #234: a record or class instance the checked-dynamic tree cannot
      // hold directly (a literal holding a method: `{ v: { toString() {…} } }`)
      // crosses through its JavaScript view in the one world, the way the
      // same value crosses as a call argument. The fence-closure stand-in
      // below would answer typeof "function" where Node has the object.
      if (L.sharedDynamic && (v.type.kind === "record" || v.type.kind === "object")) {
        const viewDiagsBefore = L.diags.length;
        try {
          const j = L.coerceToExpected(raw, JSVAL);
          // A fresh nested literal crosses as the literal Node builds
          // (viewOf); its function members take their ES names from the
          // source (`{ f: () => 1, g() {}, h: function hh() {} }` names f,
          // g and hh — SEMANTICS.md S020's GH #140 rule, nested now).
          let lit: ts.Expression = valueExpr;
          while (ts.isParenthesizedExpression(lit)) lit = lit.expression;
          if (ts.isObjectLiteralExpression(lit)) nameNestedLiteralFns(j, lit);
          if (j.type.kind === "jsval") v = { kind: "dynFromJsval", value: j, type: DYN, loc: locOf(prop) };
        } catch (err) {
          if (!(err instanceof PoisonError) || L.diagSink !== null) throw err;
          L.diags.splice(viewDiagsBefore);
        }
      }
      if (v.type.kind !== "dyn") {
        const convDiagsBefore = L.diags.length;
        try {
          L.unsupported(
            "SC1101",
            valueExpr,
            `holding '${L.fmt(v.type)}' values in a runtime-keyed (computed-key) object literal`,
          );
        } catch (err) {
          // A member value the checked-dynamic tree cannot hold — a func whose signature
          // cannot box, an island ('any') handle, a record carrying func
          // fields (the export aggregate's typed utilities and npm-handle
          // members): the same call-time fence deferral as an unlowerable
          // member — the slot takes a boxed fence closure; only USING it
          // stops the run. Probe mode and ICEs keep the poison.
          if (
            !(err instanceof PoisonError) ||
            L.diagSink !== null ||
            L.diags.length <= convDiagsBefore ||
            L.diags.slice(convDiagsBefore).some((d) => d.code === "SC9001")
          ) {
            throw err;
          }
          const captured = L.diags.splice(convDiagsBefore);
          L.runtimeFences.discardNode(valueExpr);
          L.runtimeFences.record("rejected", ...captured);
          const first = captured[0]!;
          const pos = ts.getLineAndCharacterOfPosition(
            L.program.getSourceFile(first.loc.file) ?? expr.getSourceFile(),
            first.loc.start,
          );
          const message = `${first.message} [${first.code} at ${first.loc.file}:${pos.line + 1}]`;
          // A value that is no function (a RegExp, a Map, a record or class
          // instance with no view, GH #234): a stand-in function box would
          // answer typeof/instanceof wrongly, so the literal stops by name
          // where it is built.
          const fnLike = v.type.kind === "func" || v.type.kind === "union" || v.type.kind === "jsval";
          if (!fnLike) {
            const stopName = `%fn${L.lambdaCounter++}_dynstop`;
            L.liftedFns.push({
              name: stopName,
              params: [],
              returnType: DYN,
              locals: [],
              captures: [],
              body: [{ kind: "runtimeFence", code: first.code, message, loc: locOf(prop) }],
              loc: locOf(prop),
            });
            v = { kind: "call", callee: stopName, args: [], type: DYN, loc: locOf(prop) };
          } else {
          const fnName = `%fn${L.lambdaCounter++}_dynfence`;
          L.liftedFns.push({
            name: fnName,
            params: [],
            returnType: VOID,
            locals: [],
            captures: [],
            body: [
              {
                kind: "runtimeFence",
                code: first.code,
                message,
                loc: locOf(prop),
              },
            ],
            loc: locOf(prop),
          });
          const fence: IrExpr = { kind: "closure", fnName, captures: [], type: funcOf([], VOID), loc: locOf(prop) };
          v = L.coerceToExpected(fence, DYN);
          }
        }
      }
      if (runTimeKey) ({ key, value: v } = namedByKey(L, prop, key, v));
      if (tail !== null) {
        tail.push({ kind: "exprStmt", expr: { kind: "libCall", fn: "dyn.keySet", args: [objRef(), key, v], type: VOID, loc: locOf(prop) }, loc: locOf(prop) });
        continue;
      }
      fields.push({ key, value: v });
    }
    if (tail !== null) return { kind: "seqExpr", stmts: tail, result: objRef(), type: DYN, loc };
    return { kind: "dynObjLit", fields, type: DYN, loc };
  }

/** The JS trap-closure fallback for FUNCTION-VALUED object properties: a
 * lambda whose body fails to lower inside a JS object literal becomes a
 * closure of the field's exact func type whose body is the runtime fence —
 * the object still BUILDS (commander's `_outputConfiguration` table: the
 * driven writeOut/writeErr entries work; an unloweraable color probe traps
 * only if something CALLS it). The failed lambda's diagnostics move to the
 * runtime-fence inventory, exactly like a fenced JS statement. Null when
 * the fallback does not apply (not a JS file, not a lambda, no func slot)
 * — the caller lowers normally. ICEs (SC9001) never convert. */
export function fenceClosureProbe(
  L: Lowerer,
  node: ts.Node,
  slotType: IrType | undefined,
  attempt: () => IrExpr,
): IrExpr | null {
  if (!isJsSourceFile(node.getSourceFile())) return null;
  let inner: ts.Node = node;
  while (ts.isParenthesizedExpression(inner)) inner = inner.expression;
  if (!ts.isArrowFunction(inner) && !ts.isFunctionExpression(inner) && !ts.isMethodDeclaration(inner)) {
    return null;
  }
  // The trap's ABI: the field's func slot when one exists; otherwise (the
  // dyn-object literal path — the value boxes into dyn) the all-dyn
  // signature of the lambda's own arity, which canBoxFuncIntoDyn always
  // admits.
  const fieldType: IrType & { kind: "func" } =
    slotType !== undefined && slotType.kind === "func"
      ? slotType
      : { kind: "func", params: inner.parameters.map(() => DYN), ret: DYN };
  if (slotType !== undefined && slotType.kind !== "func") return null;
  const diagsBefore = L.diags.length;
  try {
    return attempt();
  } catch (e) {
    if (!(e instanceof PoisonError)) throw e;
    const captured = L.diags.splice(diagsBefore);
    if (captured.some((d) => d.code === "SC9001")) {
      L.diags.push(...captured);
      throw e;
    }
    if (captured.length > 0) L.runtimeFences.record("rejected", ...captured);
    else if (L.diagSink === null) L.runtimeFences.recordUnexplained("rejected", inner, "a function body with no static lowering");
    const first = captured[0];
    const loc = locOf(node);
    const params = fieldType.params.map((t, i) => ({ localId: `p.${i}`, name: `p${i}`, type: t }));
    const name = `%fence.fn.${L.liftedFns.length}`;
    L.liftedFns.push({
      name,
      params,
      returnType: fieldType.ret,
      locals: params.map((p) => ({ id: p.localId, name: p.name, type: p.type, mutable: true })),
      body: [
        {
          kind: "runtimeFence",
          code: first?.code ?? "SC1090",
          message: first?.message ?? "this function's body has no static lowering",
          loc,
        },
      ],
      loc,
    });
    return { kind: "closure", fnName: name, captures: [], type: fieldType, loc };
  }
}
