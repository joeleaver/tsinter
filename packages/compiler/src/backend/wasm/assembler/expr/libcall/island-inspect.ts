/* Assembler part: walkExprValue's libCall arms for the AsyncLocalStorage
 * refusal, the island's caught values and eval, the inspect helpers,
 * Error construction, class names and JSON.parse.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { RUNTIME_ERROR_CLASSES } from "../../../../../ir/nodes.js";
import { CLASSOBJ_NAME } from "../../../classes.js";
import { alsBlockedFamily } from "../../../dcb/als-blocked.js";
import { Code } from "../../../code.js";
import { fencedGlobalIn } from "../../../engine.js";
import { F64, I32, type ValType } from "../../../module.js";
import type { WExpr } from "../../../smb/wir.js";
import { EXC_REF, EXC_OBJ, ERR_NAME, EQ_HEAP } from "../../consts/layout.js";
import { mayBeSlotUndef } from "../../ir-facts.js";
import type { Assembler } from "../../../emitter.js";
import type { PartMethods } from "../../../../../partial-class/install-part.js";

export const libCallIslandInspectPart = {
  /** walkExprValue's libCall arms for the AsyncLocalStorage refusal, the
   * island's caught values and eval, the inspect helpers, Error
   * construction, class names and JSON.parse: a run of its if-chain
   * (unit E10b cut it into ordered segments). Returns false when none of
   * them matched, and walkExprValue tries the next segment. */
  walkLibCallIslandInspect(e: WExpr, code: Code): false | undefined {
    switch (e.kind) {
      case "libCall":
        if (this.alsLive) {
          const fam = alsBlockedFamily(e.fn);
          if (fam !== null) {
            this.refuse(`libCall:als:context-through-${fam}`, e.loc);
            code.unreachable();
            return;
          }
        }
        if (e.fn === "island.caughtToJsval") {
          // Board #260: jsval ≡ dyn on this tier, and caughtToDyn is
          // identity-preserving for thrown dyn values and Error instances
          // (the cached crossing), so the snapshot's dyn IS the reason —
          // the jsMarshal(dyn) arm aliases. A TYPE-ERASED payload (a
          // statically thrown record, array, closure or non-Error class)
          // has no such form — caughtToDyn's empty-object approximation
          // would be a silent wrong value here — so it throws the same
          // named Error the native runtime does (scr_caught_to_jsval).
          const exc = this.exc();
          const c = this.acquireScratch(this.caughtRef());
          this.walkExpr(e.args[0]!);
          code.localSet(c);
          code.localGet(c);
          code.structGet(exc.caughtT, 0);
          code.i32Const(EXC_OBJ);
          code.i32Eq();
          this.openIfResult(I32);
          code.localGet(c);
          code.structGet(exc.caughtT, 3);
          this.emitErrIntervalTest(code);
          code.i32Eqz();
          code.else_();
          code.localGet(c);
          code.structGet(exc.caughtT, 0);
          code.i32Const(EXC_REF);
          code.i32Eq();
          this.openIfResult(I32);
          code.localGet(c);
          code.structGet(exc.caughtT, 2);
          code.refTest(this.dyn.dynT());
          code.i32Eqz();
          code.else_();
          code.i32Const(0);
          this.close();
          this.close();
          this.openIf();
          this.emitFenceFatal(code, (x) => this.pushStrLitInto(x,
            "a statically thrown object read as an 'any' rejection reason or catch value " +
            "(it has no island form that keeps its identity) is not supported yet [SC1063]"), null);
          this.emitUnwind();
          this.close();
          this.releaseScratch(this.caughtRef(), c);
          // The operand is the catch binding's varRef (pure): read again.
          this.walkExpr({ kind: "caughtToDyn", value: e.args[0]!, type: { kind: "dyn" }, loc: e.loc });
          return;
        }
        if (e.fn === "island.eval") {
          // __island_eval through the engine this module carries
          // (phase 2 E1; islandEvalHelper). Source text the compiler can
          // see that names a Node global the engine lacks refuses here,
          // by name — the run-time fence (S103 (b)) is for text it cannot.
          {
            let fenced: string | null = null;
            const scan = (node: unknown): void => {
              if (fenced !== null || node === null || typeof node !== "object") return;
              if (Array.isArray(node)) {
                for (const x of node) scan(x);
                return;
              }
              const rec = node as Record<string, unknown>;
              if (rec["kind"] === "strLit" && typeof rec["value"] === "string") fenced = fencedGlobalIn(rec["value"]);
              for (const v of Object.values(rec)) scan(v);
            };
            scan(e.args[0]);
            if (fenced !== null) {
              this.refuse(`libCall:island.eval:engine-global:${fenced}`, e.loc);
              code.unreachable();
              return;
            }
          }
          this.walkExpr(e.args[0]!);
          code.call(this.islandEvalHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "insp.f64") {
          // util.inspect's one number-ism (scr_insp_f64): JS ToString
          // except -0 prints "-0" — console.log's number formatting,
          // reached through the frontend's per-union format helpers.
          this.walkExpr(e.args[0]!);
          code.call(this.inspF64Helper());
          return;
        }
        if (e.fn === "insp.str") {
          // formatPrimitive's string arm (inspb/leaves.ts): the quoting ladder,
          // the 10000-unit cap and the per-line ` +` continuation, which
          // reads the layout engine's indentation global. Never throws.
          this.walkExpr(e.args[0]!);
          if (this.undefSlots && mayBeSlotUndef(e.args[0] as WExpr)) {
            // Unit U (SEMANTICS.md S119): a string slot's undefined
            // renders unquoted `undefined`.
            const t = this.acquireScratch(this.strRef);
            code.localTee(t);
            code.refIsNull();
            this.openIfResult(this.strRef);
            this.pushStrLit("undefined");
            code.else_();
            code.localGet(t);
            code.call(this.insp.str());
            this.close();
            this.releaseScratch(this.strRef, t);
            return;
          }
          code.call(this.insp.str());
          return;
        }
        if (e.fn === "insp.key") {
          // formatProperty's key arm over a RUNTIME string — bare
          // identifier, `['__proto__']`, or the quoting ladder. Never
          // throws.
          // A symbol's reserved key (an array's symbol-keyed member,
          // array-extras/inspect.ts) prints as `Symbol(desc)`, Node 24's
          // spelling.
          this.walkExpr(e.args[0]!);
          if (this.dyn.symLive) {
            const k = this.acquireScratch(this.strRef);
            code.localTee(k);
            code.call(this.dyn.reservedKey());
            this.openIfResult(this.strRef);
            code.localGet(k);
            code.call(this.dyn.symKeyText());
            code.else_();
            code.localGet(k);
            code.call(this.insp.key());
            this.close();
            this.releaseScratch(this.strRef, k);
          } else {
            code.call(this.insp.key());
          }
          return;
        }
        if (e.fn === "insp.buffer") {
          // util.inspect/console.log of a STATICALLY-typed Buffer
          // (lowering/inspect/'s isBuffer checker-type gate — only reaches
          // here for a real, u8-elem Buffer): `bufferForm`'s own
          // `<Buffer aa bb ..>` hex renderer, the SAME self-contained
          // helper the dyn walker's BYTES/isBuffer arm calls (inspb/frames.ts).
          // Never throws.
          this.walkExpr(e.args[0]!);
          if (this.objectStreamsLive) {
            // A stream's string in the slot renders as the string.
            const b = this.acquireScratch(this.bytesB.bytesRef());
            code.localTee(b);
            code.call(this.bytesText.isFn());
            this.openIfResult(this.strRef);
            code.localGet(b);
            code.call(this.bytesText.strFn());
            code.call(this.insp.str());
            code.else_();
            code.localGet(b);
            code.call(this.insp.bufferForm());
            this.close();
            this.releaseScratch(this.bytesB.bytesRef(), b);
            return;
          }
          code.call(this.insp.bufferForm());
          return;
        }
        if (e.fn === "insp.regex") {
          // util.inspect/console.log of a STATICALLY-typed regex value
          // (the deleted C runtime's regex inspector): `/source/flags`
          // unconditionally — regexes "never carry extra own properties"
          // (that C source's own comment) and render fully at any depth.
          // Never throws.
          this.walkExpr(e.args[0]!);
          code.call(this.regex.inspectHelper());
          return;
        }
        if (e.fn === "insp.dyn" || e.fn === "insp.dynS" || e.fn === "insp.jsval") {
          // The dyn walker (inspb/dyn-walk.ts): the one runtime type whose shape
          // lives in the value, so the traversal is emitted code rather
          // than a synthesized helper. `dynS` is format's %s twin — a dyn
          // STRING passes verbatim there and quotes everywhere else.
          // `insp.jsval` (increment 21: jsval ≡ dyn) is the SAME [value,
          // f64, f64] → string shape as insp.dyn (validate.ts:970/972) —
          // console.log of an any-typed value renders the ordinary
          // payload exactly as Node inspects the plain value, so it
          // routes to the identical dyn.dyn() walker, not a new one.
          //
          // All three can throw: a PROMISE anywhere in the tree fences
          // loudly (S030), which is why they are may-throw seeded and why
          // the site checks the cell.
          if (e.fn === "insp.dynS" && e.fmtS === true) {
            // GH #134: Node's %s (the fmtS flag; a plain console argument
            // always inspects) String()s an object whose toString is
            // not a built-in prototype's (hasBuiltInToString) — its own
            // conversion runs (toStrUser, a throw propagates); every
            // other value inspects.
            const vT = this.dyn.dynRef();
            const v = this.acquireScratch(vT);
            const depth = this.acquireScratch(F64);
            this.walkExpr(e.args[0]!);
            code.localSet(v);
            this.walkExpr(e.args[1]!);
            code.localSet(depth);
            code.localGet(v);
            code.call(this.dyn.fmtSUser());
            this.openIfResult(this.strRef);
            code.localGet(v);
            code.call(this.dyn.toStrUser());
            code.else_();
            code.localGet(v);
            code.localGet(depth);
            code.call(this.insp.dynS());
            this.close();
            this.releaseScratch(F64, depth);
            this.releaseScratch(vT, v);
            this.emitPendingCheck();
            return;
          }
          for (const a of e.args) this.walkExpr(a);
          code.call(e.fn === "insp.dynS" ? this.insp.dynS() : this.insp.dyn());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "insp.dynHidden") {
          // util.format's %o over a dyn value (board #192): the walker
          // with showHidden on. Throws like insp.dyn, plus the fences for
          // the kinds whose hidden members it does not model.
          for (const a of e.args) this.walkExpr(a);
          code.call(this.insp.dynHidden());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "insp.jsonDyn") {
          // util.format's %j over a dyn value: the stringify walk, with
          // the circular TypeError CAUGHT and answered "[Circular]" the
          // way Node's tryStringify does. A depth RangeError still
          // propagates, so the site checks the cell.
          this.walkExpr(e.args[0]!);
          code.call(this.json.formatJ());
          this.emitPendingCheck();
          return;
        }
        if (
          e.fn === "insp.begin" ||
          e.fn === "insp.entry" ||
          e.fn === "insp.end" ||
          e.fn === "insp.moreItems" ||
          e.fn === "insp.circCheck" ||
          e.fn === "insp.seenPush" ||
          e.fn === "insp.refWrap" ||
          e.fn === "insp.circular" ||
          e.fn === "insp.error"
        ) {
          // The LAYOUT engine (inspb/): the frame stack that
          // reduceToSingleString and groupArrayElements run over, the
          // circular quartet, and the error leaf. The frontend's
          // synthesized per-type helpers drive the whole protocol, so
          // these are plain calls with the arguments in IR order. None of
          // them throws.
          //
          // The circular trio takes an `eqref`: every GC struct and array
          // is a subtype, so a record, vector, map or class value passes
          // with no cast — identity is `ref.eq` on the value itself.
          for (const a of e.args) this.walkExpr(a);
          switch (e.fn) {
            case "insp.begin":
              code.call(this.insp.begin());
              return;
            case "insp.entry":
              code.call(this.insp.entry());
              return;
            case "insp.end":
              code.call(this.insp.end());
              return;
            case "insp.moreItems":
              code.call(this.insp.moreItems());
              return;
            case "insp.circCheck":
              code.call(this.insp.circCheck());
              return;
            case "insp.seenPush":
              code.call(this.insp.seenPush());
              return;
            case "insp.refWrap":
              code.call(this.insp.refWrap());
              return;
            case "insp.circular":
              code.call(this.insp.circular());
              return;
            default:
              code.call(this.insp.error());
              return;
          }
        }
        if (e.fn === "error.new") {
          // scr_error_new(kind, message), ported: the builtin instance —
          // class id and name off the static table, the message
          // evaluated, no %code. `new Error("...")`, the frontend's
          // lowering backstops, and throwing setters all mint this.
          const t = e.type;
          if (t.kind !== "object") throw new Error("emitter bug: error.new result is not a class");
          const rec = RUNTIME_ERROR_CLASSES.get(t.className);
          if (rec === undefined) throw new Error(`emitter bug: error.new of ${t.className}`);
          this.pushErrVt(t.className);
          this.pushStrLit(rec.lib);
          this.walkExpr(e.args[0]!);
          code.refNull(this.strType);
          code.refNull(EQ_HEAP); // ERR_BOX (GH #146)
          code.structNew(this.exc().errT);
          return;
        }
        if (e.fn === "error.newCoded") {
          // error.new with the %code slot stamped from args[1] ("" = none):
          // the errno errors the child_process lowering builds.
          const t = e.type;
          if (t.kind !== "object") throw new Error("emitter bug: error.newCoded result is not a class");
          const rec = RUNTIME_ERROR_CLASSES.get(t.className);
          if (rec === undefined) throw new Error(`emitter bug: error.newCoded of ${t.className}`);
          const C = this.acquireScratch(this.strRef);
          this.walkExpr(e.args[1]!);
          code.localSet(C);
          this.pushErrVt(t.className);
          this.pushStrLit(rec.lib);
          this.walkExpr(e.args[0]!);
          code.localGet(C);
          code.arrayLen();
          this.openIfResult(this.strRef);
          code.localGet(C);
          code.else_();
          code.refNull(this.strType);
          this.close();
          code.refNull(EQ_HEAP); // ERR_BOX (GH #146)
          code.structNew(this.exc().errT);
          this.releaseScratch(this.strRef, C);
          return;
        }
        if (e.fn === "error.ctor") {
          // super(message) into the builtin base — scr_error_init, minus
          // the vt stamp: `new` already wrote the DERIVED class's vt, and
          // overwriting it with %Error's would erase the subclass. So
          // this is exactly the two field stores, name off the RECEIVER's
          // static builtin base (Node's rule: the class name is not the
          // name property — "Error" unless the constructor assigns one).
          const recvT = e.args[0]!.type;
          if (recvT.kind !== "object") throw new Error("emitter bug: error.ctor receiver is not a class");
          const info = this.classInfo(recvT.className, e.loc);
          if (info === null) {
            code.unreachable();
            return;
          }
          // The receiver arrives upcast to its builtin base, so that
          // base names which builtin name to stamp (the C emitter reads
          // the same field off the same static type).
          const rec = RUNTIME_ERROR_CLASSES.get(recvT.className);
          if (rec === undefined) throw new Error(`emitter bug: error.ctor on ${recvT.className}`);
          const ref = this.classes.ref(info);
          const o = this.acquireScratch(ref);
          this.walkExpr(e.args[0]!);
          code.localSet(o);
          code.localGet(o);
          this.pushStrLit(rec.lib);
          code.structSet(info.struct, 1);
          code.localGet(o);
          this.walkExpr(e.args[1]!);
          code.structSet(info.struct, 2);
          this.releaseScratch(ref, o);
          return;
        }
        if (e.fn === "class.name") {
          // `X.name` through a class value — the stored string, which is
          // NamedEvaluation's answer (the declared name, the binding name
          // for `const x = class {}`, "" for a truly anonymous one), not
          // the IR's program-qualified class name.
          const ct = e.args[0]!.type;
          if (ct.kind !== "classval") throw new Error("emitter bug: class.name on a non-classval");
          const cv = this.classValInfo(ct.className, e.loc, false);
          if (cv === null) {
            code.unreachable();
            return;
          }
          this.walkExpr(e.args[0]!);
          code.structGet(cv.objT, CLASSOBJ_NAME);
          return;
        }
        if (e.fn === "error.toString") {
          this.walkExpr(e.args[0]!);
          // GH #137: an own toString given through a dynamic value.
          code.call(this.dynValuesLive ? this.errToStrLiveHelper("typed") : this.errToStrHelper());
          return;
        }
        // DOMException (INC-27 U5): the constructor, and the three reads
        // the IR's %Error shape has no slot for — see the section above
        // domexT for where each answer lives.
        if (e.fn === "error.newDom") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.domexNewHelper());
          return;
        }
        if (e.fn === "error.domCode") {
          this.walkExpr(e.args[0]!);
          code.structGet(this.exc().errT, ERR_NAME);
          code.call(this.domexCodeHelper());
          return;
        }
        if (e.fn === "error.domHasCause" || e.fn === "error.domCause") {
          const errRef: ValType = { kind: "ref", nullable: true, typeIndex: this.exc().errT };
          const x = this.acquireScratch(errRef);
          this.walkExpr(e.args[0]!);
          code.localSet(x);
          if (e.fn === "error.domHasCause") this.emitDomexHasCauseInto(code, x);
          else this.emitDomexCauseInto(code, x);
          this.releaseScratch(errRef, x);
          return;
        }
        if (e.fn === "json.parse") {
          // The parser returns normally with the cell set on a syntax
          // error (or the depth cap's RangeError), so the call site owns
          // the pending check — the walkers' discipline.
          this.walkExpr(e.args[0]!);
          code.call(this.json.parse());
          this.emitPendingCheck();
          return;
        }
    }
    return false;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../../emitter.js" {
  interface Assembler {
    walkLibCallIslandInspect: (typeof libCallIslandInspectPart)["walkLibCallIslandInspect"];
  }
}
