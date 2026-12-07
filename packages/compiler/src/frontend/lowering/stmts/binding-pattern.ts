/* One binding-pattern level of a destructuring declaration
 * (lowerBindingPattern). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { classInstanceRestValue } from "../class-rest.js";
import { BOOL, DYN, F64, IrExpr, IrStmt, IrType, STRING, arrayOf, isUnitType } from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { STR_METHODS } from "../surfaces.js";
import { strCharsCall } from "../lower-containers.js";
import { mayHoldSlotUndef } from "../lower-exprs.js";
import { tupleRestValue, applyBindingDefault, arrayPositionDefault, objectRestValue } from "./binding-defaults.js";
import { patternBindingType, patternKeyNameOf } from "./destructure-common.js";

/** One pattern level: emits a declaration (or global assignment) per
   * bound name, recursing through hidden temps for nested patterns. */
  export function lowerBindingPattern(L: Lowerer, pattern: ts.ArrayBindingPattern | ts.ObjectBindingPattern,
    srcRef: () => IrExpr,
    srcType: IrType,
    isLet: boolean,
    out: IrStmt[],
    dynSpell?: string,): void {
    if (ts.isArrayBindingPattern(pattern)) {
      // Unit U (SEMANTICS.md S119 (a)): a string or array source holding
      // its slot's undefined is not iterable — V8's destructuring TypeError
      // (the identifier's spelling, else the runtime-kind wording) before
      // any position binds.
      if (L.undefSlots && (srcType.kind === "string" || srcType.kind === "array") && mayHoldSlotUndef(L, srcRef())) {
        const loc = locOf(pattern);
        out.push({
          kind: "if",
          cond: { kind: "isUndef", operand: srcRef(), type: BOOL, loc },
          then: [{
            kind: "throw",
            value: {
              kind: "libCall",
              fn: "error.new",
              args: [{ kind: "strLit", value: dynSpell ?? "undefined is not iterable (cannot read property Symbol(Symbol.iterator))", type: STRING, loc }],
              type: { kind: "object", className: "%TypeError" },
              loc,
            },
            loc,
          }],
          else_: null,
          loc,
        });
      }
      // Tuple sources: each position is a field read of the tuple's record
      // shape — the positional twin of object destructuring below.
      const tupleShape =
        srcType.kind === "record" ? L.shapes.get(srcType.shapeId) : undefined;
      if (srcType.kind === "record" && tupleShape?.tuple) {
        pattern.elements.forEach((el, i) => {
          // Holes: OmittedExpression in 5.9.3, a nameless BindingElement in
          // 7 (parity finding 2) — either way the position is skipped.
          if (ts.isOmittedExpression(el) || el.name === undefined) return;
          const loc = locOf(el);
          if (el.dotDotDotToken) {
            // `[head, ...rest]` over a TUPLE: the tail packs FRESH under
            // the checker's own rest type — a tuple record of the
            // remaining positions, or an array when the checker widens
            // them. JS's surplus packing is a fresh array too, so mutation
            // through the rest binding never reaches the source; nested
            // rest patterns (`[...[a, b]]`) destructure the packed tail.
            L.bindPatternTarget(el.name, tupleRestValue(L, el, srcRef, srcType, tupleShape, i), isLet, out);
            return;
          }
          const fieldType = tupleShape.fields.find((f) => f.name === String(i))?.type;
          if (!fieldType) {
            // tsc rejects patterns longer than the tuple; `as` smuggling
            // lands here — except a DEFAULTED position, where tsc types
            // the binding from the default and JS always takes it (the
            // read past the tuple is undefined).
            if (el.initializer) {
              const bodyT = patternBindingType(L, el.name);
              if (bodyT && bodyT.kind !== "void") {
                L.bindPatternTarget(el.name, L.lowerExprExpecting(el.initializer, bodyT), isLet, out);
                return;
              }
            }
            L.unsupported("SC1031", el, "destructuring past the end of a tuple");
          }
          let value: IrExpr = {
            kind: "recordGet",
            obj: srcRef(),
            shapeId: srcType.shapeId,
            field: String(i),
            type: fieldType,
            loc,
          };
          // Tuple positions always exist, so the default fires exactly
          // when the position holds the undefined arm (JS's rule — null
          // never triggers it); on positions with no undefined arm the
          // default is dead code and never evaluates, exactly JS.
          if (el.initializer) value = applyBindingDefault(L, el, value);
          L.bindPatternTarget(el.name, value, isLet, out);
        });
        return;
      }
      // Class iterables (`var [a, b] = new SymbolIterator`): one protocol
      // step per pattern position, in order — holes consume a step too,
      // exactly JS. The value field binds WITHOUT a done test: a position
      // past a TERMINATING iterator's end binds the final result's value
      // where Node binds undefined (numbered divergence — the corpus
      // shape, `done: false` self-iterators, never terminates).
      {
        const citPat = L.classIteratorOf(srcType);
        if (citPat) {
          const loc = locOf(pattern);
          const it = L.declareHiddenLocal("%dit", citPat.iterT);
          out.push({ kind: "varDecl", localId: it.id, init: L.classIteratorOpenCall(citPat, srcRef(), loc), loc });
          const itRef = (): IrExpr => ({ kind: "varRef", localId: it.id, type: citPat.iterT, loc });
          for (const el of pattern.elements) {
            const stepLoc = locOf(el);
            const step = L.classIteratorNextCall(citPat, itRef(), stepLoc);
            if (ts.isOmittedExpression(el) || el.name === undefined) {
              out.push({ kind: "exprStmt", expr: step, loc: stepLoc });
              continue;
            }
            if (el.dotDotDotToken) {
              // `[a, ...rest]`: the tail drains whatever the OPEN iterator
              // still yields — a fresh array, JS's surplus packing.
              L.bindPatternTarget(el.name, L.classIteratorRestDrainCall(citPat, itRef(), stepLoc), isLet, out);
              continue;
            }
            if (el.initializer) {
              L.unsupported("SC1031", el, "binding defaults over class iterables");
            }
            const rl = L.declareHiddenLocal("%dir", citPat.resultT);
            out.push({ kind: "varDecl", localId: rl.id, init: step, loc: stepLoc });
            const value: IrExpr = {
              kind: "recordGet",
              obj: { kind: "varRef", localId: rl.id, type: citPat.resultT, loc: stepLoc },
              shapeId: citPat.resultT.shapeId,
              field: "value",
              type: citPat.valueT,
              loc: stepLoc,
            };
            L.bindPatternTarget(el.name, value, isLet, out);
          }
          return;
        }
      }
      // STRING sources (`const [a, b] = str`): array destructuring walks
      // the STRING ITERATOR — code points, astral characters whole —
      // which is Array.from(string)'s own machinery (%str.chars), so the
      // source splits once into a hidden chars array and the pattern
      // lowers as an array pattern over string[]. Positions, holes,
      // defaults (with the bounds test), rest (the remaining code points
      // pack fresh — JS's surplus packing builds a new array too), and
      // nested patterns all ride the array machinery below — which also
      // means a position past the LAST code point inherits the array
      // divergence (the read traps where JS binds undefined; a DEFAULTED
      // position carries its bounds test and fires exactly there).
      // Callers vetted the source as a checker-typed string: builtin
      // identity tokens (IR strings the checker types otherwise) fence
      // before reaching here.
      if (srcType.kind === "string") {
        const loc = locOf(pattern);
        const charsT = arrayOf(STRING);
        const chars = L.declareHiddenLocal("%dchars", charsT);
        out.push({ kind: "varDecl", localId: chars.id, init: strCharsCall(L, srcRef(), loc), loc });
        L.lowerBindingPattern(
          pattern,
          () => ({ kind: "varRef", localId: chars.id, type: charsT, loc }),
          charsT,
          isLet,
          out,
        );
        return;
      }
      // DYN sources (`const [a, b] = d` over a dyn value, `([_, code]) =>`
      // params destructuring dyn callback arguments — the suite harness's
      // _expectWarning shapes): the source packs ONCE through the spread
      // walk (dyn.iterPack — arrays element-by-element, strings by code
      // point, bytes by byte; every other kind throws V8's destructuring
      // TypeError, the compile-time spelling when the source has one),
      // then positions bind the pack's index keys as dyn values — reads
      // past the end bind undefined, exactly JS. Defaults fire on the checked-dynamic tree
      // undefined (JS's rule); a rest element binds the pack's tail (its
      // slice, a fresh array).
      if (srcType.kind === "dyn") {
        const loc = locOf(pattern);
        const pack = L.declareHiddenLocal("%dpack", DYN);
        out.push({
          kind: "varDecl",
          localId: pack.id,
          init: {
            kind: "libCall",
            fn: "dyn.iterPack",
            args: [srcRef(), { kind: "strLit", value: dynSpell ?? "", type: STRING, loc }],
            type: DYN,
            loc,
          },
          loc,
        });
        pattern.elements.forEach((el, i) => {
          if (ts.isOmittedExpression(el) || el.name === undefined) return; // hole: the position skips
          const elLoc = locOf(el);
          if (el.dotDotDotToken) {
            // `const [i, ...y] = g` (clack's log.message): the pack is the
            // fresh array the iteration built, so the rest is its tail —
            // Array.prototype.slice over it, a new array as in Node.
            if (el.initializer) L.unsupported("SC1031", el, "defaults on rest elements"); // tsc rejects; defensive
            L.bindPatternTarget(el.name, {
              kind: "dynInvoke",
              recv: { kind: "varRef", localId: pack.id, type: DYN, loc: elLoc },
              method: "slice",
              calleeName: "slice",
              args: [{ kind: "dynFrom", value: { kind: "numLit", value: i, type: F64, loc: elLoc }, type: DYN, loc: elLoc }],
              type: DYN,
              loc: elLoc,
            }, isLet, out);
            return;
          }
          let value: IrExpr = {
            kind: "dynKeyGet",
            key: { kind: "strLit", value: String(i), type: STRING, loc: elLoc },
            value: { kind: "varRef", localId: pack.id, type: DYN, loc: elLoc },
            type: DYN,
            loc: elLoc,
          };
          if (el.initializer) {
            // The default fires exactly on the dyn undefined (JS's rule),
            // its value converting into the checked-dynamic tree like any dyn-slot value.
            const rl = L.declareHiddenLocal("%delem", DYN);
            out.push({ kind: "varDecl", localId: rl.id, init: value, loc: elLoc });
            const ref = (): IrExpr => ({ kind: "varRef", localId: rl.id, type: DYN, loc: elLoc });
            const dflt = L.coerceToExpected(L.lowerExpr(el.initializer), DYN);
            if (dflt.type.kind !== "dyn") {
              L.unsupported(
                "SC1031",
                el.initializer,
                `defaults of '${L.fmt(dflt.type)}' type over checked-dynamic sources (the value cannot convert into the checked-dynamic tree)`,
              );
            }
            value = {
              kind: "ternary",
              cond: { kind: "dynTest", test: "undefined", value: ref(), type: BOOL, loc: elLoc },
              then: dflt,
              else_: ref(),
              type: DYN,
              loc: elLoc,
            };
          }
          L.bindPatternTarget(el.name, value, isLet, out);
        });
        return;
      }
      // Represented typed arrays are dense numeric iterables. Destructuring
      // reads their elements in index order; a rest binding drains to a
      // fresh number[] (never another typed array), exactly the iterator
      // protocol's Array accumulation.
      if (srcType.kind === "bytes") {
        pattern.elements.forEach((el, i) => {
          if (ts.isOmittedExpression(el) || el.name === undefined) return;
          const loc = locOf(el);
          if (el.dotDotDotToken) {
            if (el.initializer) {
              L.unsupported("SC1031", el, "defaults on rest elements");
            }
            const all: IrExpr = {
              kind: "bytesIntrinsic",
              method: "toArray",
              receiver: srcRef(),
              args: [],
              type: arrayOf(F64),
              loc,
            };
            const value: IrExpr = {
              kind: "arrIntrinsic",
              method: "slice",
              receiver: all,
              args: [{ kind: "numLit", value: i, type: F64, loc }],
              type: arrayOf(F64),
              loc,
            };
            L.bindPatternTarget(el.name, value, isLet, out);
            return;
          }
          let value: IrExpr = {
            kind: "bytesIntrinsic",
            method: "get",
            receiver: srcRef(),
            args: [{ kind: "numLit", value: i, type: F64, loc }],
            type: F64,
            loc,
          };
          if (el.initializer) {
            value = arrayPositionDefault(
              L,
              el,
              value,
              srcRef,
              i,
              F64,
              out,
            );
          }
          L.bindPatternTarget(el.name, value, isLet, out);
        });
        return;
      }
      if (srcType.kind !== "array") {
        L.unsupported(
          "SC1031",
          pattern,
          `array destructuring of non-array values (the source is ${srcType.kind}-typed)`,
        );
      }
      pattern.elements.forEach((el, i) => {
        if (ts.isOmittedExpression(el) || el.name === undefined) return; // hole: position skipped, like JS over an array
        const loc = locOf(el);
        // `[current, ...rest]` over an ARRAY source: the rest binds a
        // fresh tail copy — `arr.slice(i)`, exactly the JS surplus packing
        // (tsc pins rest to the last position; an empty tail is `[]`) —
        // and a NESTED rest pattern (`[...[a, b]]`) destructures the copy.
        if (el.dotDotDotToken) {
          if (el.initializer) {
            L.unsupported("SC1031", el, "defaults on rest elements"); // tsc rejects; defensive
          }
          const value: IrExpr = {
            kind: "arrIntrinsic",
            method: "slice",
            receiver: srcRef(),
            args: [{ kind: "numLit", value: i, type: F64, loc }],
            type: srcType,
            loc,
          };
          L.bindPatternTarget(el.name, value, isLet, out);
          return;
        }
        let value: IrExpr = {
          kind: "arrayGet",
          arr: srcRef(),
          index: { kind: "numLit", value: i, type: F64, loc },
          type: srcType.elem,
          loc,
        };
        // An array position may also sit PAST THE END — JS reads undefined
        // there and the default fires, where scriptc's plain array read
        // traps — so a defaulted position carries its own bounds test.
        if (el.initializer) {
          value = arrayPositionDefault(L, el, value, srcRef, i, srcType.elem, out);
        }
        L.bindPatternTarget(el.name, value, isLet, out);
      });
      return;
    }
    if (pattern.elements.length === 0) {
      // `var {} = e`, `for (const {} of ns)`: RequireObjectCoercible and
      // nothing else — a pure no-op past the source's own evaluation for
      // every statically non-nullish kind, record or not (the assignment
      // path's rule); possibly-nullish sources would throw in JS and keep
      // a fence.
      if (
        isUnitType(srcType) ||
        (srcType.kind === "union" && (L.unions.get(srcType.unionId)?.arms.some(isUnitType) ?? true))
      ) {
        L.unsupported(
          "SC1031",
          pattern,
          "empty-pattern destructuring from a possibly-nullish source (JS throws TypeError when it is null/undefined at runtime — narrow first)",
        );
      }
      return;
    }
    // A CHECKED-DYNAMIC source in a JavaScript file (`const { x } = anyValue`
    // — the Node-suite subscriber-payload idiom): each element is the
    // per-site dyn member read (dynKeyGet — Node's TypeError on a nullish
    // source, the undefined answer for absent members), with the JS
    // default applied exactly when the read answers undefined (lazily,
    // like a defaulted parameter). Bindings are dyn (the checker's `any`),
    // nested object patterns recurse through this same branch. TS files
    // keep the fence — annotations exist there.
    if (srcType.kind === "dyn" && isJsSourceFile(pattern.getSourceFile())) {
      for (const el of pattern.elements) {
        if (el.name === undefined) continue;
        const loc = locOf(el);
        if (el.dotDotDotToken) {
          // `{ mask: t, ...s }` (clack's prompt constructors, spinner's
          // options): the rest binds a FRESH object holding the source's
          // own enumerable members except the pattern's other names, in
          // the source's order — CopyDataProperties with its excluded
          // list (dyn.assignExcept never reads an excluded member). It
          // runs after the other elements' reads, as the rest element is
          // last; a nullish source has already thrown at the first of
          // those reads, so a pattern with no other element (whose own
          // RequireObjectCoercible would be the throw) keeps the fence.
          if (!L.sharedDynamic || L.engine) {
            L.unsupported(
              "SC1031",
              el,
              "rest elements over checked-dynamic sources (the remaining-fields object has no lowering yet)",
            );
          }
          const excluded: IrExpr[] = [];
          for (const sib of pattern.elements) {
            if (sib === el || sib.name === undefined || sib.dotDotDotToken) continue;
            const keyNode = sib.propertyName ?? (ts.isIdentifier(sib.name) ? sib.name : null);
            const folded = keyNode === null ? null : patternKeyNameOf(L, keyNode);
            if (folded === null) {
              L.unsupported("SC1031", el, "rest bindings beside computed keys (the consumed set is a runtime fact)");
            }
            excluded.push({ kind: "dynFrom", value: { kind: "strLit", value: folded, type: STRING, loc }, type: DYN, loc });
          }
          if (excluded.length === 0) {
            L.unsupported("SC1031", el, "object patterns holding only a rest element over checked-dynamic sources");
          }
          const value: IrExpr = {
            kind: "libCall",
            fn: "dyn.assignExcept",
            args: [
              { kind: "dynObjLit", fields: [], type: DYN, loc },
              srcRef(),
              { kind: "dynArrLit", elems: excluded, type: DYN, loc },
            ],
            type: DYN,
            loc,
          };
          L.bindPatternTarget(el.name, value, isLet, out);
          continue;
        }
        const prop = el.propertyName ?? el.name;
        const propName = ts.isIdentifier(prop) || ts.isComputedPropertyName(prop) || ts.isStringLiteralLike(prop) || ts.isNumericLiteral(prop)
          ? patternKeyNameOf(L, prop as ts.PropertyName)
          : null;
        if (propName === null) {
          L.unsupported("SC1031", el, "destructuring with computed keys that do not fold to one property name");
        }
        let value: IrExpr = {
          kind: "dynKeyGet",
          key: { kind: "strLit", value: propName, type: STRING, loc },
          value: srcRef(),
          type: DYN,
          loc,
        };
        if (el.initializer) {
          // The default fires exactly on the undefined read, evaluated
          // lazily (the ternary arm), like a defaulted dyn parameter.
          const readTmp = L.declareHiddenLocal("%destr", DYN);
          out.push({ kind: "varDecl", localId: readTmp.id, init: value, loc });
          const readRef: IrExpr = { kind: "varRef", localId: readTmp.id, type: DYN, loc };
          value = {
            kind: "ternary",
            cond: { kind: "dynTest", test: "undefined", value: readRef, type: BOOL, loc },
            then: L.coerceInto(el.initializer, L.lowerExpr(el.initializer), DYN),
            else_: readRef,
            type: DYN,
            loc,
          };
        }
        L.bindPatternTarget(el.name, value, isLet, out);
      }
      return;
    }
    // A CLASS-INSTANCE source (`const { previous, next } = path` —
    // the path-walker idiom): the desugar IS JS's — one member read
    // per element, left to right, at the element's pattern position:
    // declared fields read their slots and accessor properties call
    // their getters through the same fieldGetExpr dispatch as dotted
    // reads (base-chain accessors and setter-only rejections resolve
    // identically). Rest elements, methods, and names no class on the
    // chain declares keep named fences (a detached method would lose its
    // receiver silently; JS binds the prototype function).
    if (srcType.kind === "object") {
      const info = L.classes.get(srcType.className);
      if (!info) L.flushDeferredClass(srcType.className);
      if (info) {
        for (const el of pattern.elements) {
          if (el.name === undefined) continue;
          const loc = locOf(el);
          if (el.dotDotDotToken) {
            // `{ a, ...rest }` over a class instance: the remaining
            // instance FIELDS pack fresh (classInstanceRestValue — JS's
            // CopyDataProperties copies own enumerable properties, which
            // for a class instance are exactly the fields).
            const consumed = new Set<string>();
            for (const sib of pattern.elements) {
              if (sib === el || sib.name === undefined || sib.dotDotDotToken) continue;
              const keyNode = sib.propertyName ?? (ts.isIdentifier(sib.name) ? sib.name : null);
              if (keyNode === null) continue; // defensive: a pattern target always carries a propertyName
              const folded = patternKeyNameOf(L, keyNode);
              if (folded === null) {
                L.unsupported("SC1031", el, "rest bindings beside computed keys (the consumed set is a runtime fact)");
              }
              consumed.add(folded);
            }
            L.bindPatternTarget(
              el.name,
              classInstanceRestValue(L, el, srcRef, srcType, info, consumed, patternBindingType(L, el.name)),
              isLet,
              out,
            );
            continue;
          }
          const prop = el.propertyName ?? el.name;
          const propName = ts.isIdentifier(prop) || ts.isComputedPropertyName(prop) || ts.isStringLiteralLike(prop) || ts.isNumericLiteral(prop)
            ? patternKeyNameOf(L, prop as ts.PropertyName)
            : null;
          if (propName === null) {
            L.unsupported("SC1031", el, "destructuring with computed keys that do not fold to one property name");
          }
          const fieldType = info.fields.get(propName);
          const getF = fieldType === undefined ? L.findMethodOn(info, `get:${propName}`) : null;
          const setF = fieldType === undefined ? L.findMethodOn(info, `set:${propName}`) : null;
          let value: IrExpr;
          if (fieldType !== undefined) {
            value = L.fieldGetExpr(
              { container: "class", obj: srcRef(), className: srcType.className, field: propName, fieldType },
              loc,
              el,
            );
          } else if (getF || setF) {
            value = L.fieldGetExpr(
              {
                container: "accessor",
                obj: srcRef(),
                className: srcType.className,
                field: propName,
                fieldType: getF ? getF.sig.ret : setF!.sig.params[0]!.type,
              },
              loc,
              el,
            );
            // A defaulted GETTER result lands in a hidden temp first: the
            // default's ternary mentions its operand twice (test + present
            // arm), and JS calls the getter once per element.
            if (el.initializer) {
              const got = L.declareHiddenLocal("%dget", value.type);
              out.push({ kind: "varDecl", localId: got.id, init: value, loc });
              value = { kind: "varRef", localId: got.id, type: value.type, loc };
            }
          } else {
            L.unsupported(
              "SC1031",
              el,
              L.findMethodOn(info, propName)
                ? `destructuring the method '${propName}' (a detached method loses its receiver — call it through the instance)`
                : `destructuring the property '${propName}' the class '${info.def.jsName ?? info.def.name}' does not declare`,
            );
          }
          if (el.initializer) value = applyBindingDefault(L, el, value);
          L.bindPatternTarget(el.name, value, isLet, out);
        }
        return;
      }
    }
    // A STRING source under an OBJECT pattern (`const { length } = str`):
    // JS reads through the wrapper object, whose one own DATA property is
    // `length` — the strLen intrinsic, exact, renames and (dead) defaults
    // included (length always exists and is never undefined, so a default
    // never evaluates — JS's rule). Everything else on the wrapper is a
    // prototype METHOD (detached, it loses its receiver) or absent (the
    // read is undefined, which the binding's type cannot hold) — named
    // fences either way; rest packs the wrapper's own INDICES (JS's
    // CopyDataProperties copies one property per code UNIT) and fences
    // naming that. Callers vetted the source as a checker-typed string —
    // builtin identity tokens fence before reaching here.
    if (srcType.kind === "string") {
      for (const el of pattern.elements) {
        if (el.name === undefined) continue;
        const loc = locOf(el);
        if (el.dotDotDotToken) {
          L.unsupported(
            "SC1031",
            el,
            "rest bindings over string sources (JS packs the wrapper's per-code-unit indices — split with [...s] instead)",
          );
        }
        const prop = el.propertyName ?? el.name;
        const propName = ts.isIdentifier(prop) || ts.isComputedPropertyName(prop) || ts.isStringLiteralLike(prop) || ts.isNumericLiteral(prop)
          ? patternKeyNameOf(L, prop as ts.PropertyName)
          : null;
        if (propName === null) {
          L.unsupported("SC1031", el, "destructuring with computed keys that do not fold to one property name");
        }
        if (propName !== "length") {
          L.unsupported(
            "SC1031",
            el,
            Object.hasOwn(STR_METHODS, propName)
              ? `destructuring the method '${propName}' of a string (a detached method loses its receiver — call it through the value)`
              : `destructuring the property '${propName}' strings do not carry as data ('length' is the one own data property)`,
          );
        }
        let value: IrExpr = { kind: "strIntrinsic", method: "length", receiver: srcRef(), args: [], type: F64, loc };
        if (el.initializer) value = applyBindingDefault(L, el, value);
        L.bindPatternTarget(el.name, value, isLet, out);
      }
      return;
    }
    // An ARRAY source under an OBJECT pattern (`const { length } = arr`):
    // `length` is an own data property, read once at the destructure (the
    // arrIntrinsic — exact, renames and dead defaults included, the string
    // rule above). Index keys read holes/out-of-range slots as undefined,
    // methods detach from their receiver, and rest copies every index —
    // each a named fence.
    if (srcType.kind === "array") {
      for (const el of pattern.elements) {
        if (el.name === undefined) continue;
        if (el.dotDotDotToken) {
          L.unsupported("SC1031", el, "rest bindings over array sources under an object pattern (JS copies every index — use [...arr])");
        }
        const prop = el.propertyName ?? el.name;
        const propName = ts.isIdentifier(prop) || ts.isComputedPropertyName(prop) || ts.isStringLiteralLike(prop) || ts.isNumericLiteral(prop)
          ? patternKeyNameOf(L, prop as ts.PropertyName)
          : null;
        if (propName === null) {
          L.unsupported("SC1031", el, "destructuring with computed keys that do not fold to one property name");
        }
        if (propName !== "length") {
          L.unsupported(
            "SC1031",
            el,
            /^(0|[1-9][0-9]*)$/.test(propName)
              ? `destructuring the index '${propName}' of an array under an object pattern (a missing slot reads undefined — use an array pattern: const [a] = arr)`
              : `destructuring the member '${propName}' of an array ('length' is the one member an object pattern lowers — a method detaches from its receiver)`,
          );
        }
        let value: IrExpr = { kind: "arrIntrinsic", method: "length", receiver: srcRef(), args: [], type: F64, loc: locOf(el) };
        if (el.initializer) value = applyBindingDefault(L, el, value);
        L.bindPatternTarget(el.name, value, isLet, out);
      }
      return;
    }
    if (srcType.kind !== "record") {
      L.unsupported(
        "SC1031",
        pattern,
        srcType.kind === "object"
          ? "object destructuring of class instances (read the fields directly — accessors make the desugar observable)"
          : `object destructuring of non-record values (the source is ${srcType.kind}-typed)`,
      );
    }
    const shape = L.shapes.get(srcType.shapeId);
    if (!shape) throw new Error(`lowerer bug: destructuring unknown shape ${srcType.shapeId}`);
    for (const el of pattern.elements) {
      if (el.name === undefined) continue; // 7 spells elisions as nameless elements
      // `{ a, ...rest }`: the rest binds a FRESH record of the unconsumed
      // fields (JS's CopyDataProperties makes a fresh object too, own
      // enumerable values copied at destructure time), the checker's own
      // rest type naming exactly which fields remain.
      if (el.dotDotDotToken) {
        L.bindPatternTarget(el.name, objectRestValue(L, el, srcRef, srcType, shape), isLet, out);
        continue;
      }
      const prop = el.propertyName ?? el.name;
      // Identifier keys spell themselves; string/numeric-literal and
      // FOLDABLE computed keys (`{ [k]: v }` where k's checker type
      // spells one property name — pure expressions only) resolve to the
      // same static field name tsc late-bound. Runtime-valued keys fence.
      const propName = ts.isIdentifier(prop) || ts.isComputedPropertyName(prop) || ts.isStringLiteralLike(prop) || ts.isNumericLiteral(prop)
        ? patternKeyNameOf(L, prop as ts.PropertyName)
        : null;
      if (propName === null) {
        L.unsupported("SC1031", el, "destructuring with computed keys that do not fold to one property name");
      }
      // An ACCESSOR property (%get:/%set: closure slots): the element's
      // read IS a getter call — once, at the element's pattern position
      // (JS reads destructured properties left to right). A setter-only
      // property keeps the read fence (Node binds undefined, which the
      // property's type cannot hold).
      const getSlotT = shape.fields.find((f) => f.name === `%get:${propName}`)?.type;
      if (getSlotT !== undefined || shape.fields.some((f) => f.name === `%set:${propName}`)) {
        if (getSlotT?.kind !== "func") {
          L.unsupported(
            "SC1031",
            el,
            `destructuring the setter-only property '${propName}' (Node would bind undefined)`,
          );
        }
        const loc = locOf(el);
        const closure: IrExpr = { kind: "recordGet", obj: srcRef(), shapeId: srcType.shapeId, field: `%get:${propName}`, type: getSlotT, loc };
        // The getter call IS the element's read; a default applies to its
        // RESULT exactly like a data field's (undefined-arm test, lazy).
        // The result lands in a hidden temp first: the default's ternary
        // mentions its operand twice (test + present arm), and the getter
        // must run ONCE (JS calls it once per element).
        let accessorValue: IrExpr = { kind: "callValue", callee: closure, args: [], type: getSlotT.ret, loc };
        if (el.initializer) {
          const got = L.declareHiddenLocal("%dget", accessorValue.type);
          out.push({ kind: "varDecl", localId: got.id, init: accessorValue, loc });
          accessorValue = applyBindingDefault(L, el, { kind: "varRef", localId: got.id, type: accessorValue.type, loc });
        }
        L.bindPatternTarget(el.name, accessorValue, isLet, out);
        continue;
      }
      const fieldType = shape.fields.find((f) => f.name === propName)?.type;
      if (!fieldType && shape.indexValue !== undefined && !shape.tuple) {
        // An UNDECLARED key of an INDEX-SIGNATURE shape (`const { m, n, p }
        // = ....groups` over `{ [key: string]: string }` — the groups
        // record, `Record<string, T>` tables generally): the overflow-map
        // read, exactly the dot access's recordKeyGet — a missing key
        // traps when the value type carries no undefined arm (the checker
        // claimed V), or binds the undefined arm (where a default applies
        // like any field's).
        const loc = locOf(el);
        let value: IrExpr = {
          kind: "recordKeyGet",
          obj: srcRef(),
          shapeId: srcType.shapeId,
          key: { kind: "strLit", value: propName, type: STRING, loc },
          overflowOnly: true,
          type: shape.indexValue,
          loc,
        };
        if (el.initializer) value = applyBindingDefault(L, el, value);
        L.bindPatternTarget(el.name, value, isLet, out);
        continue;
      }
      if (!fieldType) {
        // The pattern names a field the source SHAPE does not carry —
        // `for (let {x = 1} of [{}])` (signature 08): tsc types the binding
        // from the DEFAULT, and under JS the read is always undefined, so
        // the default IS the binding when one exists (nested patterns
        // destructure it). Without a default there is no value these
        // bindings' types can hold — a named fence, never a lowerer-bug
        // throw.
        if (el.initializer) {
          const bodyT = patternBindingType(L, el.name);
          if (bodyT && bodyT.kind !== "void") {
            L.bindPatternTarget(el.name, L.lowerExprExpecting(el.initializer, bodyT), isLet, out);
            continue;
          }
        }
        L.unsupported(
          "SC1031",
          el,
          `destructuring the field '${propName}' the source's shape does not carry`,
        );
      }
      const loc = locOf(el);
      let value: IrExpr = {
        kind: "recordGet",
        obj: srcRef(),
        shapeId: srcType.shapeId,
        field: propName,
        type: fieldType,
        loc,
      };
      // `{ tld = "localhost" }`: the element default applies exactly when
      // the field holds the undefined arm — the same undefined test and
      // narrow/retag as a defaulted parameter's prologue (declareParams).
      // The default evaluates LAZILY (ternary arm), in element order, so
      // it may reference names bound by EARLIER elements (`{ tld =
      // "localhost", tlds = [tld] }` — JS's left-to-right rule; the
      // earlier locals are already declared). A default on a field with
      // no undefined arm is dead code and never evaluates, exactly JS.
      // Nested-pattern targets take the same defaulted value and
      // destructure it (bindPatternTarget recurses).
      if (el.initializer) value = applyBindingDefault(L, el, value);
      L.bindPatternTarget(el.name, value, isLet, out);
    }
  }
