/* `Reflect.apply` over a builtin rest-parameter function (path.join / path.resolve). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import { builtinModuleFnOf } from "../surfaces/module-lookup.js";
import { IrExpr, STRING, arrayOf } from "../../../ir/nodes.js";

/** Reflect.apply(target, thisArg, argsList) where the TARGET is a builtin
   * rest-parameter table fn (path.join / path.resolve — test/common
   * fixtures.js's fixturesPath forwards its rest args exactly this way):
   * the packed libCall over a validated string[] extraction of argsList.
   * The builtins ignore the receiver, so thisArg must be an effect-free
   * spelling (`this`, an identifier, a unit literal) whose dropped
   * evaluation is unobservable; every other Reflect.apply keeps the
   * fence. Null when this isn't a Reflect.apply call. */
  export function lowerReflectApplyCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken) return null;
    if (L.stdlibGlobalMember(access, "Reflect") !== "apply") return null;
    const loc = locOf(call);
    const fenceHint =
      "the lowered form is Reflect.apply(path.join | path.resolve, <effect-free this>, args) — call other functions directly (f(...args))";
    if (call.arguments.length !== 3 || call.arguments.some(ts.isSpreadElement)) {
      L.noLowering("Reflect.apply with this argument shape", call, fenceHint);
    }
    const targetNode = call.arguments[0]!;
    const bi = ts.isPropertyAccessExpression(targetNode) ? L.builtinMemberOf(targetNode) : null;
    const fn = bi ? builtinModuleFnOf(L, bi.module, bi.member) : null;
    if (!fn || fn.variadicPack !== true) {
      L.noLowering(
        `Reflect.apply of '${targetNode.getText()}'`,
        targetNode,
        fenceHint,
      );
    }
    const thisNode = call.arguments[1]!;
    const effectFree =
      thisNode.kind === ts.SyntaxKind.ThisKeyword ||
      ts.isIdentifier(thisNode) ||
      thisNode.kind === ts.SyntaxKind.NullKeyword ||
      (ts.isIdentifier(thisNode) && thisNode.text === "undefined");
    if (!effectFree) {
      L.noLowering(
        "Reflect.apply with a computed thisArg",
        thisNode,
        "the target ignores its receiver, so only effect-free spellings drop honestly (`this`, a binding, null, undefined)",
      );
    }
    const packed = L.lowerExprExpecting(call.arguments[2]!, arrayOf(STRING));
    return { kind: "libCall", fn: fn.fn, args: [packed], type: fn.result, loc };
  }
