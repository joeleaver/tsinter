/* Assembler part: unit U (SEMANTICS.md S119 (a)), a member read on a
 * receiver that may hold its slot's undefined: the marked-receiver
 * check, the receiver fence, and Node's `Cannot read properties of
 * undefined` TypeErrors.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { emptyUse } from "../../../../ir/empty-use.js";
import { presentLocals, provenPresent } from "../../../shared/may-throw.js";
import { Code } from "../../code.js";
import { F64, type ValType } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import type { FnState } from "../state.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const undefReceiverThrowsPart = {
  /** Unit U (SEMANTICS.md S119 (a)): a string or array operation whose
   * receiver is a BINDING read the lowerer marked (`undefRecv`, the member
   * name): ahead of the operation, the binding's VALUE slot is read again
   * (a pure local/global/field read — no flattening, no shadow, so the
   * rope and view machinery keep their shapes and costs) and tested for
   * the slot's undefined; holding it, Node's catchable `TypeError: Cannot
   * read properties of undefined (reading '<member>')` is thrown. The
   * mark makes the function may-throw (may-throw.ts). */
  emitMarkedRecvCheck(e: WExpr): void {
    // the receiver slot of a string/array intrinsic, an index read, or a
    // lowered helper call (its first argument — the HOF helpers)
    const r = (
      e.kind === "strIntrinsic" || e.kind === "arrIntrinsic" || e.kind === "regexIntrinsic" ? e.receiver
        : e.kind === "arrayGet" ? e.arr
          : e.kind === "call" ? e.args[0]
            : undefined
    ) as (WExpr & { undefRecv?: string }) | undefined;
    const member = r?.undefRecv;
    if (r === undefined || typeof member !== "string") return;
    // an array index read tests its own receiver, after its index
    // evaluated (the arrayGet case)
    if (member === "\0" && e.kind === "arrayGet") return;
    const code = this.fn.code;
    const bare = { ...r } as WExpr & { undefRecv?: string };
    delete bare.undefRecv;
    this.walkValue(bare);
    this.emitIsUndefOnStack(r.type);
    // openIf/close (not a bare if): the unwind's branch depths count it
    this.openIf();
    if (member === "\0") {
      // a string index read with a run-time index (the lowerer bound it, so
      // this reads it again): Node's text names the index
      this.walkExpr((e as unknown as { args: WExpr[] }).args[0]!);
      code.call(this.undefIndexThrowHelper());
      this.emitUnwind();
    } else {
      code.call(this.undefThunk(`Cannot read properties of undefined (reading '${member}')`, (c2, text) =>
        this.emitSetCellError(c2, "%TypeError", "TypeError", (x) => this.pushStrLitInto(x, text), null),
      ));
      this.emitUnwind();
    }
    this.close();
  },

  /** `e` is on the stack: where its use is marked (ir/empty-use.ts) and it
   * is its slot's undefined, Node's TypeError, or the named fence. Leaves
   * it there. */
  emitEmptyUse(e: WExpr): void {
    const { undefThrow, undefCode, undefStop } = emptyUse(e);
    if (undefThrow === undefined && undefStop === undefined) return;
    const t = this.undefSlots ? this.mapType(e.type, e.loc) : null;
    if (t === null || t.kind !== "ref") return;
    const code = this.fn.code;
    const held = this.acquireScratch(t);
    code.localTee(held);
    code.refIsNull();
    this.openIf();
    if (undefThrow !== undefined) this.emitTypeErrorThunk(undefThrow, undefCode ?? null);
    else this.emitFenceFatalLit(undefStop!);
    this.close();
    code.localGet(held);
    this.releaseScratch(t, held);
  },

  /** `node`'s late test (ir/empty-use.ts's undefLate): its receiver `recv`
   * lies on the stack under values of the types `over`, all evaluated; an
   * unnamed message names the index or key, the first of them. Leaves all
   * of them on the stack, the receiver as `use` turns it. */
  emitLateEmptyUse(node: object, recv: WExpr, over: readonly ValType[], what: "reading" | "setting", use?: () => void): void {
    const message = emptyUse(node).undefLate;
    const t = message !== undefined && this.undefSlots ? this.mapType(recv.type, recv.loc) : null;
    if (t === null || t.kind !== "ref") return;
    const code = this.fn.code;
    const held = over.map((o) => this.acquireScratch(o));
    const r = this.acquireScratch(t);
    for (const l of [...held].reverse()) code.localSet(l);
    code.localTee(r);
    code.refIsNull();
    this.openIf();
    if (message != null) this.emitTypeErrorThunk(message);
    else {
      code.localGet(held[0]!);
      code.call(over[0]!.kind === "f64" ? this.undefIndexThrowHelper(what) : this.undefKeyThrowHelper("undefined", what));
      this.emitUnwind();
    }
    this.close();
    code.localGet(r);
    use?.();
    for (const l of held) code.localGet(l);
    this.releaseScratch(t, r);
    over.forEach((o, i) => this.releaseScratch(o, held[i]!));
  },

  /** Throws the TypeError `message` through its shared cold helper. */
  emitTypeErrorThunk(message: string, code: string | null = null): void {
    this.fn.code.call(this.undefThunk(message, (c, text) =>
      this.emitSetCellError(c, "%TypeError", "TypeError", (x) => this.pushStrLitInto(x, text), code),
    ));
    this.emitUnwind();
  },

  /** Throws `Cannot read properties of undefined (reading '<member>')`, or
   * of null. */
  emitUndefReadThrow(member: string, unit: "undefined" | "null" = "undefined"): void {
    const code = this.fn.code;
    code.call(this.undefThunk(`Cannot read properties of ${unit} (reading '${member}')`, (c, text) =>
      this.emitSetCellError(c, "%TypeError", "TypeError", (x) => this.pushStrLitInto(x, text), null),
    ));
    this.emitUnwind();
  },

  /** The cold end of a member read's tag chain over a union: the value is
   * at no arm with members, so it is the slot's undefined (S119), and the
   * read of `key` throws Node's TypeError; a trap where the receiver is
   * proven present (a corrupted tag). */
  emitNoArmRead(value: WExpr, key: string | { local: number }): void {
    if (!this.undefSlots || this.recvProven(value)) this.fn.code.unreachable();
    else this.emitNullishReadThrow(key, "undefined");
  },

  /** Node's TypeError for a read of `key` (a name, or the local holding a
   * run-time one) on `what`. */
  emitNullishReadThrow(key: string | { local: number }, what: "undefined" | "null"): void {
    if (typeof key === "string") return this.emitUndefReadThrow(key, what);
    const code = this.fn.code;
    code.localGet(key.local);
    code.call(this.undefKeyThrowHelper(what));
    this.emitUnwind();
  },

  /** One `() → ()` helper per message: the undefined tests sit at every
   * member access, so their cold arms stay a call (GH #86 re-review: these
   * inline arms were most of the guards' module size). */
  undefThunk(text: string, build: (c: Code, text: string) => void): number {
    const hit = this.undefThunks.get(text);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType([], []), `%w.undef.${this.undefThunks.size}`);
    this.undefThunks.set(text, idx);
    const c = new Code();
    build(c, text);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** %w.undef.index(i), %w.undef.setindex(i): fills the cell with Node's
   * TypeError for a read, or a write, of index `i` of undefined — the one
   * shared cold path of every run-time index. */
  undefIndexThrowHelper(what: "reading" | "setting" = "reading"): number {
    const hit = this.undefIndexThrowFuncs[what];
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType([F64], []), what === "reading" ? "%w.undef.index" : "%w.undef.setindex");
    this.undefIndexThrowFuncs[what] = idx;
    const c = new Code();
    this.emitSetCellError(c, "%TypeError", "TypeError", (x) => {
      this.pushStrLitInto(x, `Cannot ${what === "reading" ? "read" : "set"} properties of undefined (${what} '`);
      x.localGet(0);
      x.call(this.f64ToStrHelper());
      x.call(this.concatHelper());
      this.pushStrLitInto(x, "')");
      x.call(this.concatHelper());
    }, null);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** %w.undef.key(k), %w.null.key(k): the same for a read of the run-time
   * key `k` of undefined, or of null. %w.undef.setkey(k): for a write. */
  undefKeyThrowHelper(unit: "undefined" | "null", what: "reading" | "setting" = "reading"): number {
    const which = what === "setting" ? "set" : unit;
    const hit = this.undefKeyThrowFuncs[which];
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType([this.strRef], []), what === "setting" ? "%w.undef.setkey" : unit === "null" ? "%w.null.key" : "%w.undef.key");
    this.undefKeyThrowFuncs[which] = idx;
    const c = new Code();
    this.emitSetCellError(c, "%TypeError", "TypeError", (x) => {
      this.pushStrLitInto(x, `Cannot ${what === "reading" ? "read" : "set"} properties of ${unit} (${what} '`);
      x.localGet(0);
      x.call(this.concatHelper());
      this.pushStrLitInto(x, "')");
      x.call(this.concatHelper());
    }, null);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** Whether the receiver of a member read needs no undefined test
   * (may-throw.ts's provenPresent, which the analysis shares). */
  recvProven(obj: WExpr): boolean {
    const fn = this.fn as FnState & { present?: Set<string> };
    fn.present ??= presentLocals(fn.fn as unknown as Parameters<typeof presentLocals>[0]);
    return provenPresent(obj, fn.present);
  },

  /** Unit U (SEMANTICS.md S119 (a)), the lead's ruling: a record, class or
   * array receiver (the reference on the stack) that may hold its slot's
   * undefined (null) meets a member read or a method call: Node's catchable
   * `TypeError: Cannot read properties of undefined (reading '<member>')`,
   * through one shared cold helper per message; only a receiver
   * provenPresent vouches for skips the null test, and the function reads
   * as may-throw (may-throw.ts). `what`: a named fence's text instead,
   * where Node's text names something this tier does not spell. Leaves the
   * receiver on the stack. */
  emitUndefRecvFence(obj: WExpr, member: string, c: Code, what?: string): void {
    if (!this.undefSlots) return;
    if (this.recvProven(obj)) return;
    const t = this.mapType(obj.type, obj.loc);
    if (t === null || t.kind !== "ref") return;
    const tmp = this.acquireScratch(t);
    c.localTee(tmp);
    this.throwIfUndefRecv(member, c, what);
    c.localGet(tmp);
    this.releaseScratch(t, tmp);
  },

  /** The test and throw of emitUndefRecvFence: takes the receiver (a
   * reference) off the stack. */
  throwIfUndefRecv(member: string, c: Code, what?: string): void {
    c.refIsNull();
    // openIf/close (not a bare if): the unwind's branch depths count it
    this.openIf();
    if (what !== undefined) {
      c.call(this.undefThunk(what, (c2, text) => this.emitFenceFatal(c2, (x) => this.pushStrLitInto(x, text))));
      c.unreachable();
    } else {
      const setter = member.startsWith("set:");
      const name = member.replace(/^[gs]et:/, "");
      c.call(this.undefThunk(setter ? `Cannot set properties of undefined (setting '${name}')` : `Cannot read properties of undefined (reading '${name}')`, (c2, text) =>
        this.emitSetCellError(c2, "%TypeError", "TypeError", (x) => this.pushStrLitInto(x, text), null),
      ));
      this.emitUnwind();
    }
    this.close();
  },

  /** Whether a call of the setter `member` tests its receiver only after
   * the assigned value has run: `o.x = f()` with `o` undefined runs `f`,
   * then throws. A literal or an unboxed local (no temporal-dead-zone
   * test) has nothing to run, so its receiver is tested at once like a
   * method call's. */
  setterChecksLate(recv: WExpr, member: string, value: WExpr | undefined): boolean {
    if (!member.startsWith("set:") || value === undefined || !this.undefSlots) return false;
    if (value.kind === "numLit" || value.kind === "strLit" || value.kind === "boolLit") return false;
    if (value.kind === "varRef") {
      const local = this.fn.localById.get(value.localId);
      if (local !== undefined && local.boxed !== true) return false;
    }
    return !this.recvProven(recv);
  },

  /** The setter's value over its receiver (on the stack), then the
   * receiver's undefined test; both are left on the stack. Only where
   * setterChecksLate says so. */
  walkSetterValue(recv: WExpr, member: string, value: WExpr, c: Code): void {
    const t = this.mapType(recv.type, recv.loc);
    if (t === null || t.kind !== "ref") {
      this.walkValue(value);
      return;
    }
    const held = this.acquireScratch(t);
    c.localTee(held);
    this.walkValue(value);
    c.localGet(held);
    this.throwIfUndefRecv(member, c);
    this.releaseScratch(t, held);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitMarkedRecvCheck: (typeof undefReceiverThrowsPart)["emitMarkedRecvCheck"];
    emitEmptyUse: (typeof undefReceiverThrowsPart)["emitEmptyUse"];
    emitLateEmptyUse: (typeof undefReceiverThrowsPart)["emitLateEmptyUse"];
    emitTypeErrorThunk: (typeof undefReceiverThrowsPart)["emitTypeErrorThunk"];
    emitUndefReadThrow: (typeof undefReceiverThrowsPart)["emitUndefReadThrow"];
    emitNoArmRead: (typeof undefReceiverThrowsPart)["emitNoArmRead"];
    emitNullishReadThrow: (typeof undefReceiverThrowsPart)["emitNullishReadThrow"];
    undefThunk: (typeof undefReceiverThrowsPart)["undefThunk"];
    undefIndexThrowHelper: (typeof undefReceiverThrowsPart)["undefIndexThrowHelper"];
    undefKeyThrowHelper: (typeof undefReceiverThrowsPart)["undefKeyThrowHelper"];
    recvProven: (typeof undefReceiverThrowsPart)["recvProven"];
    setterChecksLate: (typeof undefReceiverThrowsPart)["setterChecksLate"];
    walkSetterValue: (typeof undefReceiverThrowsPart)["walkSetterValue"];
    emitUndefRecvFence: (typeof undefReceiverThrowsPart)["emitUndefRecvFence"];
    throwIfUndefRecv: (typeof undefReceiverThrowsPart)["throwIfUndefRecv"];
  }
}
