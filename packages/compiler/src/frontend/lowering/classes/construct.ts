/* Construction helpers lowerNew delegates to: the builtin Error
 * message argument, `new` of a registered program class (and the
 * generic instantiation it names), and the WeakSet seed helper. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, DYN, F64, IrExpr, IrStmt, JSVAL, STRING, SrcLoc } from "../../../ir/nodes.js";
import { optionalArmOf, undefinedAsAbsent } from "../exprs/undef-values.js";
import { inheritsBuiltinStreamCtor } from "./builtin-bases.js";
import type { ClassInfo } from "./class-info.js";
import { fenceDecorationThrows } from "./decorators.js";
import { fenceUnknownU8Text } from "../u8-view-text.js";

/** `new C(args)` for a class declared in the program (imports resolve
   * through aliases, so cross-module classes construct too). */
  /** The single message argument of a builtin Error construction or
   * super() call: "" when omitted or explicitly undefined (Node's message
   * property default), the string otherwise. The lib signature's second
   * parameter (options/cause) has no lowering. */
  export function errorMessageArg(L: Lowerer, args: readonly ts.Expression[], loc: SrcLoc, blame: ts.Node): IrExpr {
    if (args.length > 1) {
      L.unsupported("SC1090", args[1] ?? blame, "Error constructor options ('cause')");
    }
    if (args.length === 0) return { kind: "strLit", value: "", type: STRING, loc };
    const value = L.lowerExpr(args[0]!);
    // GH #102 (SEMANTICS.md S119): a message slot holding undefined is an
    // absent message — `new Error(u).message` is "" — as is a `string |
    // undefined` message's undefined arm (GH #632).
    if (value.type.kind === "string" || optionalArmOf(L, value.type)?.kind === "string") {
      return undefinedAsAbsent(L, value, { kind: "strLit", value: "", type: STRING, loc });
    }
    if (value.kind === "unitLit" && value.unit === "undefined") {
      return { kind: "strLit", value: "", type: STRING, loc };
    }
    // Unit U2 (SEMANTICS.md S128): a message on the dynamic arm is Node's
    // `message === undefined ? "" : String(message)`.
    if (L.dynArmActive && (value.type.kind === "jsval" || value.type.kind === "dyn")) {
      // A byte view's text depends on its kind (S089 (b), u8-view-text.ts).
      fenceUnknownU8Text(L, args[0]!, "an Error message", "strict", value.type);
      const tmp = L.declareHiddenLocal("%errmsg", DYN);
      const ref = (): IrExpr => ({ kind: "varRef", localId: tmp.id, type: DYN, loc });
      return {
        kind: "seqExpr",
        stmts: [{ kind: "varDecl", localId: tmp.id, init: value.type.kind === "dyn" ? value : { kind: "dynFromJsval", value, type: DYN, loc }, loc }],
        result: {
          kind: "ternary",
          cond: { kind: "dynTest", test: "undefined", value: ref(), type: BOOL, loc },
          then: { kind: "strLit", value: "", type: STRING, loc },
          else_: { kind: "libCall", fn: "dyn.toStringCoerce", args: [ref()], type: STRING, loc },
          type: STRING,
          loc,
        },
        type: STRING,
        loc,
      };
    }
    L.unsupported(
      "SC1090",
      args[0]!,
      `Error messages of type '${L.fmt(value.type)}' (the message must be a string)`,
    );
  }

/** `new C(...)` of a registered PROGRAM class — the shared tail of the
 * identifier and namespace-qualified construction forms. */
/** `new Box(1)` / `new Box<string>("s")` — construction of a GENERIC
 * class resolves to the INSTANTIATION the expression's checker type names
 * (inference and explicit type arguments both land there; defaults apply).
 * The identity function for ordinary classes. */
function genericNewTarget(L: Lowerer, expr: ts.NewExpression, info: ClassInfo): ClassInfo {
  if (!info.generic) return info;
  const t = L.typeOf(expr);
  const mapped = L.mapTypeOf(t);
  const instInfo = mapped?.kind === "object" ? L.classes.get(mapped.className) : undefined;
  // Unmappable type arguments (or a poisoned instantiation): the site
  // reports the type it cannot compile — the instantiation's own
  // diagnostic (context-tagged) already told the deeper story.
  if (!instInfo || instInfo.generic) L.badType(expr, t);
  return instInfo;
}

