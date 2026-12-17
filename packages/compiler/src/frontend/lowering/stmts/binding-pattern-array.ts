/* The array-pattern arm of lowerBindingPattern: one array binding
 * pattern level, dispatched on the source's IR type (tuple records, class
 * iterables, strings, checked-dynamic values, typed arrays, arrays). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { ClassIteratorInfo } from "../classes/iterators.js";
import { BOOL, DYN, F64, IrExpr, IrRecordShape, IrStmt, IrType, JSVAL, STRING, SrcLoc, arrayOf } from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { strCharsCall } from "../containers/array-from.js";
import { mayHoldSlotUndef } from "../exprs/undef-values.js";
import { tupleRestValue, applyBindingDefault, arrayPositionDefault } from "./binding-defaults.js";
import { patternBindingType } from "./destructure-common.js";
import { dynamicWalkMayClose } from "../class-view-iter.js";
import { lowerPatternWalk } from "./dynamic-walk.js";

/** One ARRAY pattern level: the not-iterable guard, then the arm for the
 * source's IR type. Each arm emits a declaration (or global assignment)
 * per bound name into `out`, recursing through hidden temps for nested
 * patterns; the arms are exhaustive and exclusive, so the first that
 * matches lowers the whole level. */
export function lowerArrayBindingPattern(
  L: Lowerer,
  pattern: ts.ArrayBindingPattern,
  srcRef: () => IrExpr,
  srcType: IrType,
  isLet: boolean,
  out: IrStmt[],
  dynSpell?: string,
): void {
  emitNotIterableGuard(pattern, srcRef, srcType, out, dynSpell);
  const tupleShape =
    srcType.kind === "record" ? L.shapes.get(srcType.shapeId) : undefined;
  if (srcType.kind === "record" && tupleShape?.tuple) {
    lowerTuplePositions(L, pattern, srcRef, srcType, tupleShape, isLet, out);
    return;
  }
  const citPat = L.classIteratorOf(srcType);
  if (citPat) {
    lowerClassIterablePositions(L, pattern, srcRef, citPat, isLet, out);
    return;
  }
  if (srcType.kind === "string") {
    lowerStringPositions(L, pattern, srcRef, isLet, out);
    return;
  }
  if (srcType.kind === "dyn") {
    lowerDynPositions(L, pattern, srcRef, isLet, out, dynSpell);
    return;
  }
  if (srcType.kind === "bytes") {
    lowerBytesPositions(L, pattern, srcRef, isLet, out);
    return;
  }
  if (srcType.kind !== "array") {
    L.unsupported(
      "SC1031",
      pattern,
      `array destructuring of non-array values (the source is ${srcType.kind}-typed)`,
    );
  }
  lowerArrayPositions(L, pattern, srcRef, srcType, isLet, out);
}

/**
 * Unit U (SEMANTICS.md S119 (a)): a string or array source holding
 * its slot's undefined is not iterable — V8's destructuring TypeError
 * (the identifier's spelling, else the runtime-kind wording) before
 * any position binds.
 */
