/* Destructuring-assignment targets: one target, one object-pattern
 * piece, and the array-pattern walk. */
import { unprovenName } from "../exprs/literal-key.js";
import { wideIndex } from "../big-widen.js";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { DYN, F64, IrExpr, IrStmt, IrType, JSVAL, STRING, SrcLoc, arrayOf } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { strCharsCall } from "../containers/array-from.js";
import { orderedRecordWrite } from "../exprs/element-write.js";
import { tupleTailValue, undefArmDefault, arrayPositionDefaultValue } from "./binding-defaults.js";
import { patternKeyNameOf } from "./destructure-common.js";
import { dynamicWalkMayClose } from "../class-view-iter.js";
import { envTargetOf, lowerProcessEnvTargetInto } from "../builtins/process-env-write.js";
import { asDynOperand } from "../exprs/unary.js";
import { lowerPatternWalk } from "./dynamic-walk.js";
import { destructuringAssignInto } from "./destructuring-assign.js";

/** A destructuring-ASSIGNMENT target that is not a plain variable:
   * PROPERTY targets (`({ a: this.x } = o)`, `[c.x, c.y] = t` — the
   * receiver evaluates into a hidden temp at the element's pattern
   * position, BEFORE the element's value read, JS's get-the-reference-
   * then-GetV order), ELEMENT targets over arrays (runtime f64 index)
   * and tuples/records (literal keys) with the same receiver/key temp
   * discipline, and NESTED patterns (`({ p: { q } } = o)`, `[[a], b] = t`
   * — the element's value destructures through the same assignment
   * machinery, its own hidden temp included). `valueOf` builds the
   * (defaulted) source value at the target's own type; it receives null
   * exactly for nested patterns, which have no single binding type —
   * defaults there keep a fence (JS would need the pattern's implied
   * type to test against). Optional-chain targets are not assignment
   * targets in JS at all; index-signature runtime keys and island/dyn
   * receivers keep the fence below. */
  export function lowerAssignTargetInto(L: Lowerer, out: IrStmt[], targetNode: ts.Expression,
    blame: ts.Node,
    dflt: ts.Expression | null,
    valueOf: (targetT: IrType | null) => IrExpr,): void {
    let t = targetNode;
    while (ts.isParenthesizedExpression(t)) t = t.expression;
    const loc = locOf(t);
    if (ts.isObjectLiteralExpression(t) || ts.isArrayLiteralExpression(t)) {
      if (dflt) {
        L.unsupported(
          "SC1031",
          blame,
          "defaults on nested patterns in destructuring assignment (bind a variable with the default, then destructure it)",
        );
      }
      const sub = destructuringAssignInto(L, t, valueOf(null), null, blame, loc);
      out.push(...sub.stmts);
      return;
    }
    // GH #864: `[process.env.X] = parts` writes the environment.
    const envTarget = envTargetOf(L, t);
    if (envTarget !== null) {
      lowerProcessEnvTargetInto(L, out, envTarget, valueOf, blame);
      return;
    }
    if (ts.isPropertyAccessExpression(t) && !t.questionDotToken) {
      const ft = L.fieldTarget(t);
      if (ft) {
        // The receiver temps FIRST: JS evaluates the target reference
        // before reading the element's value, so a side-effecting
        // receiver (`f().x`) must run before the source read the
        // defaulted value machinery may emit.
        const recv = L.declareHiddenLocal("%dtRecv", ft.obj.type);
        out.push({ kind: "varDecl", localId: recv.id, init: ft.obj, loc });
        const value = L.coerceInto(blame, valueOf(ft.fieldType), ft.fieldType);
        out.push(L.fieldSetStmt({ ...ft, obj: { kind: "varRef", localId: recv.id, type: ft.obj.type, loc } }, value, loc, t));
        return;
      }
    }
    if (ts.isElementAccessExpression(t) && !t.questionDotToken) {
      const recvT = L.mapTypeOf(L.typeOf(t.expression));
      if (recvT?.kind === "array") {
        const arr = L.lowerExpr(t.expression);
        if (arr.type.kind === "array") {
          const recv = L.declareHiddenLocal("%dtRecv", arr.type);
          out.push({ kind: "varDecl", localId: recv.id, init: arr, loc });
          const index = wideIndex(L, L.lowerExpr(t.argumentExpression));
          if (index.type.kind !== "f64") {
            L.unsupported("SC1090", t.argumentExpression, "indexing with non-number keys");
          }
          const idx = L.declareHiddenLocal("%dtIdx", F64);
          out.push({ kind: "varDecl", localId: idx.id, init: index, loc });
          const value = L.coerceInto(blame, valueOf(recvT.elem), recvT.elem);
          out.push({
            kind: "arraySet",
            arr: { kind: "varRef", localId: recv.id, type: arr.type, loc },
            index: { kind: "varRef", localId: idx.id, type: F64, loc },
            value,
            loc,
          });
          return;
        }
      } else if (recvT?.kind === "record") {
        // Tuple positions and LITERAL declared record keys are field
        // writes (the element-write lowering's own rule); runtime keys
        // keep the fence below.
        const shape = L.shapes.get(recvT.shapeId);
        const litKey = ts.isStringLiteralLike(t.argumentExpression) || ts.isNumericLiteral(t.argumentExpression)
          ? L.foldedStringKeyOf(t.argumentExpression)
          : null;
        const field = litKey !== null ? shape?.fields.find((f) => f.name === litKey) : undefined;
        if (field) {
          const obj = L.lowerExpr(t.expression);
          if (obj.type.kind === "record") {
            const recv = L.declareHiddenLocal("%dtRecv", obj.type);
            out.push({ kind: "varDecl", localId: recv.id, init: obj, loc });
            const value = L.coerceInto(blame, valueOf(field.type), field.type);
            // GH #132: the write keeps the record's own key order Node's.
            out.push(orderedRecordWrite(L, {
              kind: "recordSet",
              obj: { kind: "varRef", localId: recv.id, type: obj.type, loc },
              shapeId: recvT.shapeId,
              field: field.name,
              value,
              loc,
            }, false));
            return;
          }
        }
      }
    }
    L.unsupported(
      "SC1031",
      targetNode,
      "destructuring assignment to targets with no static write form (assign a variable, then write the parts out)",
    );
  }

