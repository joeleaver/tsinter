/* Assembler part: the missing-value checks (GH #1199, SEMANTICS.md S119)
 * that backend/shared/missing/add-presence.ts and the lowering put in.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { NUMBER_STOP, type IrStmt, type Missing } from "../../../../ir/nodes.js";
import { I32, type ValType } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import { MIXED_BIGINT_MSG } from "../../bigintb/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

/** V8's message for reading a member of a missing value. */
export const readMissing = (name: string): string => `Cannot read properties of undefined (reading '${name}')`;

export const presentPart = {
  /** The value, left on the stack, after its test. An early test in a module
   * without the shared checks only raises an error that this function takes. */
  emitPresent(e: Extract<WExpr, { kind: "present" }>): void {
    const code = this.fn.code;
    this.walkExpr(e.value);
    const t = this.mapType(e.type, e.loc);
    if (t === null) return;
    if (t.kind !== "ref") throw new Error(`emitter bug: a missing-value check on a ${e.type.kind}`);
    const early = e.early === true && !this.checksCalls;
    if (early && ("stop" in e.why || !this.fn.missingCaught)) return;
    const held = this.acquireScratch(t);
    code.localTee(held);
    code.refIsNull();
    if (early) {
      code.globalGet(this.exc().kindG);
      code.i32Eqz();
      code.i32And();
    }
    this.openIf();
    this.emitMissing(e.why);
    this.close();
    code.localGet(held);
    this.releaseScratch(t, held);
  },

  /** What a missing value does (the test has found one). */
  emitMissing(why: Missing): void {
    const code = this.fn.code;
    if ("stop" in why) {
      code.call(this.undefThunk(why.stop, (c, text) => this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, text))));
      code.unreachable();
      return;
    }
    const text = "read" in why ? readMissing(why.read) : why.text;
    this.emitMissingGate(text);
    code.call(this.undefThunk(text, (c, message) =>
      this.emitSetCellError(c, "%TypeError", "TypeError", (x) => this.pushStrLitInto(x, message), null),
    ));
    this.emitUnwind();
  },

  /** Before a missing value's error `text` is raised, in a module without the
   * shared checks (SEMANTICS.md S175). Callers don't know of the error there
   * and would run on. So it is raised only where a `catch` of this function
   * takes it, and where no value thrown by a hook is still pending, which it
   * would replace. Everywhere else the program ends here by name, as it ended
   * here in a trap before the check for a missing value existed. */
  emitMissingGate(text: string): void {
    if (this.checksCalls) return;
    const code = this.fn.code;
    const { missingCaught } = this.fn;
    if (missingCaught) {
      code.globalGet(this.exc().kindG);
      this.openIf();
    }
    code.call(this.missingStop(text));
    code.unreachable();
    if (missingCaught) this.close();
  },

  /** Ends the program by name over a missing value's error; first it reports
   * the value a hook left pending, if there is one. */
  missingStop(text: string): number {
    const stop = `${text} (Node throws a catchable TypeError — SEMANTICS.md S175)`;
    return this.undefThunk(stop, (c, message) => {
      c.globalGet(this.exc().kindG);
      c.ifVoid();
      c.call(this.renderUncaughtHelper());
      c.end();
      this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, message));
    });
  },

  /** Does this statement's `catch` take a missing value's error for good? Not
   * if what runs then can throw, in a function the runtime calls: the runtime
   * would go on after that call. */
  takesMissing(s: Extract<IrStmt, { kind: "tryCatch" }>): boolean {
    return s.rejects === true || !this.throwEscapes(this.fn.fn, [s.catchBody, s.finallyBody]);
  },

  /** A bigint operator's test, both operands (type `t`) on the stack and
   * left there: `checked` lists those that may be missing. One missing is
   * V8's TypeError; both are a number in Node, a named stop here.
   * `refuses`: tests the right operand, in the local it is given, for one
   * that the helper refuses or answers before it touches the left one. With
   * no taker for the TypeError, the helper then does so. */
  emitMixedCheck(checked: readonly number[], t: ValType, refuses: ((right: number) => void) | null = null): void {
    const code = this.fn.code;
    const right = this.acquireScratch(t);
    const left = this.acquireScratch(t);
    const missing = (i: number): void => {
      code.localGet(i === 0 ? left : right);
      code.refIsNull();
    };
    code.localSet(right);
    code.localSet(left);
    missing(checked[0]!);
    if (checked.length === 2) {
      missing(1);
      code.i32Or();
    }
    this.openIf();
    if (checked.length === 2) {
      missing(0);
      missing(1);
      code.i32And();
      this.openIf();
      this.emitMissing({ stop: NUMBER_STOP });
      this.close();
    }
    const asks = refuses !== null && !this.checksCalls && checked[0] === 0;
    if (asks) {
      missing(1);
      this.openIfResult(I32);
      code.i32Const(1);
      code.else_();
      refuses(right);
      code.i32Eqz();
      this.close();
      if (this.fn.missingCaught) {
        code.globalGet(this.exc().kindG);
        code.i32Eqz();
        code.i32Or();
      }
      this.openIf();
    }
    this.emitMissing({ text: MIXED_BIGINT_MSG });
    if (asks) this.close();
    this.close();
    code.localGet(left);
    code.localGet(right);
    this.releaseScratch(t, left);
    this.releaseScratch(t, right);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitPresent: (typeof presentPart)["emitPresent"];
    emitMissing: (typeof presentPart)["emitMissing"];
    emitMissingGate: (typeof presentPart)["emitMissingGate"];
    missingStop: (typeof presentPart)["missingStop"];
    takesMissing: (typeof presentPart)["takesMissing"];
    emitMixedCheck: (typeof presentPart)["emitMixedCheck"];
  }
}