export function lowerProgramClassNew(L: Lowerer, expr: ts.NewExpression, info0: ClassInfo, loc: SrcLoc): IrExpr {
  const info = genericNewTarget(L, expr, info0);
  fenceDecorationThrows(L, info, expr);
  L.noteEdge(`%${info.def.name}.constructor`);
  // A ctor-less chain into an EventEmitter base inherits `new C()` —
  // zero arguments (the options bag fences, like the super() form).
  // Stream subclasses come first: their chain roots at the emitter
  // too, but the message should name the stream story.
  if (inheritsBuiltinStreamCtor(L, info) && (expr.arguments ?? []).length > 0) {
    L.noLowering(
      `new ${info.def.name.replace(/^%/, "")} with arguments through an inherited stream constructor`,
      expr.arguments![0]!,
      "declare a constructor that passes an inline options object to super(...)",
    );
  }
  if (L.inheritsBuiltinEmitterCtor(info) && (expr.arguments ?? []).length > 0) {
    L.unsupported("SC1090", expr.arguments![0]!, "EventEmitter constructor options ('captureRejections')");
  }
  // A ctor-less chain into a builtin error base inherits `new
  // C(message?)` — completed by the error rule (one plain string),
  // not the general ABI completion.
  const args = L.inheritsBuiltinErrorCtor(info)
    ? [L.errorMessageArg(expr.arguments ?? [], loc, expr)]
    : L.completeArgs(expr.arguments ?? [], info.ctorParams, loc, expr);
  return {
    kind: "new",
    className: info.def.name,
    args,
    type: { kind: "object", className: info.def.name },
    loc,
  };
}

/** `%weakset.seed(a)`: a fresh untyped WeakSet holding each element of the
 * array `a`, added in order through the WeakSet's own add (a non-object
 * element throws Node's TypeError there). */
export function weakSetSeedHelper(L: Lowerer, loc: SrcLoc): string {
  const hit = L.jsinHelpers.get("weakset.seed");
  if (hit) return hit;
  const name = `%weakset.seed.${L.jsinHelpers.size}`;
  L.jsinHelpers.set("weakset.seed", name);
  const a: IrExpr = { kind: "varRef", localId: "a.0", type: JSVAL, loc };
  const w: IrExpr = { kind: "varRef", localId: "w.0", type: DYN, loc };
  const i: IrExpr = { kind: "varRef", localId: "i.0", type: F64, loc };
  const body: IrStmt[] = [
    { kind: "varDecl", localId: "w.0", init: { kind: "dynObjLit", builtin: "WeakSet", type: DYN, loc }, loc },
    {
      kind: "if",
      cond: { kind: "unary", op: "!", operand: { kind: "dynTest", test: "array", value: { kind: "dynFromJsval", value: a, type: DYN, loc }, type: BOOL, loc }, type: BOOL, loc } as IrExpr,
      then: [{ kind: "runtimeFence", code: "SC1090", message: "new WeakSet(iterable) over a value that is not an array (SEMANTICS.md S149) is not supported yet [SC1090 at new WeakSet]", loc } as IrStmt],
      else_: null,
      loc,
    },
    {
      kind: "for",
      init: { kind: "varDecl", localId: "i.0", init: { kind: "numLit", value: 0, type: F64, loc }, loc },
      cond: {
        kind: "bin", op: "<", left: i,
        right: { kind: "jsExit", value: { kind: "jsOp", op: "getProp", name: "length", args: [a], type: JSVAL, loc }, type: F64, loc } as IrExpr,
        type: BOOL, loc,
      },
      update: { kind: "assign", localId: "i.0", value: { kind: "bin", op: "+", left: i, right: { kind: "numLit", value: 1, type: F64, loc }, type: F64, loc }, loc },
      body: [{
        kind: "exprStmt",
        expr: {
          kind: "dynInvoke", recv: w, method: "add", calleeName: "WeakSet.prototype.add",
          args: [{ kind: "dynFromJsval", value: { kind: "jsOp", op: "getIdx", args: [a, { kind: "jsMarshal", value: i, type: JSVAL, loc }], type: JSVAL, loc }, type: DYN, loc }],
          type: DYN, loc,
        },
        loc,
      }],
      loc,
    },
    { kind: "return", value: w, loc },
  ];
  L.liftedFns.push({
    name,
    params: [{ localId: "a.0", name: "a", type: JSVAL }],
    returnType: DYN,
    locals: [
      { id: "a.0", name: "a", type: JSVAL, mutable: false },
      { id: "w.0", name: "w", type: DYN, mutable: false },
      { id: "i.0", name: "i", type: F64, mutable: true },
    ],
    body,
    loc,
  });
  return name;
}