/** One object-pattern property's pieces for the checked-dynamic path:
   * the source FIELD name (or, over ISLAND sources, a runtime KEY
   * expression the engine indexes with) and the resolved writable target.
   * Shorthand (`{ a }`) and renamed (`{ a: x }`) identifier targets only —
   * the record path's rules, shared fences. */
  export function destructAssignPiece(L: Lowerer, prop: ts.ObjectLiteralElementLike, islandSource: boolean,): { field: string; keyExpr?: ts.Expression; dflt: ts.Expression | null; target: { id: string; type: IrType } } {
    let fieldName: string;
    let keyExpr: ts.Expression | undefined;
    let bindTo: ts.Expression;
    let dflt: ts.Expression | null = null;
    if (ts.isShorthandPropertyAssignment(prop)) {
      dflt = prop.objectAssignmentInitializer ?? null;
      fieldName = (prop.name as ts.Identifier).text;
      bindTo = prop.name as ts.Identifier;
    } else if (ts.isPropertyAssignment(prop)) {
      // Identifier keys spell themselves; literal and FOLDABLE computed
      // keys resolve statically (the record path's rule) — the keyed read
      // below takes the folded name. A RUNTIME-valued key over an ISLAND
      // source reads through the engine's own indexing at the element's
      // pattern position (`({ [key]: w } = src)`); over the checked-dynamic tree the fence
      // stays.
      const folded = patternKeyNameOf(L, prop.name);
      if (folded === null) {
        if (islandSource && ts.isComputedPropertyName(prop.name)) {
          keyExpr = prop.name.expression;
        } else {
          L.unsupported("SC1031", prop, "destructuring assignment with computed keys that do not fold to one property name");
        }
      }
      else if (islandSource && unprovenName(L, prop.name, folded)) keyExpr = prop.name.expression;
      fieldName = folded ?? "";
      bindTo = prop.initializer;
      // `{ a: x = 1 }` parses as the assignment `x = 1` in the target slot.
      if (ts.isBinaryExpression(bindTo) && bindTo.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        dflt = bindTo.right;
        bindTo = bindTo.left;
      }
      while (ts.isParenthesizedExpression(bindTo)) bindTo = bindTo.expression;
    } else {
      L.unsupported("SC1031", prop, "destructuring assignment with rest or spread properties");
    }
    if (!ts.isIdentifier(bindTo)) {
      L.unsupported(
        "SC1031",
        bindTo,
        "destructuring assignment to nested patterns or non-variable targets (assign a variable, then write the parts out)",
      );
    }
    let target: { id: string; type: IrType } | null;
    if (ts.isShorthandPropertyAssignment(prop)) {
      const valueSymbol = L.checker.getShorthandAssignmentValueSymbol(prop) ?? null;
      const local = valueSymbol ? L.resolveKey(valueSymbol, bindTo) : null;
      const g = valueSymbol ? L.globalsBySymbol.get(valueSymbol) : undefined;
      target = local ? { id: local.id, type: local.type } : g ? { id: g.id, type: g.type } : null;
    } else {
      target = L.resolveWritable(bindTo);
    }
    if (!target) {
      L.rejectUnresolved(bindTo, `assignment to '${bindTo.text}' (not a writable local or module global)`);
    }
    return { field: fieldName, ...(keyExpr !== undefined ? { keyExpr } : {}), dflt, target };
  }

