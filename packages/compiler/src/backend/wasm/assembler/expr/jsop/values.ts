/* Assembler part: walkExprValue's jsOp arms for truthiness, typeof and
 * String(), property and index reads and writes, literals, the
 * operators, instanceof and optional method calls.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr } from "../../../../../ir/nodes.js";
import { DK, DYN_KIND, DYN_REF } from "../../../dynb/layout.js";
import { emitDynArrLit } from "../../../dyn-arr-lit.js";
import { icCacheableKey } from "../../../ic-read.js";
import { emitFlatCast } from "../../../stringsb/flat.js";
import { I32 } from "../../../module.js";
import type { WExpr } from "../../../smb/wir.js";
import type { Assembler } from "../../../emitter.js";
import type { PartMethods } from "../../../../../partial-class/install-part.js";

export const jsOpValuesPart = {
  /** walkExprValue's jsOp arms for truthiness, typeof and String(),
   * property and index reads and writes, literals, the operators,
   * instanceof and optional method calls: a segment of its switch on the
   * op (unit E10b cut it into ordered segments). walkExprValue routes
   * each of this switch's ops here. */
  walkJsOpValues(e: WExpr): void {
    const code = this.fn.code;
    switch (e.kind) {
      case "jsOp": {
        const op = e.op;
        switch (op) {
          case "truthy": {
            // scr_dyn_truthy — total, never throws (the JSVAL arm dyn.ts
            // carries is dead: no dyn box is ever tagged DK.JSVAL here).
            this.walkExpr(e.args[0]!);
            code.call(this.dyn.truthy());
            return;
          }
          case "typeof": {
            // scr_dyn_typeof — total, never throws (same dead-JSVAL-arm
            // reasoning as truthy).
            this.walkExpr(e.args[0]!);
            code.call(this.dyn.typeOf());
            return;
          }
          case "toStr": {
            // `String(u)` over the dyn tree, with GH #134's object
            // protocol: a `toString` / `valueOf` member is called (dyn.ts
            // toStrUser), its throw propagates.
            this.walkExpr(e.args[0]!);
            code.call(this.dyn.toStrUser());
            this.emitPendingCheck();
            return;
          }
          case "getProp": {
            // `name` carries the property (a compile-time string, not an
            // arg — nodes.ts's jsOp doc). keyGet MAY THROW (a nullish
            // receiver), so the call site owns the pending check —
            // exactly the existing dynKeyGet route-through's shape.
            //
            // F1 (increment 21 review): `name` may ALSO be a real
            // prototype member this tier does not model — protoFenceGet
            // PropHelper's own header has the full per-kind rule. It is
            // only reached when `name` matches at least one closed
            // table; every OTHER name (the overwhelming majority — plain
            // object fields, PLUS "length"/canonical indices on ARR/STR
            // and "name"/"length" on FUNC, S020 — none of those are
            // members of any table below) keeps this exact call shape,
            // unchanged: the modeled names never even reach the fence
            // helper, let alone need a runtime check for them there.
            if (e.name === undefined) throw new Error("emitter bug: jsOp getProp without a name");
            const name = e.name;
            if (e.crossing === true && this.marksForCrossing()) {
              code.i32Const(1);
              code.globalSet(this.crossingBegunGlobal());
            }
            // "__proto__"/"caller"/"arguments" ride the gate as SPECIAL
            // names rather than table members (review round 3, R1/R2):
            // they are ACCESSORS (an own-property/proto pair, or a
            // strict-mode throwing accessor), never function-valued, so
            // the function-shaped tables below cannot correctly hold
            // them without lying about what those tables mean. All three
            // are real, Node-measured own/chain members that this tier
            // does not model — S015 does not excuse silently answering
            // undefined for jsval any more than it does for a tabled
            // method name (this case's own header comment already makes
            // that argument for the tables; it applies identically here).
            this.walkExpr(e.args[0]!);
            if (name === "length") {
              // Unit H: an island ARRAY's length (the `any[]` loop bound)
              // straight off its vector; every other kind keeps keyGet.
              const dynRef = this.dyn.dynRef();
              const r = this.acquireScratch(dynRef);
              code.localSet(r);
              code.localGet(r);
              code.structGet(this.dyn.dynT(), DYN_KIND);
              code.i32Const(DK.ARR);
              code.i32Eq();
              this.openIfResult(dynRef);
              this.dyn.boxSureNum(code, (c) => {
                if (this.viewsLive) {
                  // An array view's length is its accessor's.
                  this.dyn.isView(c, (x) => x.localGet(r));
                  c.ifResult(I32);
                  c.localGet(r);
                  c.call(this.dyn.viewLen());
                  c.else_();
                  this.dyn.arrLen(c, (x) => this.dyn.arrPayload(x, (y) => y.localGet(r)));
                  c.end();
                } else {
                  this.dyn.arrLen(c, (x) => this.dyn.arrPayload(x, (y) => y.localGet(r)));
                }
                c.f64ConvertI32U();
              });
              code.else_();
              code.localGet(r);
              this.emitDynGetProp(code, name, this.ctorKeepsUndefined(e.loc), e.loc);
              this.close();
              this.releaseScratch(dynRef, r);
              this.emitPendingCheck();
              return;
            }
            this.emitDynGetProp(code, name, this.ctorKeepsUndefined(e.loc), e.loc);
            this.emitPendingCheck();
            return;
          }
          case "setProp": {
            if (e.name === undefined) throw new Error("emitter bug: jsOp setProp without a name");
            if (icCacheableKey(e.name)) {
              // U8c: a literal-key write through the store cache.
              this.emitIcSet(e.name, (e as { sloppy?: boolean }).sloppy === true, e.args[0]!, e.args[1]!);
              this.emitPendingCheck();
              return;
            }
            this.walkExpr(e.args[0]!);
            this.pushStrLit(e.name);
            this.walkExpr(e.args[1]!);
            code.call((e as { sloppy?: boolean }).sloppy === true ? this.dyn.sloppySet() : this.dyn.keySet());
            this.emitPendingCheck();
            return;
          }
          case "getIdx": {
            // Unit H: `any[]` IS the island array, so `xs[i]` over a
            // number index is the hot path — an ARR receiver with an
            // in-range integral index reads its slot directly; everything
            // else takes the generic key route below.
            if (e.args[1]!.kind === "jsMarshal" && e.args[1]!.value.type.kind === "f64") {
              this.loopNum.emitNumIndex(e.args[0]!, e.args[1]!.value, null);
              return;
            }
            // The index is a full jsval (validate.ts: every jsOp arg is
            // jsval-typed) — emitJsvalIndexKeyString reduces it to the
            // strRef keyGet wants; keyGet's OWN canonIdx call handles the
            // ARR-vs-OBJ dispatch, so no numeric special-case belongs
            // here.
            this.walkExpr(e.args[0]!);
            this.emitJsvalIndexKeyString(e.args[1]!);
            code.i32Const(0);
            code.call(this.dyn.keyGet());
            this.emitPendingCheck();
            return;
          }
          case "setIdx": {
            const sloppyWrite = (e as { sloppy?: boolean }).sloppy === true;
            if (!sloppyWrite && e.args[1]!.kind === "jsMarshal" && e.args[1]!.value.type.kind === "f64") {
              this.loopNum.emitNumIndex(e.args[0]!, e.args[1]!.value, e.args[2]!);
              return;
            }
            this.walkExpr(e.args[0]!);
            this.emitJsvalIndexKeyString(e.args[1]!);
            this.walkExpr(e.args[2]!);
            code.call(sloppyWrite ? this.dyn.sloppySet() : this.dyn.keySet());
            this.emitPendingCheck();
            return;
          }
          case "objLit": {
            // Args alternate key/value jsvals, keys ALREADY marshaled
            // strings (nodes.ts's objLit doc) — unbox the key directly
            // (STR-kind by frontend construction) rather than routing
            // through the general index-key reducer. Never throws
            // (pure construction; objPut/pushNewObj cannot fail).
            //
            // Review round 3, R3: a LITERAL "__proto__" key is NOT an
            // ordinary own entry in real JS — `{__proto__: v}` is the
            // spec's prototype-SETTER special form (a non-object `v` is
            // a silent no-op; the object's prototype never changes and
            // no own property named "__proto__" is ever created), where
            // this tier's objPut would otherwise store it as a plain own
            // entry (measured: `{__proto__: 5}.__proto__` answers
            // "number" here, "object" on BOTH Node and the C reference —
            // a wasm-ALONE divergence, unlike the R1 getProp-side
            // "__proto__" fence, which matches C/Node's own silent-
            // divergence-free need for a LOUD stance since S015 does not
            // extend to jsval). Refused at COMPILE TIME, not a runtime
            // fence: every objLit key is statically known here (every
            // producer builds it as `jsMarshal(strLit(name))` — lower-
            // exprs.ts's pushProp, lowerer.ts's recordToJsvalHelper,
            // lowering/island/'s namespace/object-literal builders, all
            // four checked), so the earliest possible loudness applies,
            // and it collapses the read-side asymmetry a runtime-only
            // fence would leave (`{__proto__:5}.__proto__` vs
            // `{plain:1}.__proto__` behaving differently is exactly the
            // shape a compile-time refusal on the WRITE side avoids by
            // construction — the value never gets stored to begin with).
            // The COMPUTED-key variant (`{[k]: v}` where the checker
            // cannot see the key's runtime value at all, "__proto__"
            // included) already refuses upstream, at the frontend
            // (SC1090, lowering/exprs/expr-island-literal.ts and lowering/island/fetch.ts's own "this
            // property form" fences on non-identifier/non-string-literal
            // keys) — this is the LITERAL-key sibling of that same
            // boundary, just enforced here because the literal form
            // otherwise compiles fine as an ordinary key.
            for (let i = 0; i + 1 < e.args.length; i += 2) {
              const keyArg = e.args[i]!;
              if (keyArg.kind === "jsMarshal" && keyArg.value.kind === "strLit" && keyArg.value.value === "__proto__") {
                this.refuse("jsOp:objLit-proto-key", e.loc);
                code.unreachable();
                return;
              }
            }
            const o = this.acquireScratch(this.dyn.objRef());
            const litFields: { key: IrExpr; value: IrExpr }[] = [];
            for (let i = 0; i + 1 < e.args.length; i += 2) litFields.push({ key: e.args[i]!, value: e.args[i + 1]! });
            if (this.emitLitShaped(litFields, o)) {
              // U8c: built through the site's final shape (lit-shape.ts).
              this.dyn.boxObj(code, (c) => c.localGet(o));
              this.releaseScratch(this.dyn.objRef(), o);
              return;
            }
            this.dyn.pushNewObj(code, false);
            code.localSet(o);
            const dynT = this.dyn.dynT();
            for (let i = 0; i + 1 < e.args.length; i += 2) {
              code.localGet(o);
              this.walkExpr(e.args[i]!);
              code.structGet(dynT, DYN_REF);
              emitFlatCast(code, this.strType);
              this.walkExpr(e.args[i + 1]!);
              code.call(this.dyn.objPut());
            }
            this.dyn.boxObj(code, (c) => c.localGet(o));
            this.releaseScratch(this.dyn.objRef(), o);
            return;
          }
          case "arrLit": {
            // Args are the elements, already jsvals. Never throws.
            const a = this.acquireScratch(this.dyn.arrRef());
            emitDynArrLit(this.dyn, code, this.vecs.newLen(this.dynVecInfo()), a, e.args, e.holes, (el) => this.walkExpr(el));
            this.releaseScratch(this.dyn.arrRef(), a);
            return;
          }
          case "undefLit":
            code.globalGet(this.dyn.undefinedGlobal());
            return;
          case "nullLit":
            code.globalGet(this.dyn.nullGlobal());
            return;
          // Increment 21 stage B: the coercion ops, over jsval ≡ dyn
          // payloads, JS-exact (ToPrimitive/ToNumber/ToString via
          // jsToNumber/dyn.toStr, never engine hooks — this closed
          // island world has none, so the "default"/"number" ToPrimitive
          // hints land the SAME place, see jsToNumber's own header).
          // Board #251 changed the picture for the arithmetic and
          // relational ops: each operand first runs %w.dyn.toPrimNum,
          // which CALLS an object's own valueOf / toString and propagates
          // its throw (a pending check after each operand). The rest of
          // the conversion cannot throw (strToNum's own grammar failures
          // are NaN, not exceptions; jsPowHelper computes every operand
          // pair). Every op still seeds may-throw in the IR contract
          // (nodes.ts:4864) for uniformity with the native/engine lanes;
          // this static implementation is STRONGER (§8's "objLit cannot
          // run engine getters" precedent, same shape here).
          case "add": {
            // U8a (loop-num.ts): a typed-number or `length` operand stays
            // unboxed when both operands are numbers.
            if (this.loopNum.applies(e.args)) {
              this.loopNum.emitArith("add", e.args, e.loc);
              return;
            }
            // Board #251: both operands evaluate, then each runs
            // ToPrimitive (an own valueOf / toString is called, its throw
            // propagates) left to right, before the string-or-number
            // decision — the engine's order on the native lanes.
            this.walkExpr(e.args[0]!);
            const a = this.acquireScratch(this.dyn.dynRef());
            code.localSet(a);
            this.walkExpr(e.args[1]!);
            const b = this.acquireScratch(this.dyn.dynRef());
            code.localSet(b);
            this.emitDynArithLocals("add", a, b);
            this.releaseScratch(this.dyn.dynRef(), a);
            this.releaseScratch(this.dyn.dynRef(), b);
            return;
          }
          case "sub": case "mul": case "div": case "mod": {
            if (this.loopNum.applies(e.args)) {
              this.loopNum.emitArith(op, e.args, e.loc);
              return;
            }
            this.walkExpr(e.args[0]!);
            const a = this.acquireScratch(this.dyn.dynRef());
            code.localSet(a);
            this.walkExpr(e.args[1]!);
            const b = this.acquireScratch(this.dyn.dynRef());
            code.localSet(b);
            this.emitDynArithLocals(op, a, b);
            this.releaseScratch(this.dyn.dynRef(), a);
            this.releaseScratch(this.dyn.dynRef(), b);
            return;
          }
          case "pow": {
            this.walkExpr(e.args[0]!);
            const a = this.acquireScratch(this.dyn.dynRef());
            code.localSet(a);
            this.walkExpr(e.args[1]!);
            const b = this.acquireScratch(this.dyn.dynRef());
            code.localSet(b);
            this.emitDynToNumericInPlace(a);
            this.emitDynToNumericInPlace(b);
            this.openBigDyn(a, b, this.dyn.dynRef(), () => code.call(this.bigDynArithFn("pow")));
            this.dyn.boxSureNum(code, (c) => {
              c.localGet(a);
              c.call(this.jsToNumberHelper());
              c.localGet(b);
              c.call(this.jsToNumberHelper());
              c.call(this.jsPowHelper());
            });
            this.closeBigDyn(true);
            this.releaseScratch(this.dyn.dynRef(), a);
            this.releaseScratch(this.dyn.dynRef(), b);
            return;
          }
          case "plus": {
            // ToNumber with the object protocol (%w.dyn.toNumber: an own
            // valueOf/toString is called, its throw propagates; a Symbol
            // or BigInt answer throws) -- the conversion a Math member's
            // island argument rides too (lowering/island/method-calls.ts
            // lowerMathArgs, board #263).
            this.walkExpr(e.args[0]!);
            const a = this.acquireScratch(this.dyn.dynRef());
            code.localSet(a);
            this.dyn.boxSureNum(code, (c) => {
              c.localGet(a);
              c.call(this.dynToNumberFn());
            });
            this.emitPendingCheck();
            this.releaseScratch(this.dyn.dynRef(), a);
            return;
          }
          case "neg": {
            // ToNumeric with the object protocol: a BigInt answer (the
            // value's own, or its valueOf's) negates as a BigInt.
            this.walkExpr(e.args[0]!);
            const a = this.acquireScratch(this.dyn.dynRef());
            code.localSet(a);
            this.emitDynToNumericInPlace(a);
            this.openBigDyn(a, a, this.dyn.dynRef(), () => code.call(this.bigDynArithFn("neg")));
            this.dyn.boxSureNum(code, (c) => {
              c.localGet(a);
              c.call(this.jsToNumberHelper());
              c.f64Neg();
              if (this.undefSlots) this.emitNegatedNaN(c);
            });
            this.closeBigDyn(false);
            this.releaseScratch(this.dyn.dynRef(), a);
            return;
          }
          // lt/le/gt/ge/eq/neq's RESULT KIND is "bool" (jsOpResultKind,
          // nodes.ts:4986), NOT "jsval" — a raw unboxed i32 (mapType(bool)
          // = I32), same representation `<` on typed numbers already
          // uses. EARLIER DRAFT BUG (caught by actual compile+run, not
          // just tsc): these arms originally routed their i32 result
          // through `dyn.boxBool`, producing a boxed `$dyn` struct where
          // the caller (whatever consumes this jsOp's "bool"-typed
          // result — here, console.log's boolean formatter) expects a
          // bare i32. WebAssembly's own validator caught it exactly
          // ("local.set[0] expected type i32, found struct.new") — a
          // real, if late, backstop for the "never miscompile" rule.
          case "lt": case "le": case "gt": case "ge": {
            // U8a (loop-num.ts): `i < xs.length` and its kin compare in
            // f64 when both operands are numbers, with no box built.
            if (this.loopNum.applies(e.args)) {
              this.loopNum.emitRel(op, e.args, e.loc);
              return;
            }
            this.walkExpr(e.args[0]!);
            const a = this.acquireScratch(this.dyn.dynRef());
            code.localSet(a);
            this.walkExpr(e.args[1]!);
            const b = this.acquireScratch(this.dyn.dynRef());
            code.localSet(b);
            this.emitDynRelLocals(op, a, b);
            this.releaseScratch(this.dyn.dynRef(), a);
            this.releaseScratch(this.dyn.dynRef(), b);
            return;
          }
          case "eq": case "neq": {
            // CORRECTION against the design doc's draft (which called
            // these "loose eq/neq" — WRONG, measured and now fixed):
            // the C reference was authoritative here and unambiguous —
            // the deleted C runtime's SCR_JSOP_EQ/NEQ were commented
            // "strict ==="/"strict !==" verbatim, and its jsval compare
            // called an engine helper closure at that op index. Empirically
            // confirmed too: `a === b` on two jsval operands lowers to
            // jsOp:eq (walkExpr dump), and every corpus program that
            // reaches "eq"/"neq" spells `===`/`!==` in source (grepped
            // all six: 1587/2074/2365/2578/2667/768 plus 2581/2583's
            // `!==`) — none spell `==`/`!=`. Using loose equality here
            // would have been a REAL correctness bug, not just extra
            // unneeded generality: `x === undefined` must answer false
            // when x is null (strict), which loose equality gets wrong
            // (null == undefined is true). So this is a straight
            // `dyn.strictEq()` call — the SAME, already-tested machinery
            // the checked-dynamic world's own `===` already uses; no new
            // coercion logic needed at all for this op.
            // U8a (loop-num.ts): `x === null` / `x === undefined` is a
            // kind test, with no call.
            if (this.loopNum.emitNullishEq(op === "neq", e.args)) return;
            this.walkExpr(e.args[0]!);
            const a = this.acquireScratch(this.dyn.dynRef());
            code.localSet(a);
            this.walkExpr(e.args[1]!);
            const b = this.acquireScratch(this.dyn.dynRef());
            code.localSet(b);
            code.localGet(a);
            code.localGet(b);
            code.call(this.dyn.strictEq());
            if (op === "neq") code.i32Eqz();
            this.releaseScratch(this.dyn.dynRef(), a);
            this.releaseScratch(this.dyn.dynRef(), b);
            return;
          }
          // Zero measured need across the 64 (op census: instanceOf/not/
          // iterNew/optCallMethod all count=0) — named arms so a future
          // producer cannot silently fall into a bare-else, but no
          // machinery is built for them yet; same stable "expr:jsOp"
          // bucket as every other still-unimplemented op below (bucket
          // names are census currency — see the header this replaces).
          case "instanceOf": {
            // Unit U4: the prototype-chain walk (om/construct.ts instanceOf).
            this.walkExpr(e.args[0]!);
            this.walkExpr(e.args[1]!);
            code.call(this.dyn.om.instanceOf());
            this.emitPendingCheck();
            return;
          }
          case "not":
          case "iterNew":
          case "optCallMethod":
            this.refuse(`expr:${e.kind}`, e.loc);
            code.unreachable();
            return;
        }
      }
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../../emitter.js" {
  interface Assembler {
    walkJsOpValues: (typeof jsOpValuesPart)["walkJsOpValues"];
  }
}