function emitNotIterableGuard(
  pattern: ts.ArrayBindingPattern,
  srcRef: () => IrExpr,
  srcType: IrType,
  out: IrStmt[],
  dynSpell: string | undefined,
): void {
  if ((srcType.kind === "string" || srcType.kind === "array") && mayHoldSlotUndef(srcRef())) {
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
}

/**
 * Tuple sources: each position is a field read of the tuple's record
 * shape — the positional twin of object destructuring (lowerRecordMembers).
 */
function lowerTuplePositions(
  L: Lowerer,
  pattern: ts.ArrayBindingPattern,
  srcRef: () => IrExpr,
  srcType: IrType & { kind: "record" },
  tupleShape: IrRecordShape,
  isLet: boolean,
  out: IrStmt[],
): void {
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
}

/**
 * Class iterables (`var [a, b] = new SymbolIterator`): one protocol
 * step per pattern position, in order — holes consume a step too,
 * exactly JS. The value field binds WITHOUT a done test: a position
 * past a TERMINATING iterator's end binds the final result's value
 * where Node binds undefined (numbered divergence — the corpus
 * shape, `done: false` self-iterators, never terminates).
 */
function lowerClassIterablePositions(
  L: Lowerer,
  pattern: ts.ArrayBindingPattern,
  srcRef: () => IrExpr,
  citPat: ClassIteratorInfo,
  isLet: boolean,
  out: IrStmt[],
): void {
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
}

/**
 * STRING sources (`const [a, b] = str`): array destructuring walks
 * the STRING ITERATOR — code points, astral characters whole —
 * which is Array.from(string)'s own machinery (%str.chars), so the
 * source splits once into a hidden chars array and the pattern
 * lowers as an array pattern over string[]. Positions, holes,
 * defaults (with the bounds test), rest (the remaining code points
 * pack fresh — JS's surplus packing builds a new array too), and
 * nested patterns all ride the array machinery (lowerArrayPositions) — which also
 * means a position past the LAST code point inherits the array
 * divergence (the read traps where JS binds undefined; a DEFAULTED
 * position carries its bounds test and fires exactly there).
 * Callers vetted the source as a checker-typed string: builtin
 * identity tokens (IR strings the checker types otherwise) fence
 * before reaching here.
 */
function lowerStringPositions(
  L: Lowerer,
  pattern: ts.ArrayBindingPattern,
  srcRef: () => IrExpr,
  isLet: boolean,
  out: IrStmt[],
): void {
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
}

/**
 * DYN sources (`const [a, b] = d` over a dyn value, `([_, code]) =>`
 * params destructuring dyn callback arguments — the suite harness's
 * _expectWarning shapes): the source packs ONCE through the spread
 * walk (dyn.iterPack — arrays element-by-element, strings by code
 * point, bytes by byte; every other kind throws V8's destructuring
 * TypeError, the compile-time spelling when the source has one),
 * then positions bind the pack's index keys as dyn values — reads
 * past the end bind undefined, exactly JS. Defaults fire on the checked-dynamic tree
 * undefined (JS's rule); a rest element binds the pack's tail (its
 * slice, a fresh array). In a program with an iterable class the source
 * may be an instance of one, and each position steps its iterator instead
 * (lowerPatternWalk).
 */
function lowerDynPositions(
  L: Lowerer,
  pattern: ts.ArrayBindingPattern,
  srcRef: () => IrExpr,
  isLet: boolean,
  out: IrStmt[],
  dynSpell: string | undefined,
): void {
  const loc = locOf(pattern);
  if (dynamicWalkMayClose(L)) {
    const quiet = pattern.elements.every((el) => ts.isOmittedExpression(el) || el.name === undefined || (ts.isIdentifier(el.name) && el.initializer === undefined));
    lowerPatternWalk(L, srcRef(), dynSpell ?? "", quiet, out, loc, (walk, into) => {
      pattern.elements.forEach((el, i) => {
        const elLoc = locOf(el);
        if (!ts.isOmittedExpression(el) && el.dotDotDotToken) {
          if (el.initializer) L.unsupported("SC1031", el, "defaults on rest elements"); // tsc rejects; defensive
          L.bindPatternTarget(el.name!, walk.rest(i, into, elLoc), isLet, into);
          return;
        }
        const read = walk.step(i, into, elLoc);
        if (ts.isOmittedExpression(el) || el.name === undefined) return; // a hole takes its step
        const value = el.initializer ? dynPositionDefault(L, el.initializer, () => read, elLoc) : read;
        // An object pattern in a TypeScript source reads the element as the
        // island value (its checked-dynamic form has no lowering there).
        const asIsland = ts.isObjectBindingPattern(el.name) && L.sharedDynamic && !isJsSourceFile(pattern.getSourceFile());
        L.bindPatternTarget(el.name, asIsland ? { kind: "jsMarshal", value, type: JSVAL, loc: elLoc } : value, isLet, into);
      });
    });
    return;
  }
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
      value = dynPositionDefault(L, el.initializer, () => ({ kind: "varRef", localId: rl.id, type: DYN, loc: elLoc }), elLoc);
    }
    L.bindPatternTarget(el.name, value, isLet, out);
  });
}

/** A dynamic position's value with its default: taken exactly when the
 * value is undefined. */
function dynPositionDefault(L: Lowerer, initializer: ts.Expression, ref: () => IrExpr, loc: SrcLoc): IrExpr {
  const dflt = L.coerceToExpected(L.lowerExpr(initializer), DYN);
  if (dflt.type.kind !== "dyn") {
    L.unsupported(
      "SC1031",
      initializer,
      `defaults of '${L.fmt(dflt.type)}' type over checked-dynamic sources (the value cannot convert into the checked-dynamic tree)`,
    );
  }
  return {
    kind: "ternary",
    cond: { kind: "dynTest", test: "undefined", value: ref(), type: BOOL, loc },
    then: dflt,
    else_: ref(),
    type: DYN,
    loc,
  };
}

/**
 * Represented typed arrays are dense numeric iterables. Destructuring
 * reads their elements in index order; a rest binding drains to a
 * fresh number[] (never another typed array), exactly the iterator
 * protocol's Array accumulation.
 */
function lowerBytesPositions(
  L: Lowerer,
  pattern: ts.ArrayBindingPattern,
  srcRef: () => IrExpr,
  isLet: boolean,
  out: IrStmt[],
): void {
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
}

/** ARRAY sources: each position is an indexed read of the array, a rest
 * element its fresh tail copy. */
function lowerArrayPositions(
  L: Lowerer,
  pattern: ts.ArrayBindingPattern,
  srcRef: () => IrExpr,
  srcType: IrType & { kind: "array" },
  isLet: boolean,
  out: IrStmt[],
): void {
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
}
