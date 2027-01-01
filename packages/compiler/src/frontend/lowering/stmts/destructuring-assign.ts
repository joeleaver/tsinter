/* Destructuring assignments: the entries and the object-pattern walk
 * (destructuringAssignInto). */
import { guardPatternKey, patternKeyText, patternRead } from "./pattern-key.js";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { noteRest } from "../carried-copies.js";
import { classInstanceRestValue, noteRecordRest } from "../class-rest.js";
import { isIndexTargetRecord } from "../index-targets.js";
import { copyAddedKeys } from "../rest-keys.js";
import { absentFamilyFields } from "../record-families.js";
import { orderNoteCopy } from "../record-order/copies.js";
import { DYN, F64, IrExpr, IrStmt, IrType, JSVAL, STRING, SrcLoc, isUnitType, shapeFieldCopy } from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { STR_METHODS } from "../surfaces/methods.js";
import { stdlibGlobalNameOf } from "../surfaces/provenance.js";
import { mayHoldSlotUndef } from "../exprs/undef-values.js";
import { undefArmDefault } from "./binding-defaults.js";
import { checkerStringSource, patternKeyNameOf } from "./destructure-common.js";
import { presentArraySource, presentPattern } from "../exprs/present.js";
import { destructurePatternMessage, nullishPatternText, renderDestrSource, undefDestrGuard } from "./destructure-nullish.js";
import { arrayAssignMessage } from "./iterable-pattern-text.js";
import { lowerArrayAssignInto, destructAssignPiece, lowerAssignTargetInto } from "./destructuring-assign-targets.js";

/** `({ a, b: x } = e);`, `[a, b = 0, ...rest] = xs;` — destructuring
   * assignment to EXISTING writable bindings, statement position, from a
   * PRE-LOWERED source: for-of expression heads hand the per-iteration
   * element in directly (no RHS expression exists there, so
   * checked-dynamic sources fence — V8's TypeError spells the source
   * text). Plain assignment statements ride
   * lowerDestructuringAssignParts, which keeps the RHS expression for
   * that spelling. */
  export function lowerDestructuringAssign(L: Lowerer, target: ts.ObjectLiteralExpression | ts.ArrayLiteralExpression,
    init: IrExpr,
    blame: ts.Node,
    loc: SrcLoc,): IrStmt {
    const parts = destructuringAssignInto(L, target, init, null, blame, loc);
    return { kind: "block", body: parts.stmts, loc };
  }

/** Destructuring ASSIGNMENT (existing bindings — the declaration twin is
   * lowerDestructuringDecl): the RHS evaluates ONCE into a hidden temp,
   * each target assigns in source order, and the parts' VALUE is the
   * temp — JS's assignment-expression value is the RHS value, so the same
   * parts serve statement position (block) and expression position
   * (seqExpr). Object patterns cover shorthand/renamed identifier targets
   * over record sources and checked-dynamic sources (keyed reads behind
   * V8's exact RequireObjectCoercible TypeError); array patterns cover
   * identifier targets with optional defaults over arrays, tuples, and
   * checked-dynamic sources (dynIterN's GetIterator semantics), elisions,
   * a sole leading rest whose operand is itself an array pattern
   * (`[...[a, b = 0]] = t` consumes the same elements as the inner
   * pattern alone), and the EMPTY patterns (`({} = e)` requires object-
   * coercibility, `[] = e` requires iterability — both pure for sources
   * whose static type already proves it). Object patterns over record
   * sources take defaults (`{ x = 1 }` — the undefined-arm test against
   * the TARGET's own type) and rest (`{ ...bar }` — the unconsumed fields
   * pack into a fresh record, JS's CopyDataProperties stance); array
   * patterns take defaults everywhere (arrays carry the bounds test JS's
   * past-the-end undefined demands) and rest packing the tail fresh
   * (array slices, tuple tails). Nesting, computed keys, and member
   * targets keep fences. */
  export function lowerDestructuringAssignParts(L: Lowerer, target: ts.ObjectLiteralExpression | ts.ArrayLiteralExpression,
    rhs: ts.Expression,
    loc: SrcLoc,): { stmts: IrStmt[]; value: IrExpr } {
    return destructuringAssignInto(L, target, L.lowerExpr(rhs), rhs, rhs, loc);
  }

