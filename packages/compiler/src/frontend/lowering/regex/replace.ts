/* Board #301's regex lowering: FUNCTION replacers — `s.replace(re, fn)`,
 * `s.replaceAll(re, fn)` and the string-pattern forms: the regex forms
 * collect every match first (Symbol.replace's own order — the `collect`
 * intrinsic) and call the replacer over the rows afterwards, so the
 * replacer never runs while the matcher is mid-match; the string forms
 * collect occurrences the same way (`strCollect`). Also string-pattern
 * `replace` / `replaceAll` with a replacement template (the
 * `strReplace` / `strReplaceAll` intrinsics — GetSubstitution). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  F64,
  IrExpr,
  IrFunction,
  IrLocal,
  IrStmt,
  IrType,
  REGEX,
  STRING,
  SrcLoc,
  UNDEFINED_T,
  arrayOf,
  typeKey,
} from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { afterArgs } from "../exprs/operands.js";
import { holdOperands } from "../exprs/operand-hold.js";
import { lowerGroupsProjection } from "../exprs/regex-groups.js";
import { isUndefExpr, mayHoldSlotUndef, undefinedAsText } from "../exprs/undef-values.js";
import { bodyReadsArguments } from "../calls/lambdas.js";
import { NUMS, unparen, strLit, num, ref, bin, helperName } from "./ir-helpers.js";
import { type RegexShape, staticRegexShape } from "./static-facts.js";

/** `string | undefined` as a checker type — String.prototype.at's return,
 * the one lib signature that spells it — or null if the lib lacks it. */
function stringOrUndefinedType(L: Lowerer): ts.Type | null {
  const at = L.checker.getPropertyOfType(L.checker.getStringType(), "at");
  if (!at) return null;
  const sigs = L.checker.getCallSignatures(L.checker.getTypeOfSymbol(at));
  for (const sig of sigs) {
    const t = L.checker.getReturnTypeOfSignature(sig);
    const ir = L.mapTypeOf(t);
    if (ir?.kind !== "union") continue;
    const arms = L.unions.get(ir.unionId)?.arms ?? [];
    if (arms.length === 2 && arms.some((a) => a.kind === "string") && arms.some((a) => a.kind === "undefinedT")) return t;
  }
  return null;
}

/* ── replace / replaceAll ─────────────────────────────────────────────── */

/** `s.replace(pat, rep)` / `s.replaceAll(pat, rep)` with a STRING pattern,
 * or with a FUNCTION replacement (either pattern kind). Null when the
 * shape is the plain regex-with-template form (lowerRegexMethodCall's own
 * path) or not a replace at all. */
export function lowerReplaceCall(L: Lowerer, call: ts.CallExpression, access: ts.PropertyAccessExpression,
  lowerReceiver: () => IrExpr): IrExpr | null {
  const isAll = access.name.text === "replaceAll";
  if (call.arguments.length !== 2) return null;
  const [patNode, repNode] = [call.arguments[0]!, call.arguments[1]!];
  const patT = L.mapTypeOf(L.typeOf(patNode));
  const isRegex = patT?.kind === "regex";
  if (!isRegex && patT?.kind !== "string") return null;
  const repT = L.typeOf(repNode);
  const isFn = L.checker.getCallSignatures(L.checker.getNonNullableType(repT)).length > 0;
  if (!isFn) {
    if (isRegex) return null; // the template form — lowerRegexMethodCall
    if (L.mapTypeOf(repT)?.kind !== "string") return null;
    const loc = locOf(call);
    const receiver = lowerReceiver();
    // GH #104 (SEMANTICS.md S119): a pattern or replacement holding
    // undefined is the text "undefined" (ToString).
    const pat = undefinedAsText(L.lowerExpr(patNode), loc);
    const rep = undefinedAsText(L.lowerExpr(repNode), loc);
    return { kind: "regexIntrinsic", method: isAll ? "strReplaceAll" : "strReplace", receiver, args: [pat, rep], type: STRING, loc };
  }
  return lowerFunctionReplace(L, call, isRegex, isAll, lowerReceiver);
}

type Role = "match" | "capture" | "offset" | "input" | "groups" | "extra";

