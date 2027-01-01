/* Assembler part: walkExprValue's arms for the string intrinsics,
 * caught-value tests, narrowing and checks, and the dyn boundary
 * (dynFrom, dynCheck).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { DK, DYN_KIND, DYN_NUM, DYN_REF } from "../../dynb/layout.js";
import { emitFlatCast, emitIfFlat } from "../../stringsb/flat.js";
import type { WinForm } from "../../slices.js";
import { F64, I32 } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import { EXC_F64, EXC_BOOL, EXC_STR, STR_VAL } from "../consts/layout.js";
import { mayBeSlotUndef } from "../ir-facts.js";
import { VIEW_PRODUCER_METHODS, VIEW_READER_METHODS } from "../string-prescan.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const exprCaughtBoundaryPart = {
  /** walkExprValue's arms for the string intrinsics, caught-value tests,
   * narrowing and checks, and the dyn boundary (dynFrom, dynCheck): a
   * segment of its switch (unit E10 cut it into ordered segments).
   * walkExprValue routes each of this switch's labels here. */
  walkExprCaughtBoundary(e: WExpr): void {
    const code = this.fn.code;
    switch (e.kind) {

      /* The UTF-16-exact string method surface, direct over the faithful
       * (array i16) storage (strings.ts — the former C runtime's clamps with
       * the UTF-8 walking deleted). toLowerCase/toUpperCase route through
       * casing.ts — ECMA Default Case Conversion via the ported libunicode
       * tables (increment 20 stage B; stage A landed the builder gated
       * behind this same refusal, closed until the full surface's pin
       * suite was green). */
      case "strIntrinsic": {
        if (e.undefOob !== undefined && this.undefSlots) {
          // Unit U (SEMANTICS.md S119): s[i] / s.at(i) past the end.
          const { undefOob: mode, ...plain } = e;
          this.walkExpr(plain as WExpr);
          const r = this.acquireScratch(this.strRef);
          code.localTee(r);
          code.arrayLen();
          code.i32Eqz();
          if (mode === "index") {
            const x = this.acquireScratch(F64);
            this.walkExpr(e.args[0]! as WExpr);
            code.localTee(x);
            code.localGet(x);
            code.f64Trunc();
            code.f64Ne();
            code.i32Or();
            this.releaseScratch(F64, x);
          }
          this.openIfResult(this.strRef);
          code.refNull(this.strType);
          code.else_();
          code.localGet(r);
          this.close();
          this.releaseScratch(this.strRef, r);
          return;
        }
        const m = e.method;
        // Captured before the switch: with every `m` member now handled
        // by an explicit case (toLowerCase/toUpperCase joined the rest
        // this stage), the switch is fully exhaustive over `e`'s
        // discriminated-union type too, so `e` itself narrows to `never`
        // in the default arm below — `e.loc` there would not typecheck.
        const loc = e.loc;
        if (m === "length") {
          // O(1) on either shape (strings unit S2): never flattens.
          this.emitStrValueLength(e.receiver);
          code.f64ConvertI32S();
          return;
        }
        if (this.strViewsLive && VIEW_PRODUCER_METHODS.has(m)) {
          // VALUE position (walkExpr took the flat form): a view at 13
          // units or more (strings unit S3, slices.ts).
          this.emitSliceOp(e, true);
          return;
        }
        // The window readers take the receiver's value when it may be a
        // view (strings unit S3): read in place, never materialised.
        const recv = this.strViewsLive && VIEW_READER_METHODS.has(m) ? this.walkWindowOperand(e.receiver) : (this.walkExpr(e.receiver), "flat" as const);
        const v = recv === "value";
        const wf: WinForm = recv === "window" ? "W" : "V";
        const argOr = (i: number, dflt: number): void => {
          const a = e.args[i];
          if (a !== undefined) this.walkExpr(a);
          else code.f64Const(dflt);
        };
        switch (m) {
          case "charCodeAt":
          case "charAt":
          case "cpAt": {
            const flatH = m === "charCodeAt" ? this.strs.charCodeAt() : m === "charAt" ? this.strs.charAt() : this.strs.cpAt();
            if (recv === "window") {
              this.walkExpr(e.args[0]!);
              code.call(m === "charCodeAt" ? this.slices.charCodeAt("W") : m === "charAt" ? this.slices.charAt("W") : this.slices.cpAt("W"));
              return;
            }
            if (!v) {
              this.walkExpr(e.args[0]!);
              code.call(flatH);
              return;
            }
            // A value receiver (strings unit S3): the flat test inlined —
            // a flat array takes the flat helper, only a view or a rope
            // the window helper (a lexer's charCodeAt loop pays a test,
            // not a call into the dispatch).
            const viewH = m === "charCodeAt" ? this.slices.charCodeAt() : m === "charAt" ? this.slices.charAt() : this.slices.cpAt();
            const r = this.acquireScratch(STR_VAL);
            code.localSet(r);
            const x = this.acquireScratch(F64);
            this.walkExpr(e.args[0]!);
            code.localSet(x);
            emitIfFlat(
              code,
              this.strType,
              r,
              m === "charCodeAt" ? F64 : this.strRef,
              () => {
                code.localGet(x);
                code.call(flatH);
              },
              () => {
                code.localGet(x);
                code.call(viewH);
              },
            );
            this.releaseScratch(F64, x);
            this.releaseScratch(STR_VAL, r);
            return;
          }
          case "indexOf":
            this.walkExpr(e.args[0]!);
            argOr(1, 0);
            code.call(recv !== "flat" ? this.slices.indexOf(wf) : this.strs.indexOf());
            return;
          case "includes":
            // The position form is indexOf's clamp exactly (the spec
            // routes both through StringIndexOf): found ⇔ index != -1.
            this.walkExpr(e.args[0]!);
            argOr(1, 0);
            code.call(recv !== "flat" ? this.slices.indexOf(wf) : this.strs.indexOf());
            code.f64Const(-1);
            code.f64Ne();
            return;
          case "startsWith":
            // The prefix match IS matchAt anchored at 0.
            this.walkExpr(e.args[0]!);
            code.i32Const(0);
            code.call(recv !== "flat" ? this.slices.matchAt(wf) : this.strs.matchAt());
            return;
          case "endsWith":
            this.walkExpr(e.args[0]!);
            code.call(recv !== "flat" ? this.slices.endsWith(wf) : this.strs.endsWith());
            return;
          case "slice":
            argOr(0, 0);
            argOr(1, Number.POSITIVE_INFINITY);
            code.call(this.strs.slice());
            return;
          case "substring":
            this.walkExpr(e.args[0]!);
            argOr(1, Number.POSITIVE_INFINITY);
            code.call(this.strs.substring());
            return;
          case "repeat":
            this.walkExpr(e.args[0]!);
            code.call(this.strs.repeat());
            this.emitPendingCheck();
            return;
          case "trim":
            code.call(this.strs.trim("both"));
            return;
          case "trimStart":
            code.call(this.strs.trim("start"));
            return;
          case "trimEnd":
            code.call(this.strs.trim("end"));
            return;
          case "split":
            this.walkExpr(e.args[0]!);
            code.call(this.strs.split());
            return;
          case "padStart":
            this.walkExpr(e.args[0]!);
            this.walkExpr(e.args[1]!);
            code.i32Const(1);
            code.call(this.strs.pad());
            return;
          case "padEnd":
            this.walkExpr(e.args[0]!);
            this.walkExpr(e.args[1]!);
            code.i32Const(0);
            code.call(this.strs.pad());
            return;
          case "isWellFormed":
            code.call(this.strs.isWellFormed());
            return;
          case "toWellFormed":
            code.call(this.strs.toWellFormed());
            return;
          case "localeCompare":
            // ICU's root collation (collation.ts, SEMANTICS.md S120)
            this.walkExpr(e.args[0]!);
            code.call(this.collation.compare());
            code.f64ConvertI32S();
            return;
          case "localeCompareBase":
            // the same collation at primary strength ({ sensitivity: "base" })
            this.walkExpr(e.args[0]!);
            code.call(this.collation.compare(true));
            code.f64ConvertI32S();
            return;
          case "toLowerCase":
            code.call(this.casing.toLowerCase());
            return;
          case "toUpperCase":
            code.call(this.casing.toUpperCase());
            return;
          default: {
            const rest: never = m;
            void rest;
            this.refuse(`strIntrinsic:${String(m)}`, loc);
            code.unreachable();
            return;
          }
        }
      }

      /* Runtime tests on a catch binding: the primitive tests compare the
       * snapshot's kind tag (exactly what typeof observes); instanceof
       * tests an OBJ payload's class id against the BUILTIN error table —
       * the throw:class gate keeps every other class out of the cell, so
       * the id space is closed and %Error is simply "any OBJ". */
      case "caughtTest": {
        const exc = this.exc();
        if (e.test === "instanceof") {
          // ANY class: the test reads the interval the CELL recorded, so
          // it needs no struct and no vt — a standalone class answers
          // here exactly as a hierarchy member does.
          const meta = this.classes.meta(e.className ?? "");
          if (meta === undefined) {
            this.refuse(`caughtTest:instanceof:${e.className ?? "?"}`, e.loc);
            code.unreachable();
            return;
          }
          const c = this.acquireScratch(this.caughtRef());
          this.walkExpr(e.value);
          code.localSet(c);
          this.emitCaughtIsClass(meta, c, e.className ?? "", e.loc);
          this.releaseScratch(this.caughtRef(), c);
          if (e.negated === true) code.i32Eqz();
          return;
        }
        this.walkExpr(e.value);
        code.structGet(exc.caughtT, 0);
        code.i32Const(e.test === "number" ? EXC_F64 : e.test === "boolean" ? EXC_BOOL : EXC_STR);
        if (e.negated === true) code.i32Ne();
        else code.i32Eq();
        return;
      }

      /* Checker-trusted payload extraction (the frontend emits it only
       * under a proven test, so the read is kind-unchecked — the caught
       * analog of unionNarrow). Any class extracts as its OWN struct: the
       * builtin errors share errT, everything else casts to its own, and
       * the guard that proved the class is what makes the cast honest. */
      case "caughtNarrow": {
        const exc = this.exc();
        const t = e.type;
        if (t.kind === "f64") {
          this.walkExpr(e.value);
          code.structGet(exc.caughtT, 1);
          return;
        }
        if (t.kind === "bool") {
          this.walkExpr(e.value);
          code.structGet(exc.caughtT, 1);
          code.f64Const(0);
          code.f64Ne();
          return;
        }
        if (t.kind === "string") {
          this.walkExpr(e.value);
          code.structGet(exc.caughtT, 2);
          emitFlatCast(code, this.strType);
          return;
        }
        if (t.kind === "object") {
          const info = this.classInfo(t.className, e.loc);
          if (info === null) {
            code.unreachable();
            return;
          }
          const c = this.acquireScratch(this.caughtRef());
          this.walkExpr(e.value);
          code.localSet(c);
          this.emitCaughtInstance(c, t.className, info.struct);
          this.releaseScratch(this.caughtRef(), c);
          return;
        }
        // Every OBJECT narrowing is handled above, so what reaches here
        // is a payload kind with no catch-side representation at all.
        this.refuse(`caughtNarrow:${t.kind}`, e.loc);
        code.unreachable();
        return;
      }

      /* CHECKED payload extraction (`e as Error` — the `(e as Error).message`
       * idiom): the instanceof guard passes the payload through, every
       * other payload throws the catchable TypeError naming the class,
       * scr_caught_check_obj's message exactly (SEMANTICS.md S009 — Node
       * erases the cast). may-throw.ts seeds this node like a `throw`, so
       * the callers' pending checks come free. */
      case "caughtCheck": {
        const meta = this.classes.meta(e.className);
        const checked = this.classInfo(e.className, e.loc);
        if (meta === undefined || checked === null) {
          this.refuse("caughtCheck:class", e.loc);
          code.unreachable();
          return;
        }
        const c = this.acquireScratch(this.caughtRef());
        this.walkExpr(e.value);
        code.localSet(c);
        this.emitCaughtIsClass(meta, c, e.className, e.loc);
        this.openIfResult({ kind: "ref", nullable: true, typeIndex: checked.struct });
        // The interval guard just proved the class, so the cast is honest.
        this.emitCaughtInstance(c, e.className, checked.struct);
        code.else_();
        // GH #86 review (SEMANTICS.md S009, S122): Node erases `as`, so a
        // failed checked cast is a check Node never makes — it ENDS the
        // program. The '%' prefix is on RUNTIME class names only — a user
        // class keeps its own spelling (the C emitter's conditional strip).
        const castMsg = `caught value is not an instance of ${e.className.startsWith("%") ? e.className.slice(1) : e.className} (checked cast)`;
        this.emitFenceFatal(code, (x) => this.pushStrLitInto(x, castMsg), "SC1100");
        this.close();
        this.releaseScratch(this.caughtRef(), c);
        return;
      }

      /* Static → checked-dynamic conversion: the C emitter's per-type
       * to-dyn walkers (sc_td_N, emit-walkers.ts), SCALAR arms. C
       * allocates a node per conversion; here the box is a `struct.new`
       * and the two unit conversions are the interned immortals, so
       * `dynFrom(undefined)` — by far the commonest form, since every
       * uninitialized implicit-any `let` lowers to one — costs a single
       * `global.get`. Composite sources need the deep walkers and
       * function sources the per-signature call thunks; each refuses
       * under its OWN name so the census names the shape that is missing,
       * not just "dynFrom". */
      case "dynFrom": {
        const vt = e.value.type;
        if (vt.kind === "f64" && this.isSureValue(e.value as WExpr)) {
          this.dyn.boxSureNum(code, () => this.walkExpr(e.value));
          return;
        }
        if (this.undefSlots && (vt.kind === "f64" || vt.kind === "bool" || vt.kind === "string" || (vt.kind === "symbol" && this.mayMiss.symbol === true)) && mayBeSlotUndef(e.value as WExpr)) {
          // Unit U (SEMANTICS.md S119): the slot's undefined crosses as the
          // dynamic undefined — through the helper, which tests for it.
          const h = this.dynFromHelper(vt, e.loc);
          if (h === null) {
            code.unreachable();
            return;
          }
          if (vt.kind === "string") this.walkValue(e.value);
          else this.walkExpr(e.value);
          code.call(h);
          return;
        }
        switch (vt.kind) {
          case "f64":
            this.dyn.boxNum(code, () => this.walkExpr(e.value));
            return;
          case "symbol":
            // a symbol boxes by reference (DK.SYMBOL: identity is the $sym)
            this.dyn.boxSym(code, () => this.walkExpr(e.value));
            return;
          case "bool":
            // A literal boxes to the interned instance: BOOL identity is
            // by VALUE (scr_dyn_strict_eq), so sharing is unobservable.
            if (e.value.kind === "boolLit") {
              code.globalGet(this.dyn.boolGlobal(e.value.value));
              return;
            }
            this.dyn.boxBool(code, () => this.walkExpr(e.value));
            return;
          case "string":
            this.dyn.boxStr(code, () => this.walkExpr(e.value));
            return;
          case "undefinedT":
          case "nullT": {
            // A unit VALUE is the literal and nothing else (nodes.ts: the
            // unit kinds live in union arms, and bare they are unitLit),
            // so there is no operand to evaluate — the conversion IS the
            // interned box. A unit-typed expression of any other shape
            // would have effects to run first, so it stays refused.
            if (e.value.kind !== "unitLit") {
              this.refuse(`dynFrom:${vt.kind}-expr`, e.loc);
              code.unreachable();
              return;
            }
            code.globalGet(vt.kind === "nullT" ? this.dyn.nullGlobal() : this.dyn.undefinedGlobal());
            return;
          }
          case "dyn":
            // Already dyn — the walkers' identity arm (a retain in C).
            this.walkExpr(e.value);
            return;
          case "object":
          case "record":
          case "array":
          case "union":
          case "promise":
          case "bytes":
          case "bigint":
          // INC-29 U1: a node:net Socket / Server, boxed by reference
          // (emitDynFromBody's own arm; refused outside a net module).
          case "netSocket":
          case "netServer":
          case "httpReq":
          case "httpRes":
          case "httpClientReq":
          case "procStream": {
            // The composite conversion is a per-typeKey WALKER (the C
            // emitter's sc_td_N): a deep copy for the structured kinds, a
            // reference box for a promise, the `%error` encoding for an
            // error instance — and, for bytes<u8> specifically, an ALIAS
            // rather than a copy (SEMANTICS.md S014's registered
            // exception; emitDynFromBody's own case has the full story).
            if (e.provenBuffer === true && vt.kind === "bytes" && vt.elem === "u8") {
              this.bytesMarks.boxU8(code, () => this.walkExpr(e.value), { proven: "yes" });
              return;
            }
            const h = this.dynFromHelper(vt, e.loc, e.ownKeys === true);
            if (h === null) {
              code.unreachable();
              return;
            }
            this.walkExpr(e.value);
            code.call(h);
            return;
          }
          case "func": {
            // The function boundary, IN direction. The closure comes from
            // walking the VALUE — the interned per-function global, or a
            // capturing env's struct.new — and never from the calling
            // ABI's dead ref.null argument (the boundary section's
            // hazard: two boxes over a null closure compare EQUAL).
            const box = this.dynFnBox(vt, e.loc);
            if (box === null) {
              code.unreachable();
              return;
            }
            this.walkExpr(e.value);
            // The name for `f.name` and the error texts. SEMANTICS.md
            // S020: `fnName` is the spelling of the BINDING this box is
            // built from, not the function's defined name, so an ALIAS or
            // a factory result carries the wrong one — Node fixes a name
            // at definition and never re-infers it. An anonymous value
            // stores NULL rather than "" — keyGet is where the empty
            // string appears, at read time.
            if (e.fnNameKey !== undefined) this.walkExpr(e.fnNameKey);
            else if (e.fnName !== undefined && e.fnName !== "") this.pushStrLitInto(code, e.fnName);
            else code.refNull(this.strType);
            if (e.srcText !== undefined) this.pushStrLitInto(code, e.srcText);
            else code.refNull(this.strType);
            code.i32Const(e.fnProto ?? 0);
            code.i32Const(e.fnLength ?? this.declaredArity(vt));
            code.call(box);
            return;
          }
          default:
            this.refuse(`dynFrom:${vt.kind}`, e.loc);
            code.unreachable();
            return;
        }
      }

      /* CHECKED extraction from a dyn value (`u as number`): the C
       * emitter's per-type check walkers (sc_dc_N), SCALAR arms. The kind
       * must match EXACTLY — no coercions — and a mismatch renders
       * "expected <want> at <path>, got <kind>" and throws the catchable
       * TypeError (SEMANTICS.md S009: `as` erases in Node and validates on
       * every tsinter backend, so the failure texts have no oracle but the
       * C emitter's). may-throw.ts seeds this node like a `throw`, so the
       * callers' pending checks come free. */
      case "dynCheck": {
        const t = e.type;
        if (t.kind === "dyn") {
          // An `unknown` target (a dyn record field): the subtree passes
          // through unvalidated — nothing to check, nothing to build.
          this.walkExpr(e.value);
          return;
        }
        const want =
          t.kind === "f64" ? { desc: "number", kind: DK.NUM, val: F64 }
          : t.kind === "bool" ? { desc: "boolean", kind: DK.BOOL, val: I32 }
          : t.kind === "string" ? { desc: "string", kind: DK.STR, val: this.strRef }
          : null;
        if (want === null) {
          if (
            t.kind === "record" ||
            t.kind === "array" ||
            t.kind === "union" ||
            t.kind === "func" ||
            t.kind === "bytes" ||
            t.kind === "bigint" ||
            // a symbol unwraps by reference (DK.SYMBOL's payload)
            t.kind === "symbol" ||
            // The %Error extraction after an `instanceof Error` narrow
            // (INC-27 U5); no other class reaches here from the frontend
            // (TypeError/RangeError narrows are board #189's front-end
            // error, user classes a named front-end refusal), and any
            // that did keeps refusing below.
            (t.kind === "object" && t.className === "%Error")
          ) {
            // The composite extraction is a per-typeKey WALKER (the C
            // emitter's sc_dc_N). It returns normally with the cell set on
            // failure — unlike the scalar path, which unwinds inline — so
            // the call site owns the pending check. A FUNC target rides
            // the same walker: it either unwraps the identical signature's
            // closure or mints the adapter, and only the kind guard throws.
            // A bytes<u8> target ALIASES rather than copies (SEMANTICS.md
            // S014's registered exception; emitDynCheckBody's own case has
            // the full story).
            const h = this.dynCheckHelper(t, e.loc);
            if (h === null) {
              code.unreachable();
              return;
            }
            this.walkExpr(e.value);
            code.refNull(this.dyn.pathT()); // the ROOT path: `$`
            code.call(h);
            this.emitPendingCheck();
            return;
          }
          this.refuse(`dynCheck:${t.kind}`, e.loc);
          code.unreachable();
          return;
        }
        const dynT = this.dyn.dynT();
        const dynRef = this.dyn.dynRef();
        const d = this.acquireScratch(dynRef);
        this.walkExpr(e.value);
        code.localSet(d);
        code.localGet(d);
        code.structGet(dynT, DYN_KIND);
        code.i32Const(want.kind);
        code.i32Eq();
        this.openIfResult(want.val);
        code.localGet(d);
        if (t.kind === "string") {
          code.structGet(dynT, DYN_REF);
          emitFlatCast(code, this.strType);
        } else {
          code.structGet(dynT, DYN_NUM);
          if (t.kind === "bool") {
            code.f64Const(0);
            code.f64Ne();
          }
        }
        code.else_();
        // Unit U (SEMANTICS.md S119): the typed slot holds undefined.
        if (this.undefSlots) {
          code.localGet(d);
          code.structGet(dynT, DYN_KIND);
          code.i32Const(DK.UNDEF);
          code.i32Eq();
          this.openIfResult(want.val);
          if (t.kind === "string") code.refNull(this.strType);
          else this.emitSlotUndef(t, e.loc);
          code.else_();
        }
        // The ROOT path (`$`): a scalar target names the whole value.
        // Nested walkers push real path nodes (stage 2) — the type and
        // its renderer exist now so that the message grammar is settled
        // before anything builds one.
        code.refNull(this.dyn.pathT());
        this.pushStrLit(want.desc);
        code.localGet(d);
        code.call(this.dyn.checkFail());
        // The unwind leaves the arm unreachable — wasm's polymorphic
        // stack supplies the block's result type from here.
        this.emitUnwind();
        if (this.undefSlots) this.close();
        this.close();
        this.releaseScratch(dynRef, d);
        return;
      }
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    walkExprCaughtBoundary: (typeof exprCaughtBoundaryPart)["walkExprCaughtBoundary"];
  }
}