/** The shared assignment-destructuring core: `init` is the once-lowered
   * source, `rhs` its source EXPRESSION when one exists (null for
   * pre-lowered sources — for-of expression heads — where V8's
   * source-spelling TypeError machinery cannot apply), `blame` the node
   * fences point at. */
  export function destructuringAssignInto(L: Lowerer, target: ts.ObjectLiteralExpression | ts.ArrayLiteralExpression,
    init: IrExpr,
    rhs: ts.Expression | null,
    blame: ts.Node,
    loc: SrcLoc,): { stmts: IrStmt[]; value: IrExpr } {
    // IR-string sources in JS files split two ways the carrier type
    // cannot: a STDLIB GLOBAL (`({ subtle } = globalThis.crypto)`) — the
    // declaration path binds member identity tokens into FRESH bindings,
    // but assignment targets carry their own checker-typed slots no token
    // can honestly inhabit — and a LEAKED token (a local that adopted a
    // global's carrier type), where the string lowerings below would read
    // the carrier itself. Both keep fences naming the truth; empty
    // patterns stay pure (RequireObjectCoercible/GetIterator hold for
    // globals and strings alike).
    {
      const patternEmpty = ts.isObjectLiteralExpression(target)
        ? target.properties.length === 0
        : target.elements.length === 0;
      if (!patternEmpty && rhs !== null && isJsSourceFile(rhs.getSourceFile())) {
        const globalName = stdlibGlobalNameOf(L, rhs);
        if (globalName !== null) {
          L.unsupported(
            "SC1031",
            blame,
            `destructuring assignment from the builtin global '${globalName}' (bind the members with a const destructuring declaration instead)`,
          );
        }
        if (init.type.kind === "string" && !checkerStringSource(L, rhs)) {
          L.unsupported(
            "SC1031",
            blame,
            ts.isArrayLiteralExpression(target)
              ? `array destructuring assignment from non-array values (the source is '${L.checker.typeToString(L.typeOf(rhs))}'-typed)`
              : `destructuring assignment from non-record values (the source is '${L.checker.typeToString(L.typeOf(rhs))}'-typed)`,
          );
        }
      }
    }
    // Unit U (SEMANTICS.md S119): `({ x } = r)` over a record or class slot
    // holding undefined: V8's text, or a named fence.
    if (ts.isObjectLiteralExpression(target) && (init.type.kind === "record" || init.type.kind === "object") && mayHoldSlotUndef(init)) {
      const msg = destructurePatternMessage(target, rhs !== null ? renderDestrSource(rhs) : null, "undefined");
      init = undefDestrGuard(L, init, msg, loc);
    }
    init = ts.isObjectLiteralExpression(target)
      ? presentPattern(L, init, destructurePatternMessage(target, rhs !== null ? renderDestrSource(rhs) : null, "undefined"))
      : presentArraySource(L, init, arrayAssignMessage(target));
    const tmp = L.declareHiddenLocal("%destr", init.type);
    const out: IrStmt[] = [{ kind: "varDecl", localId: tmp.id, init, loc }];
    const tmpRef = (): IrExpr => ({ kind: "varRef", localId: tmp.id, type: init.type, loc });
    const value = tmpRef();
    if (ts.isArrayLiteralExpression(target)) {
      lowerArrayAssignInto(L, out, target, tmpRef, blame, loc);
      return { stmts: out, value };
    }
    if (init.type.kind === "dyn" || init.type.kind === "jsval") {
      // Checked-dynamic and island sources: RequireObjectCoercible with
      // V8's exact destructuring TypeError (destructure-nullish.ts), then
      // keyed reads — GetV
      // answers undefined for absent members and primitive receivers
      // alike (the engine's own property semantics on the island side).
      // An RHS that is ITSELF a destructuring assignment (`({} = {x} = a)`)
      // already proved the value coercible — its own pattern threw first
      // if it wasn't — so the outer check is dead code and needs no
      // spelling.
      let rhsInner = rhs;
      while (rhsInner !== null && ts.isParenthesizedExpression(rhsInner)) rhsInner = rhsInner.expression;
      const checkedByInner =
        rhsInner !== null &&
        ts.isBinaryExpression(rhsInner) &&
        rhsInner.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        (ts.isObjectLiteralExpression(rhsInner.left) || ts.isArrayLiteralExpression(rhsInner.left));
      if (!checkedByInner) {
        const text = nullishPatternText(target, rhs === null ? null : renderDestrSource(rhs));
        if (text === null) {
          L.unsupported(
            "SC1031",
            blame,
            "destructuring assignment from a checked-dynamic source whose spelling in V8's TypeError is not reproduced here (assign it to a variable first)",
          );
        }
        out.push({ kind: "exprStmt", expr: { kind: "dynDestrCheck", value: tmpRef(), ...text, type: init.type, loc }, loc });
      }
      for (const prop of target.properties) {
        const piece = destructAssignPiece(L, prop, init.type.kind === "jsval");
        let read: IrExpr =
          piece.keyExpr !== undefined
            ? { kind: "jsOp", op: "getIdx", args: [tmpRef(), L.jsvalIn(L.lowerExpr(piece.keyExpr), piece.keyExpr)], type: JSVAL, loc: locOf(prop) }
            : init.type.kind === "jsval"
              ? { kind: "jsOp", op: "getProp", name: piece.field, args: [tmpRef()], type: JSVAL, loc: locOf(prop) }
              : {
                  kind: "dynKeyGet",
                  key: ts.isPropertyAssignment(prop) ? patternKeyText(L, prop.name, piece.field) : { kind: "strLit", value: piece.field, type: STRING, loc: locOf(prop) },
                  value: tmpRef(),
                  type: DYN,
                  loc: locOf(prop),
                };
        if (piece.dflt !== null) {
          const got = L.declareHiddenLocal("%destrElem", read.type);
          out.push({ kind: "varDecl", localId: got.id, init: read, loc: locOf(prop) });
          read = undefArmDefault(L, prop, piece.dflt, { kind: "varRef", localId: got.id, type: read.type, loc: locOf(prop) }, read.type, out);
        }
        out.push({
          kind: "assign",
          localId: piece.target.id,
          value: L.coerceInto(prop, read, piece.target.type),
          loc: locOf(prop),
        });
      }
      return { stmts: out, value };
    }
    if (target.properties.length === 0) {
      // `({} = e)`: RequireObjectCoercible and nothing else. A source the
      // type system already proves non-nullish is a pure no-op past the
      // RHS's own evaluation; possibly-nullish unions would throw in JS
      // and keep a fence.
      if (init.type.kind === "union" && (L.unions.get(init.type.unionId)?.arms.some(isUnitType) ?? true)) {
        L.unsupported("SC1031", blame, "empty-pattern destructuring from a possibly-nullish source (JS throws TypeError when it is null/undefined at runtime — narrow first)");
      }
      return { stmts: out, value };
    }
    // A CLASS-INSTANCE source (`({ a, b } = inst)`): the declaration
    // path's desugar in assignment position — one member read per
    // element, left to right (declared fields read their slots, accessor
    // properties call their getters through the same fieldGetExpr
    // dispatch), defaults against the TARGET's own type, rest packing
    // the remaining instance fields (classInstanceRestValue). Methods
    // and names no class on the chain declares keep the declaration
    // path's named fences.
    if (init.type.kind === "object") {
      const objT = init.type;
      if (!L.classes.get(objT.className)) L.flushDeferredClass(objT.className);
      const info = L.classes.get(objT.className);
      if (info) {
        for (const prop of target.properties) {
          const propLoc = locOf(prop);
          if (ts.isSpreadAssignment(prop)) {
            let restTo: ts.Expression = prop.expression;
            while (ts.isParenthesizedExpression(restTo)) restTo = restTo.expression;
            const consumed = new Set<string>();
            for (const p of target.properties) {
              if (ts.isShorthandPropertyAssignment(p)) consumed.add((p.name as ts.Identifier).text);
              else if (ts.isPropertyAssignment(p)) {
                const n = patternKeyNameOf(L, p.name);
                if (n !== null) consumed.add(n);
              }
            }
            if (!ts.isIdentifier(restTo)) {
              lowerAssignTargetInto(L, out, restTo, prop, null, (targetT) =>
                classInstanceRestValue(L, prop, tmpRef, objT, info, consumed, targetT));
              continue;
            }
            const targetBinding = L.resolveWritable(restTo);
            if (!targetBinding) {
              L.rejectUnresolved(restTo, `assignment to '${restTo.text}' (not a writable local or module global)`);
            }
            const packed = classInstanceRestValue(L, prop, tmpRef, objT, info, consumed, targetBinding.type);
            out.push({ kind: "assign", localId: targetBinding.id, value: L.coerceInto(prop, packed, targetBinding.type), loc: propLoc });
            continue;
          }
          let fieldName: string;
          let bindTo: ts.Expression;
          let dfltInit: ts.Expression | null = null;
          if (ts.isShorthandPropertyAssignment(prop)) {
            fieldName = (prop.name as ts.Identifier).text;
            bindTo = prop.name as ts.Identifier;
            dfltInit = prop.objectAssignmentInitializer ?? null;
          } else if (ts.isPropertyAssignment(prop)) {
            const folded = patternKeyNameOf(L, prop.name);
            if (folded === null) {
              L.unsupported("SC1031", prop, "destructuring assignment with computed keys that do not fold to one property name");
            }
            guardPatternKey(L, prop.name, folded, out);
            fieldName = folded;
            bindTo = prop.initializer;
            if (ts.isBinaryExpression(bindTo) && bindTo.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
              dfltInit = bindTo.right;
              bindTo = bindTo.left;
            }
          } else {
            L.unsupported("SC1031", prop, "destructuring assignment with getter/setter or method properties");
          }
          const dflt = dfltInit;
          const readOf = (targetT: IrType | null): IrExpr => {
            const fieldType = info.fields.get(fieldName);
            const getF = fieldType === undefined ? L.findMethodOn(info, `get:${fieldName}`) : null;
            const setF = fieldType === undefined ? L.findMethodOn(info, `set:${fieldName}`) : null;
            let v: IrExpr;
            if (fieldType !== undefined) {
              v = L.fieldGetExpr({ container: "class", obj: tmpRef(), className: objT.className, field: fieldName, fieldType }, propLoc, prop);
            } else if (getF || setF) {
              v = L.fieldGetExpr(
                { container: "accessor", obj: tmpRef(), className: objT.className, field: fieldName, fieldType: getF ? getF.sig.ret : setF!.sig.params[0]!.type },
                propLoc,
                prop,
              );
              // A defaulted getter result temps first — the default's
              // ternary mentions its operand twice, and JS calls the
              // getter once per element.
              if (dflt && targetT) {
                const got = L.declareHiddenLocal("%dget", v.type);
                out.push({ kind: "varDecl", localId: got.id, init: v, loc: propLoc });
                v = { kind: "varRef", localId: got.id, type: v.type, loc: propLoc };
              }
            } else {
              L.unsupported(
                "SC1031",
                prop,
                L.findMethodOn(info, fieldName)
                  ? `destructuring the method '${fieldName}' (a detached method loses its receiver — call it through the instance)`
                  : `destructuring the property '${fieldName}' the class '${info.def.jsName ?? info.def.name}' does not declare`,
              );
            }
            if (dflt && targetT) v = undefArmDefault(L, prop, dflt, v, targetT, out);
            return v;
          };
          while (ts.isParenthesizedExpression(bindTo)) bindTo = bindTo.expression;
          if (!ts.isIdentifier(bindTo)) {
            lowerAssignTargetInto(L, out, bindTo, prop, dfltInit, readOf);
            continue;
          }
          let targetBinding: { id: string; type: IrType } | null;
          if (ts.isShorthandPropertyAssignment(prop)) {
            const valueSymbol = L.checker.getShorthandAssignmentValueSymbol(prop) ?? null;
            const local = valueSymbol ? L.resolveKey(valueSymbol, bindTo) : null;
            const g = valueSymbol ? L.globalsBySymbol.get(valueSymbol) : undefined;
            targetBinding = local ? { id: local.id, type: local.type } : g ? { id: g.id, type: g.type } : null;
          } else {
            targetBinding = L.resolveWritable(bindTo);
          }
          if (!targetBinding) {
            L.rejectUnresolved(bindTo, `assignment to '${bindTo.text}' (not a writable local or module global)`);
          }
          out.push({
            kind: "assign",
            localId: targetBinding.id,
            value: L.coerceInto(prop, readOf(targetBinding.type), targetBinding.type),
            loc: propLoc,
          });
        }
        return { stmts: out, value };
      }
    }
    // A STRING source under an object ASSIGNMENT pattern (`({ length: n }
    // = s)`): the declaration path's wrapper rule in assignment position —
    // `length` is the wrapper's one own data property (the strLen
    // intrinsic; a default is dead code — length always exists and is
    // never undefined, so JS never evaluates it either); identifier,
    // property, and element targets ride the shared target plumbing.
    // Methods, unknown names, computed keys, spreads, and accessor
    // properties keep the declaration path's named fences. Callers vetted
    // the source as a checker-typed string.
    if (init.type.kind === "string") {
      for (const prop of target.properties) {
        const propLoc = locOf(prop);
        if (ts.isSpreadAssignment(prop)) {
          L.unsupported(
            "SC1031",
            prop,
            "rest bindings over string sources (JS packs the wrapper's per-code-unit indices — split with [...s] instead)",
          );
        }
        let fieldName: string;
        let bindTo: ts.Expression;
        if (ts.isShorthandPropertyAssignment(prop)) {
          fieldName = (prop.name as ts.Identifier).text;
          bindTo = prop.name as ts.Identifier;
        } else if (ts.isPropertyAssignment(prop)) {
          const folded = patternKeyNameOf(L, prop.name);
          if (folded === null) {
            L.unsupported("SC1031", prop, "destructuring assignment with computed keys that do not fold to one property name");
          }
          guardPatternKey(L, prop.name, folded, out);
          fieldName = folded;
          bindTo = prop.initializer;
          // `({ length: n = 3 } = s)`: the default is dead (length always
          // exists) — strip it, exactly the evaluation JS skips.
          if (ts.isBinaryExpression(bindTo) && bindTo.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
            bindTo = bindTo.left;
          }
        } else {
          L.unsupported("SC1031", prop, "destructuring assignment with getter/setter or method properties");
        }
        if (fieldName !== "length") {
          L.unsupported(
            "SC1031",
            prop,
            Object.hasOwn(STR_METHODS, fieldName)
              ? `destructuring the method '${fieldName}' of a string (a detached method loses its receiver — call it through the value)`
              : `destructuring the property '${fieldName}' strings do not carry as data ('length' is the one own data property)`,
          );
        }
        const readOf = (): IrExpr =>
          ({ kind: "strIntrinsic", method: "length", receiver: tmpRef(), args: [], type: F64, loc: propLoc });
        while (ts.isParenthesizedExpression(bindTo)) bindTo = bindTo.expression;
        if (!ts.isIdentifier(bindTo)) {
          lowerAssignTargetInto(L, out, bindTo, prop, null, readOf);
          continue;
        }
        let targetBinding: { id: string; type: IrType } | null;
        if (ts.isShorthandPropertyAssignment(prop)) {
          const valueSymbol = L.checker.getShorthandAssignmentValueSymbol(prop) ?? null;
          const local = valueSymbol ? L.resolveKey(valueSymbol, bindTo) : null;
          const g = valueSymbol ? L.globalsBySymbol.get(valueSymbol) : undefined;
          targetBinding = local ? { id: local.id, type: local.type } : g ? { id: g.id, type: g.type } : null;
        } else {
          targetBinding = L.resolveWritable(bindTo);
        }
        if (!targetBinding) {
          L.rejectUnresolved(bindTo, `assignment to '${bindTo.text}' (not a writable local or module global)`);
        }
        out.push({
          kind: "assign",
          localId: targetBinding.id,
          value: L.coerceInto(prop, readOf(), targetBinding.type),
          loc: propLoc,
        });
      }
      return { stmts: out, value };
    }
    if (init.type.kind !== "record") {
      L.unsupported(
        "SC1031",
        blame,
        init.type.kind === "object"
          ? "destructuring assignment from class instances (read the fields directly — accessors make the desugar observable)"
          : `destructuring assignment from non-record values (the source is ${init.type.kind}-typed)`,
      );
    }
    const srcType = init.type;
    const shape = L.shapes.get(srcType.shapeId);
    if (!shape) throw new Error(`lowerer bug: destructuring unknown shape ${srcType.shapeId}`);
    const hasRest = target.properties.some((p) => ts.isSpreadAssignment(p));
    // A field of a type laid out as an index record is a key (GH #1135).
    const keyed = isIndexTargetRecord(L, shape);
    const typeOfField = (name: string): IrType | undefined => shape.fields.find((f) => f.name === name)?.type ?? (keyed ? shape.indexValue : undefined);
    const readField = (name: string, type: IrType, loc: SrcLoc): IrExpr => {
      const obj: IrExpr = { kind: "varRef", localId: tmp.id, type: srcType, loc };
      return keyed
        ? { kind: "recordKeyGet", obj, shapeId: srcType.shapeId, key: { kind: "strLit", value: name, type: STRING, loc }, overflowOnly: true, type, loc }
        : { kind: "recordGet", obj, shapeId: srcType.shapeId, field: name, type, loc };
    };
    for (const prop of target.properties) {
      // Shorthand `{ a }` assigns local a from field a; `{ a: x }` assigns
      // x from field a (a PropertyAssignment whose initializer is the
      // target — JS reuses the literal syntax with inverted roles).
      let fieldName: string;
      let bindTo: ts.Expression;
      let dfltInit: ts.Expression | null = null;
      if (ts.isSpreadAssignment(prop)) {
        // `{ a, ...bar }`: the fields no OTHER property consumed pack into
        // a fresh record (JS's CopyDataProperties makes a fresh object of
        // copied values too), then assign like any record value.
        let restTo: ts.Expression = prop.expression;
        while (ts.isParenthesizedExpression(restTo)) restTo = restTo.expression;
        if (shape.indexValue) {
          L.unsupported("SC1031", prop, "rest bindings over index-signature shapes (the undeclared entries would need overflow packing)");
        }
        const consumed = new Set<string>();
        for (const p of target.properties) {
          if (ts.isShorthandPropertyAssignment(p)) consumed.add((p.name as ts.Identifier).text);
          else if (ts.isPropertyAssignment(p)) {
            const n = patternKeyNameOf(L, p.name);
            if (n !== null) consumed.add(n);
          }
        }
        const left = shape.fields.filter((f) => !consumed.has(f.name));
        const declared = left.filter((f) => f.added !== true);
        const restShapeId = L.shapes.intern(
          declared.map((f) => shapeFieldCopy(f)),
          false,
          undefined,
          shape.declaredOrder?.filter((n) => declared.some((f) => f.name === n) || (!consumed.has(n) && !left.some((f) => f.name === n))),
        );
        copyAddedKeys(L, srcType, { kind: "record", shapeId: restShapeId });
        const slots = L.shapes.get(restShapeId)!.fields;
        const remaining = left.filter((f) => slots.some((s) => s.name === f.name));
        const rest: IrExpr = {
          kind: "recordLit",
          fields: [...remaining.map((f) => ({
            name: f.name,
            value: L.coerceInto(prop, { kind: "recordGet", obj: { kind: "varRef", localId: tmp.id, type: srcType, loc: locOf(prop) }, shapeId: srcType.shapeId, field: f.name, type: f.type, loc: locOf(prop) }, slots.find((s) => s.name === f.name)!.type),
          })), ...absentFamilyFields(L, restShapeId, new Set(remaining.map((f) => f.name)), locOf(prop))],
          type: { kind: "record", shapeId: restShapeId },
          loc: locOf(prop),
        };
        if (L.carry !== null) noteRest(L, L.carry, rest, { kind: "varRef", localId: tmp.id, type: srcType, loc: locOf(prop) }, srcType.shapeId, consumed.size > 0);
        const packed: IrExpr = orderNoteCopy(L, rest, restShapeId, { kind: "varRef", localId: tmp.id, type: srcType, loc: locOf(prop) }, srcType.shapeId, locOf(prop), consumed); // GH #132
        if (!ts.isIdentifier(restTo)) {
          // `({ a, ...box.rest } = src)` — the rest packs identically and
          // lands through the property/element write machinery.
          lowerAssignTargetInto(L, out, restTo, prop, null, (t) => noteRecordRest(L, t === null ? packed : L.coerceInto(prop, packed, t), srcType, packed));
          continue;
        }
        const targetBinding = L.resolveWritable(restTo);
        if (!targetBinding) {
          L.rejectUnresolved(restTo, `assignment to '${restTo.text}' (not a writable local or module global)`);
        }
        out.push({
          kind: "assign",
          localId: targetBinding.id,
          value: noteRecordRest(L, L.coerceInto(prop, packed, targetBinding.type), srcType, packed),
          loc: locOf(prop),
        });
        continue;
      }
      if (ts.isShorthandPropertyAssignment(prop)) {
        fieldName = (prop.name as ts.Identifier).text;
        bindTo = prop.name as ts.Identifier;
        dfltInit = prop.objectAssignmentInitializer ?? null;
      } else if (ts.isPropertyAssignment(prop)) {
        // Identifier keys spell themselves; literal and FOLDABLE computed
        // keys (`{ [k]: v } = o` with a pure single-name k) resolve to the
        // static field name tsc late-bound. Runtime-valued keys fence.
        const folded = patternKeyNameOf(L, prop.name);
        if (folded === null) {
          L.unsupported("SC1031", prop, "destructuring assignment with computed keys that do not fold to one property name");
        }
        if (typeOfField(folded) === undefined) guardPatternKey(L, prop.name, folded, out);
        fieldName = folded;
        bindTo = prop.initializer;
        // `{ a: x = 1 }`: the renamed target with a default parses as the
        // assignment `x = 1` in the initializer slot.
        if (ts.isBinaryExpression(bindTo) && bindTo.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
          dfltInit = bindTo.right;
          bindTo = bindTo.left;
        }
      } else {
        L.unsupported("SC1031", prop, "destructuring assignment with getter/setter or method properties");
      }
      while (ts.isParenthesizedExpression(bindTo)) bindTo = bindTo.expression;
      if (!ts.isIdentifier(bindTo)) {
        // Nested patterns and property/element targets: the element's
        // value (default applied at the target's own type) lands through
        // the shared non-variable machinery.
        const fieldT = typeOfField(fieldName);
        const dflt = dfltInit;
        lowerAssignTargetInto(L, out, bindTo, prop, dflt, (targetT) => {
          if (!fieldT) {
            // The defaulted read of a field the shape does not carry is
            // always undefined — the default IS the value (the identifier
            // path's rule below).
            if (dflt && targetT) return L.lowerExprExpecting(dflt, targetT);
            L.unsupported("SC1031", prop, `destructuring the field '${fieldName}' the source shape does not carry`);
          }
          let v = readField(fieldName, fieldT, locOf(prop));
          v = patternRead(L, prop.name, fieldName, v, { kind: "varRef", localId: tmp.id, type: srcType, loc: locOf(prop) }, shape, hasRest, out);
          if (dflt && targetT) v = undefArmDefault(L, prop, dflt, v, targetT, out);
          return v;
        });
        continue;
      }
      // Shorthand names resolve to the PROPERTY symbol at their location;
      // the VALUE symbol (the binding being assigned) comes from the
      // checker's shorthand-specific query. Renamed targets are ordinary
      // identifier references.
      let targetBinding: { id: string; type: IrType } | null;
      if (ts.isShorthandPropertyAssignment(prop)) {
        const valueSymbol = L.checker.getShorthandAssignmentValueSymbol(prop) ?? null;
        const local = valueSymbol ? L.resolveKey(valueSymbol, bindTo) : null;
        const g = valueSymbol ? L.globalsBySymbol.get(valueSymbol) : undefined;
        targetBinding = local ? { id: local.id, type: local.type } : g ? { id: g.id, type: g.type } : null;
      } else {
        targetBinding = L.resolveWritable(bindTo);
      }
      if (!targetBinding) {
        L.rejectUnresolved(bindTo, `assignment to '${bindTo.text}' (not a writable local or module global)`);
      }
      const fieldType = typeOfField(fieldName);
      if (!fieldType) {
        // A defaulted target over a field the shape does not carry: the
        // read is always undefined, so the default IS the assignment (the
        // declaration path's rule).
        if (dfltInit) {
          out.push({
            kind: "assign",
            localId: targetBinding.id,
            value: L.lowerExprExpecting(dfltInit, targetBinding.type),
            loc: locOf(prop),
          });
          continue;
        }
        L.unsupported("SC1031", prop, `destructuring the field '${fieldName}' the source shape does not carry`);
      }
      let value = readField(fieldName, fieldType, locOf(prop));
      value = patternRead(L, prop.name, fieldName, value, { kind: "varRef", localId: tmp.id, type: srcType, loc: locOf(prop) }, shape, hasRest, out);
      // `{ x = 1 }`: the default fires exactly when the field holds the
      // undefined arm (JS's rule), against the TARGET binding's own type.
      if (dfltInit) value = undefArmDefault(L, prop, dfltInit, value, targetBinding.type, out);
      out.push({
        kind: "assign",
        localId: targetBinding.id,
        value: L.coerceInto(prop, value, targetBinding.type),
        loc: locOf(prop),
      });
    }
    return { stmts: out, value };
  }