function lowerFunctionReplace(L: Lowerer, call: ts.CallExpression, isRegex: boolean, isAll: boolean,
  lowerReceiver: () => IrExpr): IrExpr {
  const loc = locOf(call);
  const patNode = call.arguments[0]!;
  const fnNode = call.arguments[1]!;
  const fnExpr = unparen(fnNode);
  // The argument list Node passes: (match, ...captures, offset, string,
  // groups?) — a regex's captures known at compile time, or none for a
  // string pattern.
  let shape: RegexShape | null = { count: 1, groups: [], always: [true] };
  if (isRegex) shape = staticRegexShape(L, patNode);
  const roleOf = (j: number): Role | null => {
    if (j === 0) return "match";
    if (shape === null) return null;
    if (j < shape.count) return "capture";
    if (j === shape.count) return "offset";
    if (j === shape.count + 1) return "input";
    if (j === shape.count + 2 && shape.groups.length > 0) return "groups";
    return "extra";
  };
  // A replacer reading `arguments` sees every argument Node passes; the
  // call through the replacer's own signature cannot carry them.
  {
    let decl: ts.Node | undefined = fnExpr;
    if (ts.isIdentifier(fnExpr)) {
      const sym = L.resolveValueSymbol(fnExpr);
      decl = sym ? L.checker.valueDeclarationOf(sym) : undefined;
      if (decl && ts.isVariableDeclaration(decl) && decl.initializer) decl = unparen(decl.initializer);
    }
    if (decl && (ts.isFunctionExpression(decl) || ts.isFunctionDeclaration(decl)) && bodyReadsArguments(decl)) {
      L.unsupported(
        "SC1120",
        fnNode,
        "a function replacer that reads `arguments` (Node passes match, captures, offset, string and groups — declare them as parameters)",
      );
    }
  }
  // Evaluation order: receiver, pattern, replacer.
  const receiver = lowerReceiver();
  const pat = L.lowerExpr(patNode);
  let fn: IrExpr;
  if (ts.isArrowFunction(fnExpr) || ts.isFunctionExpression(fnExpr)) {
    // Implicit-any parameters (`(_, c) => c.toUpperCase()`) bind to the
    // types of the arguments Node passes; the ABI returns string.
    // A capture that can fail to participate binds to `string |
    // undefined` (Node passes undefined), one that always does to
    // `string`; a parameter past Node's arguments is undefined.
    const bindings = new Map<ts.Symbol, ts.Type>(L.implicitParamTypes ?? []);
    const strOrUndef = stringOrUndefinedType(L);
    fnExpr.parameters.forEach((p, j) => {
      if (p.type !== undefined || !ts.isIdentifier(p.name) || p.dotDotDotToken) return;
      const sym = L.checker.getSymbolAtLocation(p.name);
      if (!sym || !(L.checker.getTypeAtLocation(p.name).flags & ts.TypeFlags.Any)) return;
      const role = roleOf(j);
      if (role === "match" || role === "input") bindings.set(sym, L.checker.getStringType());
      else if (role === "capture") {
        if (shape!.always[j] === true) bindings.set(sym, L.checker.getStringType());
        else if (strOrUndef !== null) bindings.set(sym, strOrUndef);
        else L.unsupported("SC1120", p, "an unannotated capture parameter that can be undefined (annotate it `string | undefined`)");
      } else if (role === "extra" && strOrUndef !== null) bindings.set(sym, strOrUndef);
      else if (role === "offset") bindings.set(sym, L.checker.getNumberType());
      else if (role === "groups") {
        L.unsupported(
          "SC1120",
          p,
          "an unannotated groups parameter of a function replacer (annotate it: `groups: { [name: string]: string | undefined }`)",
        );
      }
    });
    const prev = L.implicitParamTypes;
    L.implicitParamTypes = bindings.size > 0 ? bindings : prev;
    L.lambdaRetOverrides.set(fnExpr, STRING);
    try {
      fn = L.lowerExpr(fnNode);
    } finally {
      L.implicitParamTypes = prev;
      L.lambdaRetOverrides.delete(fnExpr);
    }
  } else {
    fn = L.lowerExpr(fnNode);
  }
  const fnT = fn.type;
  if (fnT.kind !== "func" || fnT.rest) {
    L.unsupported("SC1120", fnNode, "a function replacement value of this type (pass a function with plain parameters)");
  }
  if (fnT.params.length > 1 && shape === null) {
    L.unsupported(
      "SC1120",
      fnNode,
      "a function replacer with capture or offset parameters over a regex whose captures are not known at compile time (use a regex literal, or a const bound to one)",
    );
  }
  const key = `fnReplace:${isRegex ? "re" : "str"}:${isAll}:${typeKey(fnT)}:${shape?.count ?? "?"}:${shape?.groups.map((g) => `${g.name}=${g.index}`).join(",") ?? ""}`;
  const name = helperName(L, key, (fname) => buildReplaceHelper(L, fname, fnNode, fnT, isRegex, isAll, shape, roleOf, loc));
  // GH #104 (SEMANTICS.md S119): a replacer slot holding undefined is not
  // callable, so Node replaces with its ToString, "undefined".
  if (fn.kind !== "closure" && mayHoldSlotUndef(fn)) {
    // Reading the replacer can change either the receiver or the pattern.
    const { stmts, values: [r, p, f] } = holdOperands(L, [receiver, pat, fn], "%replace", loc);
    const text: IrExpr = { kind: "strLit", value: "undefined", type: STRING, loc };
    const asText: IrExpr = isRegex
      ? { kind: "regexIntrinsic", method: isAll ? "replaceAll" : "replace", receiver: r!, args: [p!, text], type: STRING, loc }
      : { kind: "regexIntrinsic", method: isAll ? "strReplaceAll" : "strReplace", receiver: r!, args: [p!, text], type: STRING, loc };
    const asCall: IrExpr = { kind: "call", callee: name, args: [r!, p!, f!], type: STRING, loc };
    return afterArgs(stmts, { kind: "ternary", cond: isUndefExpr(f!, false, loc), then: asText, else_: asCall, type: STRING, loc }, loc);
  }
  return { kind: "call", callee: name, args: [receiver, pat, fn], type: STRING, loc };
}