/** The ARRAY half of destructuring assignment: element assigns from a
   * tuple/array/checked-dynamic source pushed into `out` (see
   * lowerDestructuringAssignParts). Holes skip, defaults carry the array
   * bounds test (JS reads undefined past the end), rest packs the tail
   * fresh (array slices, tuple tails). */
  export function lowerArrayAssignInto(L: Lowerer, out: IrStmt[], target: ts.ArrayLiteralExpression,
    tmpRef: () => IrExpr,
    blame: ts.Node,
    loc: SrcLoc,): void {
    let srcType = tmpRef().type;
    // A STRING source (`[a, b] = s`): the declaration path's rule in
    // assignment position — the string iterator's code-point split
    // (%str.chars, astral characters whole) into a hidden chars array,
    // then the pattern proceeds as an array pattern over string[]
    // (defaults with the bounds test, rest packing the remaining code
    // points, elisions; positions past the last code point inherit the
    // array divergence). The EMPTY pattern skips the split — GetIterator
    // + close, nothing observable — through the iterable early-return
    // below. Callers vetted the source as a checker-typed string.
    if (srcType.kind === "string" && target.elements.length > 0) {
      const charsT = arrayOf(STRING);
      const chars = L.declareHiddenLocal("%dchars", charsT);
      out.push({ kind: "varDecl", localId: chars.id, init: strCharsCall(L, tmpRef(), loc), loc });
      tmpRef = () => ({ kind: "varRef", localId: chars.id, type: charsT, loc });
      srcType = charsT;
    }
    // A sole leading rest whose operand is ITSELF an array pattern
    // (`[...[a, b = 0]] = t`): the rest collects every element, then the
    // inner pattern destructures the collection — over arrays/tuples that
    // consumes exactly the elements the inner pattern alone would, so the
    // unwrap is exact. Identifier rest operands pack in the element loop
    // below.
    let elements: readonly ts.Expression[] = target.elements;
    if (elements.length === 1 && ts.isSpreadElement(elements[0]!) && ts.isArrayLiteralExpression(elements[0]!.expression)) {
      elements = elements[0]!.expression.elements;
    }
    // The element-read builder per source kind; null when the source
    // cannot destructure.
    const shape = srcType.kind === "record" ? L.shapes.get(srcType.shapeId) : undefined;
    const isTuple = shape?.tuple === true;
    let elemsRef: (() => IrExpr) | null = null;
    if ((srcType.kind === "dyn" || srcType.kind === "jsval") && dynamicWalkMayClose(L)) {
      // The source may be an instance of an iterable class (GH #655): its
      // iterator steps at each position, after the assignments before it.
      lowerPatternWalk(L, asDynOperand(tmpRef()), "", false, out, loc, (walk, into) => {
        if (elements !== target.elements) {
          // `[...[a, b]] = d`: the rest drains the iterator first.
          const all = walk.rest(0, into, loc);
          lowerArrayAssignInto(L, into, (target.elements[0] as ts.SpreadElement).expression as ts.ArrayLiteralExpression, () => all, blame, loc);
          return;
        }
        const step = (i: number, at: ts.Node): IrExpr => {
          const v = walk.step(i, into, locOf(at));
          return srcType.kind === "dyn" ? v : { kind: "jsMarshal", value: v, type: JSVAL, loc: locOf(at) };
        };
        assignElements(into, step, true);
      });
      return;
    }
    if (srcType.kind === "dyn" || srcType.kind === "jsval") {
      // GetIterator + the pattern's width, V8's exact TypeErrors
      // (dynIterN — the engine's real iterator protocol on the island
      // side); the empty pattern is pure validation.
      const iterTmp = L.declareHiddenLocal("%destrIter", srcType);
      out.push({
        kind: "varDecl",
        localId: iterTmp.id,
        init: { kind: "dynIterN", value: tmpRef(), count: elements.length, type: srcType, loc },
        loc,
      });
      elemsRef = () => ({ kind: "varRef", localId: iterTmp.id, type: srcType, loc });
    } else if (srcType.kind !== "array" && srcType.kind !== "bytes" && !isTuple) {
      if (elements.length === 0 && (srcType.kind === "string" || srcType.kind === "map" || srcType.kind === "set")) {
        // `[] = e` over a statically-iterable source: GetIterator +
        // immediate close — no user code can observe it, so evaluating
        // the RHS is the whole statement.
        return;
      }
      L.unsupported(
        "SC1031",
        blame,
        `array destructuring assignment from non-array values (the source is ${L.fmt(srcType)}-typed)`,
      );
    }
    const elemRead = (i: number, at: ts.Node): IrExpr => {
      if (elemsRef) {
        const elems = elemsRef();
        if (elems.type.kind === "jsval") {
          const key: IrExpr = { kind: "numLit", value: i, type: F64, loc: locOf(at) };
          return { kind: "jsOp", op: "getIdx", args: [elems, L.jsvalIn(key, at as ts.Expression)], type: JSVAL, loc: locOf(at) };
        }
        return { kind: "dynKeyGet", key: { kind: "strLit", value: String(i), type: STRING, loc: locOf(at) }, value: elems, type: DYN, loc: locOf(at) };
      }
      if (isTuple) {
        const fieldType = shape!.fields.find((f) => f.name === String(i))?.type;
        if (!fieldType) {
          L.unsupported("SC1031", at, `destructuring the element ${i} the source tuple does not carry`);
        }
        return { kind: "recordGet", obj: tmpRef(), shapeId: (srcType as IrType & { kind: "record" }).shapeId, field: String(i), type: fieldType, loc: locOf(at) };
      }
      if (srcType.kind === "bytes") {
        return {
          kind: "bytesIntrinsic",
          method: "get",
          receiver: tmpRef(),
          args: [{ kind: "numLit", value: i, type: F64, loc: locOf(at) }],
          type: F64,
          loc: locOf(at),
        };
      }
      // Plain arrays read by index — a pattern wider than the runtime
      // array traps (the arrayGet discipline, divergence 4's policy; JS
      // would answer undefined).
      const elemType = (srcType as IrType & { kind: "array" }).elem;
      return { kind: "arrayGet", arr: tmpRef(), index: { kind: "numLit", value: i, type: F64, loc: locOf(at) }, type: elemType, loc: locOf(at) };
    };
    assignElements(out, elemRead, false);

    /** Each element's assignment into `out`, its value read by `elemRead`;
     * `steps`: a read is a step an elision takes too. */
    function assignElements(out: IrStmt[], elemRead: (i: number, at: ts.Node) => IrExpr, steps: boolean): void {
      elements.forEach((el, i) => {
        if (ts.isOmittedExpression(el)) {
          if (steps) elemRead(i, el);
          return; // elision: position consumed, nothing assigned
        }
        let targetNode: ts.Expression = el;
        let defaultNode: ts.Expression | null = null;
        let isRest = false;
        if (ts.isSpreadElement(el)) {
          // `[a, ...rest]`: the tail packs FRESH (JS's surplus packing
          // builds a new array) — array slices, tuple tails under the
          // target's own type. Checked-dynamic sources keep the fence (the
          // engine's iterator would have to drain into a compiled array).
          if (srcType.kind === "dyn" || srcType.kind === "jsval") {
            L.unsupported("SC1031", el, "rest elements in destructuring assignment from checked-dynamic sources (collect with .slice() instead)");
          }
          isRest = true;
          targetNode = el.expression;
        } else if (ts.isBinaryExpression(el) && el.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
          // `[x = 1]` in assignment position parses as the assignment
          // `x = 1` in the element slot.
          targetNode = el.left;
          defaultNode = el.right;
        }
        while (ts.isParenthesizedExpression(targetNode)) targetNode = targetNode.expression;
        // The element's (defaulted) value at the target's own type — shared
        // by variable, property/element, and nested-pattern targets (the
        // latter receive null: no single binding type exists there, and
        // defaults on nested targets fence in the shared machinery).
        const readOf = (targetT: IrType | null): IrExpr => {
          if (isRest) {
            if (srcType.kind === "bytes") {
              const all: IrExpr = {
                kind: "bytesIntrinsic",
                method: "toArray",
                receiver: tmpRef(),
                args: [],
                type: arrayOf(F64),
                loc: locOf(el),
              };
              return {
                kind: "arrIntrinsic",
                method: "slice",
                receiver: all,
                args: [{ kind: "numLit", value: i, type: F64, loc: locOf(el) }],
                type: arrayOf(F64),
                loc: locOf(el),
              };
            }
            return isTuple
              ? tupleTailValue(L, el, tmpRef, srcType as IrType & { kind: "record" }, shape!, i, targetT)
              : { kind: "arrIntrinsic", method: "slice", receiver: tmpRef(), args: [{ kind: "numLit", value: i, type: F64, loc: locOf(el) }], type: srcType, loc: locOf(el) };
          }
          if (isTuple && defaultNode !== null && targetT !== null && !shape!.fields.some((f) => f.name === String(i))) {
            // Past the tuple's end the read is always undefined — the default
            // IS the assignment (JS evaluates it unconditionally there).
            return L.lowerExprExpecting(defaultNode, targetT);
          }
          // Defaults: JS applies the default ONLY when the element reads
          // undefined. A checked-dynamic element tests at runtime; a tuple
          // position tests its undefined arm (a never-undefined field makes
          // the default dead — JS would not evaluate it either); an array
          // position carries the bounds test (past the end JS reads
          // undefined where the plain read would trap).
          let read = elemRead(i, el);
          if (defaultNode !== null) {
            if (read.type.kind === "dyn" || read.type.kind === "jsval") {
              const elemTmp = L.declareHiddenLocal("%destrElem", read.type);
              out.push({ kind: "varDecl", localId: elemTmp.id, init: read, loc: locOf(el) });
              read = undefArmDefault(L, el, defaultNode, { kind: "varRef", localId: elemTmp.id, type: read.type, loc: locOf(el) }, read.type, out);
            } else if (targetT !== null) {
              read = isTuple
                ? undefArmDefault(L, el, defaultNode, read, targetT, out)
                : arrayPositionDefaultValue(
                    L,
                    el,
                    defaultNode,
                    read,
                    tmpRef,
                    i,
                    srcType.kind === "bytes"
                      ? F64
                      : (srcType as IrType & { kind: "array" }).elem,
                    targetT,
                    out,
                  );
            }
          }
          return read;
        };
        if (!ts.isIdentifier(targetNode)) {
          lowerAssignTargetInto(L, out, targetNode, el, defaultNode, readOf);
          return;
        }
        const targetBinding = L.resolveWritable(targetNode);
        if (!targetBinding) {
          L.rejectUnresolved(targetNode, `assignment to '${targetNode.text}' (not a writable local or module global)`);
        }
        out.push({
          kind: "assign",
          localId: targetBinding.id,
          value: L.coerceInto(el, readOf(targetBinding.type), targetBinding.type),
          loc: locOf(el),
        });
      });
    }
  }
