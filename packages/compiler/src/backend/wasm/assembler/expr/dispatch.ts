/* Assembler part: the expression walk. walkExprValue routes each
 * expression kind to its segment (expr/core, expr/collections, ...,
 * expr/jsop, expr/libcall) and refuses the rest.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { WExpr } from "../../smb/wir.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const exprDispatchPart = {
  /* ── expressions ────────────────────────────────────────────────────── */

  walkExprNode(e: WExpr): void {
    if (this.undefSlots) this.emitMarkedRecvCheck(e);
    const code = this.fn.code;
    switch (e.kind) {
      case "boolLit":
      case "numLit":
      case "strLit":
      case "varRef":
      case "call":
      case "closure":
      case "closureCapture":
      case "callValue":
      case "selfRef":
      case "bin":
      case "unary":
      case "incDec":
      case "assignExpr":
      case "toBool":
      case "logical":
      case "ternary":
      case "seqExpr":
        this.walkExprCore(e);
        return;

      case "strEq":
      case "strCmp":
      case "strConcat":
      case "arrayLit":
      case "arrayNewLen":
      case "arrayGet":
      case "arrIntrinsic":
      case "mapNew":
      case "mapIntrinsic":
      case "setNew":
      case "setIntrinsic":
      case "tupleOpen":
      case "tupleLength":
      case "tupleCheck":
      case "recordLit":
      case "recordGet":
      case "recordKeyGet":
      case "recordOrder":
      case "recordOvfKeys":
        this.walkExprCollections(e);
        return;

      case "toString":
      case "unionWrap":
      case "unionNarrow":
      case "unionIsTag":
      case "unionEq":
      case "unionDisc":
      case "unionKeyGet":
        this.walkExprUnions(e);
        return;

      case "nullish":
      case "orDefault":
      case "%isNullish":
      case "%async.mint":
      case "%wasm.scratch":
      case "%async.frameCast":
      case "%async.settled":
      case "%async.settledUnion":
      case "newPromise":
      case "asyncDelegate":
      case "promiseWithResolvers":
      case "optChain":
      case "chainRecv":
      case "intrinsic":
        this.walkExprChainsAsync(e);
        return;

      /* The broad libCall namespace names its member: "expr:libCall" would
       * collapse the entire runtime surface into one histogram bucket, and
       * that bucket would top the queue forever while saying nothing about
       * what to implement; the member name IS the work item. */
      case "libCall":
        if (this.walkLibCallIslandInspect(e, code) !== false) return;
        if (this.walkLibCallDyn(e, code) !== false) return;
        if (this.walkLibCallErrorsRegex(e, code) !== false) return;
        if (this.walkLibCallMathString(e, code) !== false) return;
        if (this.walkLibCallDateBuffersProcess(e, code) !== false) return;
        if (this.walkLibCallPathHost(e, code) !== false) return;
        if (this.walkLibCallProcess(e, code) !== false) return;
        if (this.walkLibCallFsSync(e, code) !== false) return;
        if (this.walkLibCallChildProcess(e, code) !== false) return;
        if (this.walkLibCallFsStatIo(e, code) !== false) return;
        if (this.walkLibCallOs(e, code) !== false) return;
        if (this.walkLibCallFsPromisesEvents(e, code) !== false) return;
        this.refuse(`libCall:${e.fn}`, e.loc);
        code.unreachable();
        return;

      case "strIntrinsic":
      case "caughtTest":
      case "caughtNarrow":
      case "caughtCheck":
      case "dynFrom":
      case "dynCheck":
        this.walkExprCaughtBoundary(e);
        return;

      case "dynKeyGet":
      case "dynHasKey":
      case "dynScalarEq":
      case "dynDestrCheck":
      case "dynIterN":
      case "dynArrLit":
      case "dynObjLit":
      case "dynCall":
        this.walkExprDynOps(e);
        return;

      // SEMANTICS.md S156 (assembler/integrity/typed-integrity.ts).
      case "typedIntegrity":
        return this.emitTypedIntegrity(e);
      case "typedLevel":
        return this.emitTypedLevel(e);
      case "typedDefined":
        return this.emitTypedDefined(e);
      // SEMANTICS.md S161: a prototype literal's slot (same part).
      case "recordProto":
        return this.emitRecordProto(e);
      // SEMANTICS.md S083: a copy's original (assembler/record/copy-origin.ts).
      case "copyOrigin":
        return this.emitCopyOrigin(e);
      // SEMANTICS.md S083: `resolve` called with an argument (promise/void-resolve.ts).
      case "present":
        return this.emitPresent(e);
      case "voidResolve":
        return this.emitVoidResolve(e);
      case "arrExtras":
        return this.emitArrExtras(e);
      case "dynInvoke":
      case "caughtToDyn":
      case "dynTest":
      case "fieldGet":
      case "upcast":
      case "downcast":
      case "arityWiden":
      case "fieldIncDec":
        this.walkExprDynFields(e);
        return;

      case "new":
      case "instanceOf":
      case "classRef":
      case "newValue":
      case "instanceOfValue":
      case "virtualCall":
      case "jsonStringify":
        this.walkExprClasses(e);
        return;

      case "bytesNew":
      case "bytesIntrinsic":
        this.walkExprBytes(e);
        return;

      case "%gen.sent":
      case "%gen.retPark":
      case "%gen.excIsGenret":
      case "%gen.new":
      case "genResume":
      case "regexLit":
      case "regexIntrinsic":
        this.walkExprGeneratorsRegex(e);
        return;

      case "tplStringsDyn":
      case "templateStrings":
      case "unitLit":
      case "yieldExpr":
      case "awaitExpr":
      case "awaitUnionExpr":
      case "promiseVoidWiden":
      case "jsBridgePromise":
      case "dynFromJsval":
      case "jsMarshal":
        this.walkExprTemplatesMarshal(e);
        return;

      /* An operation on island values (jsval ≡ dyn, increment 21): the
       * closed 37-op surface (nodes.ts:4897–4963), routed to the EXISTING
       * dyn runtime for the NO-COERCION ops only (stage A scope) —
       * everything else refuses NAMED under the stable "expr:jsOp"
       * census bucket (the outer kind, not the op), exactly as the
       * blanket refusal this replaces did. Exhaustive over IrJsOp: a
       * missing arm is a compile error, not a silent fallthrough. */
      case "jsOp": {
        const op = e.op;
        switch (op) {
          case "truthy":
          case "typeof":
          case "toStr":
          case "getProp":
          case "setProp":
          case "getIdx":
          case "setIdx":
          case "objLit":
          case "arrLit":
          case "undefLit":
          case "nullLit":
          case "add":
          case "sub":
          case "mul":
          case "div":
          case "mod":
          case "pow":
          case "neg":
          case "plus":
          case "lt":
          case "le":
          case "gt":
          case "ge":
          case "eq":
          case "neq":
          case "instanceOf":
          case "not":
          case "iterNew":
          case "optCallMethod":
            this.walkJsOpValues(e);
            return;

          case "callMethod":
            this.walkJsOpCallMethod(e);
            return;

          case "callFn":
          case "construct":
          case "callSpread":
          case "objSpread":
          case "defineGetter":
          case "tplStrings":
          case "globalGet":
            this.walkJsOpCalls(e);
            return;
          default: {
            const rest: never = op;
            throw new Error(`jsOp: unhandled op "${rest}"`);
          }
        }
      }

      case "%dyn.method":
        this.emitSplitMethodLookup(e);
        return;

      case "jsExit":
      case "jsView":
      case "jsFits":
      case "jsUnview":
      case "jsViewOfClass":
      case "jsHoldsPromise":
      case "slotUndef":
      case "isUndef":
      case "arrHasUndef":
      case "hostCall":
        this.walkExprJsExitUndef(e);
        return;

      case "lengthHeld":
        throw new Error("emitter bug: a lengthHeld left by the lowering");

      default: {
        const rest: never = e;
        this.refuse(`expr:${(rest as WExpr).kind}`, (rest as WExpr).loc);
        code.unreachable();
      }
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    walkExprNode: (typeof exprDispatchPart)["walkExprNode"];
  }
}