/** The lifted `%regex.fnReplace.N(S, pattern, F)`: collect the matches,
 * then call F over each and splice. */
function buildReplaceHelper(
  L: Lowerer,
  fname: string,
  blame: ts.Node,
  fnT: IrType & { kind: "func" },
  isRegex: boolean,
  isAll: boolean,
  shape: RegexShape | null,
  roleOf: (j: number) => Role | null,
  loc: SrcLoc,
): IrFunction {
  const rowsT = arrayOf(arrayOf(STRING));
  const locals: IrLocal[] = [];
  const local = (id: string, type: IrType, mutable = true): IrExpr => {
    locals.push({ id, name: id.split(".")[0]!, type, mutable });
    return ref(id, type, loc);
  };
  const S = local("s.0", STRING, false);
  const P = local("p.0", isRegex ? REGEX : STRING, false);
  const F = local("f.0", fnT, false);
  const pos = local("pos.0", NUMS);
  const rows = local("rows.0", rowsT);
  const parts = local("parts.0", arrayOf(STRING));
  const i = local("i.0", F64);
  const n = local("n.0", F64);
  const row = local("row.0", arrayOf(STRING));
  const width = local("w.0", F64);
  const start = local("start.0", F64);
  const r = local("r.0", STRING);
  const decl = (e: IrExpr, init: IrExpr): IrStmt => ({ kind: "varDecl", localId: (e as { localId: string }).localId, init, loc });
  const assign = (e: IrExpr, value: IrExpr): IrStmt => ({ kind: "assign", localId: (e as { localId: string }).localId, value, loc });
  const push = (arr: IrExpr, v: IrExpr): IrStmt => ({ kind: "exprStmt", expr: { kind: "arrIntrinsic", method: "push", receiver: arr, args: [v], type: F64, loc }, loc });
  const len = (arr: IrExpr): IrExpr => ({ kind: "arrIntrinsic", method: "length", receiver: arr, args: [], type: F64, loc });
  const at = (arr: IrExpr, index: IrExpr, type: IrType): IrExpr => ({ kind: "arrayGet", arr, index, type, loc });
  // The collection (runtime): rows [match, ...captures, gap] per result —
  // [match, gap] for a string pattern — then a final [tail] row, and each
  // result's capture positions in `pos`. No slicing of S happens here, and
  // the replacer runs only after every match is collected.
  const method = isRegex ? (isAll ? "collectAll" : "collect") : isAll ? "strCollectAll" : "strCollect";
  const body: IrStmt[] = [
    decl(pos, { kind: "arrayLit", elems: [], type: NUMS, loc }),
    decl(rows, { kind: "regexIntrinsic", method, receiver: S, args: [P, pos], type: rowsT, loc }),
    decl(parts, { kind: "arrayLit", elems: [], type: arrayOf(STRING), loc }),
    decl(n, bin("-", len(rows), num(1, loc), loc)),
    decl(i, num(0, loc)),
  ];
  const base = (): IrExpr => bin("*", bin("*", i, num(2, loc), loc), width, loc);
  const loop: IrStmt[] = [
    decl(row, at(rows, i, arrayOf(STRING))),
    decl(width, bin("-", len(row), num(1, loc), loc)),
    decl(start, at(pos, base(), F64)),
  ];
  // The replacer's arguments, by its own parameter types.
  const args: IrExpr[] = fnT.params.map((pt, j) => {
    const role = roleOf(j);
    const undef = (): IrExpr => {
      const arms = pt.kind === "union" ? L.unions.get(pt.unionId)?.arms ?? [] : [];
      if (!arms.some((a) => a.kind === "undefinedT")) {
        L.unsupported(
          "SC1120",
          blame,
          `a function replacer parameter (#${j + 1}) that Node passes undefined to, typed '${L.fmt(pt)}' (declare it optional or '| undefined')`,
        );
      }
      return L.coerceInto(blame, { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc }, pt);
    };
    switch (role) {
      case "match":
        return L.coerceInto(blame, at(row, num(0, loc), STRING), pt);
      case "capture": {
        const cap = at(row, num(j, loc), STRING);
        // S064: a nonparticipating capture is the row's own slot — Node's
        // undefined on the WasmGC lanes, "" on c/llvm
        if (pt.kind === "string") return cap;
        const arms = pt.kind === "union" ? L.unions.get(pt.unionId)?.arms ?? [] : [];
        if (!arms.some((a) => a.kind === "undefinedT")) return L.coerceInto(blame, cap, pt);
        // `p?: string` / `string | undefined`: Node's undefined exactly
        const startJ = at(pos, bin("+", base(), num(2 * j, loc), loc), F64);
        return { kind: "ternary", cond: bin("<", startJ, num(0, loc), loc), then: undef(), else_: L.coerceInto(blame, cap, pt), type: pt, loc };
      }
      case "offset":
        return L.coerceInto(blame, start, pt);
      case "input":
        return L.coerceInto(blame, S, pt);
      case "groups": {
        // `{ [name: string]: string | undefined }`: Node's undefined for a
        // group that did not participate, exactly; a `string`-valued
        // annotation takes the row projection (undefined on the WasmGC
        // lanes, "" on c/llvm — S064).
        const def = pt.kind === "record" ? L.shapes.get(pt.shapeId) : undefined;
        const iv = def?.indexValue;
        const ivArms = iv?.kind === "union" ? L.unions.get(iv.unionId)?.arms ?? [] : [];
        if (def && def.fields.length === 0 && iv && ivArms.some((a) => a.kind === "undefinedT")) {
          const order: string[] = [];
          const idxs = new Map<string, number[]>();
          for (const g of shape!.groups) {
            const got = idxs.get(g.name);
            if (got) got.push(g.index);
            else {
              idxs.set(g.name, [g.index]);
              order.push(g.name);
            }
          }
          const fields = order.map((name) => {
            // the first participating occurrence (ES2025 duplicates)
            let v: IrExpr = L.coerceInto(blame, { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc }, iv);
            for (const idx of [...idxs.get(name)!].reverse()) {
              const startK = at(pos, bin("+", base(), num(2 * idx, loc), loc), F64);
              v = { kind: "ternary", cond: bin(">=", startK, num(0, loc), loc), then: L.coerceInto(blame, at(row, num(idx, loc), STRING), iv), else_: v, type: iv, loc };
            }
            return { name, value: v, overflow: true as const };
          });
          return { kind: "recordLit", fields, type: pt, loc };
        }
        return L.coerceInto(blame, lowerGroupsProjection(L, row, shape!.groups, loc), pt);
      }
      case "extra":
        return undef();
      default:
        throw new Error("unreachable: replacer role");
    }
  });
  // GH #104 (SEMANTICS.md S119): ToString of the replacer's result — undefined is the text "undefined".
  loop.push(decl(r, undefinedAsText(L.coerceInto(blame, { kind: "callValue", callee: F, args, type: fnT.ret, loc }, STRING), loc)));
  loop.push(push(parts, at(row, width, STRING))); // the gap before the match
  loop.push(push(parts, r));
  loop.push(assign(i, bin("+", i, num(1, loc), loc)));
  body.push({ kind: "while", cond: bin("<", i, n, loc), body: loop, loc });
  body.push(push(parts, at(at(rows, n, arrayOf(STRING)), num(0, loc), STRING))); // the tail
  body.push({ kind: "return", value: { kind: "arrIntrinsic", method: "join", receiver: parts, args: [strLit("", loc)], type: STRING, loc }, loc });
  return {
    name: fname,
    params: [
      { localId: "s.0", name: "s", type: STRING },
      { localId: "p.0", name: "p", type: isRegex ? REGEX : STRING },
      { localId: "f.0", name: "f", type: fnT },
    ],
    returnType: STRING,
    locals,
    body,
    loc,
  };
}
