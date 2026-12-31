/* Assembler part: walkExprValue's arms for the literals, variable reads,
 * direct and closure calls, closures, the operators, increments,
 * assignment, ToBoolean, the logical and conditional operators and the
 * comma operator.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrExpr, typeKey, DYN, REF_TRUTHY_KINDS } from "../../../../ir/nodes.js";
import { foldNegation } from "../../../float-fold.js";
import { F64, I32, type ValType } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import { CANONICAL_NAN } from "../consts/layout.js";
import { type TypedDynResolution, isTypedDynResolution } from "../state.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const exprCorePart = {
  /** walkExprValue's arms for the literals, variable reads, direct and
   * closure calls, closures, the operators, increments, assignment,
   * ToBoolean, the logical and conditional operators and the comma
   * operator: a segment of its switch (unit E10 cut it into ordered
   * segments). walkExprValue routes each of this switch's labels here. */
  walkExprCore(e: WExpr): void {
    const code = this.fn.code;
    switch (e.kind) {
      case "boolLit":
        code.i32Const(e.value ? 1 : 0);
        return;
      case "numLit":
        code.f64Const(e.value);
        return;
      case "strLit":
        this.pushStrLit(e.value);
        return;
      case "varRef": {
        const global = this.globalById.get(e.localId);
        if (global !== undefined) {
          code.globalGet(this.globalIndex(global, e.loc));
          if (this.i32Plan.globals.has(e.localId)) code.f64ConvertI32S();
          return;
        }
        if (this.fn.i32Locals.has(e.localId)) {
          code.localGet(this.localIndex(e.localId));
          code.f64ConvertI32S();
          return;
        }
        const local = this.fn.localById.get(e.localId);
        if (local?.boxed === true) {
          const box = this.boxTypeForLocal(local);
          code.localGet(this.localIndex(e.localId));
          code.structGet(box, 0);
          if (local.tdz === true) {
            // A TDZ slot reads null until its source-position assign
            // runs: Node's exact catchable ReferenceError (the C
            // emitter's scr_throw_error_named site, ported — name
            // overrides on the %Error base; the builtin table has no
            // %ReferenceError). Scalar payloads unwrap their tdz
            // indirection after the test.
            code.refIsNull();
            this.openIf();
            this.emitSetCellErrorLit("%Error", "ReferenceError", `Cannot access '${local.name}' before initialization`, null);
            this.emitUnwind();
            this.close();
            code.localGet(this.localIndex(e.localId));
            code.structGet(box, 0);
            code.refAsNonNull();
            const inner = this.tdzInnerFor(this.mapTypeSoft(local.type));
            if (inner !== null) code.structGet(inner, 0);
            return;
          }
          return;
        }
        code.localGet(this.localIndex(e.localId));
        return;
      }
      case "call": {
        const callee = this.funcByName.get(e.callee);
        const index = this.funcIndexByName.get(e.callee);
        if (callee === undefined || index === undefined) {
          throw new Error(`call to unknown function "${e.callee}"`);
        }
        // Direct calls pass a null closure — the uniform-ABI dead arg.
        code.refNull(this.fnClosPair(callee).clos);
        // A class method called directly: its receiver (`this`) meets the
        // S119 (a) undefined-receiver fence like a virtual call's.
        const methodRecv = callee.params[0]?.localId === "this.0" && !e.callee.endsWith(".constructor") ? e.args[0] : undefined;
        const member = e.callee.slice(e.callee.lastIndexOf(".") + 1);
        if (methodRecv !== undefined && this.setterChecksLate(methodRecv, member, e.args[1])) {
          this.walkValue(methodRecv);
          this.walkSetterValue(methodRecv, member, e.args[1]!, code);
        } else {
          for (const a of e.args) {
            this.walkValue(a);
            if (a === methodRecv) this.emitUndefRecvFence(a, member, code);
          }
        }
        // GH #133: a plain call of a receiver-reading function runs with
        // `this` undefined, whatever call encloses it (thisReaders' doc).
        const plainThis = this.thisReaders.has(e.callee) && (e as { keepThis?: true }).keepThis !== true;
        if (plainThis) {
          code.globalGet(this.dyn.undefinedGlobal());
          code.call(this.dyn.thisPush());
        }
        code.call(index);
        if (plainThis) code.call(this.dyn.thisPop());
        if (this.mayThrow.has(e.callee)) this.emitPendingCheck();
        return;
      }

      case "closure": {
        const callee = this.funcByName.get(e.fnName);
        const index = this.funcIndexByName.get(e.fnName);
        if (callee === undefined || index === undefined) {
          throw new Error(`closure over unknown function "${e.fnName}"`);
        }
        this.mb.declareFuncRef(index);
        if (e.captures.length === 0) {
          // Interned: `f === f` is true for a top-level function value.
          const pair = this.fnClosPair(callee);
          const g = this.closInternGlobal(e.fnName, pair.clos);
          code.globalGet(g);
          code.refIsNull();
          this.openIf();
          code.refFunc(index);
          code.structNew(pair.clos);
          code.globalSet(g);
          this.close();
          code.globalGet(g);
          return;
        }
        // captures[] is in the CALLEE's captures order; each is a boxed
        // local of the creating function, whose slot IS the box ref.
        const env = this.envTypeFor(callee);
        code.refFunc(index);
        if (callee.adapterOf !== undefined) {
          // an adapter's field 1: the function it wraps, out of its box
          const at = (callee.captures ?? []).findIndex((c) => c.localId === callee.adapterOf);
          const wrapped = callee.locals.find((l) => l.id === callee.adapterOf);
          if (at < 0 || wrapped === undefined) throw new Error(`emitter bug: adapterOf "${callee.adapterOf}" is not a capture of ${callee.name}`);
          code.localGet(this.localIndex(e.captures[at]!));
          code.structGet(this.boxTypeForLocal(wrapped), 0);
        }
        for (const capturedId of e.captures) code.localGet(this.localIndex(capturedId));
        code.structNew(env);
        return;
      }

      case "closureCapture": {
        const fn = this.funcByName.get(e.fnName);
        const local = fn?.locals.find((l) => l.id === fn.captures?.[e.index]?.localId);
        if (fn === undefined || local === undefined) throw new Error(`capture ${e.index} of unknown function "${e.fnName}"`);
        const env = this.envTypeFor(fn);
        this.walkExpr(e.closure);
        code.refCast(env);
        code.structGet(env, this.envCaptureField(fn, e.index));
        code.structGet(this.boxTypeForLocal(local), 0);
        return;
      }

      case "callValue": {
        const ct = e.callee.type;
        if (ct.kind !== "func") throw new Error("callValue on a non-func callee");
        const pair = this.closSigFor(ct, e.loc, false, true);
        if (pair === null) {
          code.unreachable();
          return;
        }
        const closRef: ValType = { kind: "ref", nullable: true, typeIndex: pair.clos };
        const c = this.acquireScratch(closRef);
        this.walkExpr(e.callee);
        // A function-typed slot holding undefined, called: Node's catchable
        // TypeError "<f> is not a function" — a named fence (S119 (a)).
        this.emitUndefRecvFence(
          e.callee as WExpr,
          "()",
          code,
          "calling a function-typed value holding undefined (Node throws a catchable TypeError: <the callee> is not a function — SEMANTICS.md S119 (a))",
        );
        code.localSet(c);
        // Board #234: `r(x)` with `x` an `any` and `r` possibly a typed
        // settler (`new Promise<T>((r) => r(x))`): a held promise is
        // adopted before the cast — when the closure IS T's settler.
        const arg0 = e.args[0];
        const adopt =
          e.args.length === 1 && ct.ret.kind === "void" && isTypedDynResolution(arg0 ?? null) &&
          this.typedResolverKeys().has(typeKey(arg0!.type))
            ? this.adoptAsFn(arg0 as TypedDynResolution, e.loc)
            : null;
        if (adopt !== null && arg0 !== undefined && isTypedDynResolution(arg0)) {
          const val = this.mapTypeSoft(arg0.type);
          const { env } = this.settlerEnvFor(val, 1);
          const dynRef = this.dyn.dynRef();
          const d = this.acquireScratch(dynRef);
          this.walkExpr(arg0.value);
          code.localSet(d);
          code.localGet(c);
          code.refTest(env);
          this.openIfResult(I32);
          code.localGet(c);
          code.refCast(env);
          code.structGet(env, 1);
          code.localGet(d);
          code.call(adopt);
          code.else_();
          code.i32Const(0);
          this.close();
          code.i32Eqz();
          this.openIf();
          code.localGet(c);
          this.walkExpr({ ...arg0, value: { kind: "%wasm.scratch", index: d, type: DYN, loc: arg0.value.loc } as unknown as IrExpr });
          code.localGet(c);
          code.structGet(pair.clos, 0);
          code.callRef(pair.fn);
          if (this.mayThrowIndirect) this.emitPendingCheck();
          this.close();
          this.releaseScratch(dynRef, d);
          this.releaseScratch(closRef, c);
          return;
        }
        code.localGet(c); // arg0: the closure itself (selfRef, env)
        for (const a of e.args) this.walkValue(a);
        // A call through a function value is a plain call: in a module with
        // receiver-reading functions it runs with `this` undefined, never the
        // receiver of a method call around it (thisReaders' doc; the U2
        // review: `o.m = function () { const f = helper; return f(); }`).
        const plainThis = this.thisReaders.size > 0 && (e as { keepThis?: true }).keepThis !== true;
        if (plainThis) {
          code.globalGet(this.dyn.undefinedGlobal());
          code.call(this.dyn.thisPush());
        }
        const vouches = this.vouchesFor(e);
        if (vouches) {
          code.localGet(c);
          code.globalSet(this.vouchedGlobal());
        }
        code.localGet(c);
        code.structGet(pair.clos, 0);
        code.callRef(pair.fn);
        if (vouches) this.emitUnvouch(code);
        if (plainThis) code.call(this.dyn.thisPop());
        this.releaseScratch(closRef, c);
        // The indirect callee is unknown; one closure target that may
        // throw makes every callValue a check site (may-throw.ts's
        // `indirect` answer, the native rule).
        if (this.mayThrowIndirect) this.emitPendingCheck();
        return;
      }

      case "selfRef":
        // The running closure — arg0, exactly.
        code.localGet(0);
        return;

      case "bin":
        this.emitBin(e);
        return;

      case "unary":
        switch (e.op) {
          case "-": {
            // A literal-only negation folds as V8's parser folds it
            // (float-fold.ts; S036): the canonical NaN, not its negation.
            const negFolded = foldNegation(e);
            if (negFolded !== undefined) {
              code.f64Const(Number.isNaN(negFolded) ? CANONICAL_NAN : negFolded);
              return;
            }
            this.walkExpr(e.operand);
            code.f64Neg();
            if (this.undefSlots && !this.isQuietValue(e.operand as WExpr)) this.emitNegatedNaN();
            return;
          }
          case "!":
            this.walkCond(e.operand);
            code.i32Eqz();
            return;
          case "~":
            this.walkI32(e.operand);
            code.i32Const(-1);
            code.i32Xor();
            code.f64ConvertI32S();
            return;
        }
        return;

      case "incDec": {
        if (this.isI32Binding(e.localId)) {
          // Perf unit P1: an i32 binding (its range proves no overflow).
          const g = this.globalById.get(e.localId);
          const slot = g !== undefined ? this.globalIndex(g, e.loc) : this.localIndex(e.localId);
          const get = (): void => (g !== undefined ? code.globalGet(slot) : code.localGet(slot));
          if (!e.prefix) {
            get();
            code.f64ConvertI32S(); // the result: the old value
          }
          get();
          code.i32Const(1);
          if (e.op === "+") code.i32Add();
          else code.i32Sub();
          if (g !== undefined) code.globalSet(slot);
          else code.localSet(slot);
          if (e.prefix) {
            get();
            code.f64ConvertI32S();
          }
          return;
        }
        // Read, write ±1, yield old (postfix) or new (prefix). Locals use
        // tee / a stacked pre-read; globals re-read after the set (nothing
        // else can write between — single-threaded).
        const add = (): void => {
          code.f64Const(1);
          if (e.op === "+") code.f64Add();
          else code.f64Sub();
        };
        // Unit U (SEMANTICS.md S119): postfix yields ToNumeric(old) — the
        // f64 undefined becomes an ordinary NaN (× 1 is exact for every
        // other value, -0 included).
        const toNumeric = (): void => {
          if (!this.undefSlots) return;
          this.emitUndefPatternToNaN();
        };
        const global = this.globalById.get(e.localId);
        if (global !== undefined) {
          const idx = this.globalIndex(global, e.loc);
          if (e.prefix) {
            code.globalGet(idx);
            add();
            code.globalSet(idx);
            code.globalGet(idx);
          } else {
            code.globalGet(idx); // the result: the old value
            toNumeric();
            code.globalGet(idx);
            add();
            code.globalSet(idx);
          }
          return;
        }
        const local = this.fn.localById.get(e.localId);
        const idx = this.localIndex(e.localId);
        if (local?.boxed === true) {
          const box = this.boxTypeFor(F64);
          const n = this.acquireScratch(F64);
          if (e.prefix) {
            code.localGet(idx);
            code.localGet(idx);
            code.structGet(box, 0);
            add();
            code.localSet(n);
            code.localGet(n);
            code.structSet(box, 0);
            code.localGet(n); // the result: the new value
          } else {
            code.localGet(idx);
            code.structGet(box, 0);
            code.localSet(n); // the old value
            code.localGet(idx);
            code.localGet(n);
            add();
            code.structSet(box, 0);
            code.localGet(n); // the result: the old value
            toNumeric();
          }
          this.releaseScratch(F64, n);
          return;
        }
        if (e.prefix) {
          code.localGet(idx);
          add();
          code.localTee(idx);
        } else {
          code.localGet(idx); // the result: the old value
          toNumeric();
          code.localGet(idx);
          add();
          code.localSet(idx);
        }
        return;
      }

      case "assignExpr": {
        if (this.isI32Binding(e.localId)) {
          this.walkI32Exact(e.value);
          this.bindingSetValue(e.localId, e.loc, false, true);
          code.f64ConvertI32S();
          return;
        }
        // A string is assigned as a VALUE (strings unit S2); walkExpr
        // flattens the result only where it is read flat.
        if (this.nodesLive) this.walkValue(e.value);
        else this.walkExpr(e.value);
        const local = this.fn.localById.get(e.localId);
        if (local?.boxed === true) {
          const soft = this.mapTypeSoft(local.type);
          const box = this.boxTypeFor(soft);
          const v = this.acquireScratch(soft);
          code.localSet(v);
          code.localGet(this.localIndex(e.localId));
          code.localGet(v);
          code.structSet(box, 0);
          code.localGet(v); // the assigned value is the result
          this.releaseScratch(soft, v);
          return;
        }
        this.bindingSet(e.localId, e.loc, !this.nodesLive && e.value.type.kind === "string", true);
        return;
      }

      case "toBool": {
        const k = e.operand.type.kind;
        if (k === "bool") {
          this.walkExpr(e.operand);
          return;
        }
        if (k === "bigint") {
          // not 0n (a null slot is Unit U's undefined: falsy)
          this.walkExpr(e.operand);
          const s = this.acquireScratch(this.big.bigRef());
          code.localTee(s);
          code.refIsNull();
          this.openIfResult(I32);
          code.i32Const(0);
          code.else_();
          code.localGet(s);
          code.call(this.big.truthy());
          this.close();
          this.releaseScratch(this.big.bigRef(), s);
          return;
        }
        if (k === "classval" || REF_TRUTHY_KINDS.has(k)) {
          // Every object is truthy; evaluate for effects, answer true.
          // (A class-typed value is never null — null and undefined ride
          // unions, whose own helper answers for them. map/set have the
          // SAME gap — board #17, not this increment's.) Symbol (INC-27
          // U1): every symbol is truthy, unconditionally — there is no
          // falsy symbol in JS, described or not, registered or not — so
          // this is the SAME "evaluate, drop, answer true" shape, never a
          // real branch. Every other ref kind (a generator, map, promise,
          // ...) is an object too — board #204's kept operands reach them.
          this.walkExpr(e.operand);
          if (this.undefSlots && k !== "procStream") {
            // Unit U (SEMANTICS.md S119): the slot's undefined is null —
            // falsy; every object is still truthy.
            code.refIsNull();
            code.i32Eqz();
            return;
          }
          code.drop();
          code.i32Const(1);
          return;
        }
        if (k === "f64" || k === "string") {
          this.walkExpr(e.operand);
          const t = k === "f64" ? F64 : this.strRef;
          const s = this.acquireScratch(t);
          code.localSet(s);
          this.emitTruthiness(k, s);
          this.releaseScratch(t, s);
          return;
        }
        if (k === "union") {
          // The ARM value's ToBoolean via the per-union interned helper.
          const h = this.unionTruthyHelper(e.operand.type.unionId, e.loc);
          if (h === null) {
            code.unreachable();
            return;
          }
          this.walkExpr(e.operand);
          code.call(h);
          return;
        }
        this.refuse(`toBool:${k}`, e.loc);
        code.unreachable();
        return;
      }

      case "logical": {
        const k = e.type.kind;
        if (k === "union") {
          // Same value semantics with the per-union truthy helper as the
          // test; both operands carry the union type.
          const h = this.unionTruthyHelper(e.type.unionId, e.loc);
          if (h === null) {
            code.unreachable();
            return;
          }
          const t = this.unions.baseRef();
          this.walkExpr(e.left);
          const s = this.acquireScratch(t);
          code.localSet(s);
          code.localGet(s);
          code.call(h);
          this.openIfResult(t);
          if (e.op === "&&") this.walkExpr(e.right);
          else code.localGet(s);
          code.else_();
          if (e.op === "&&") code.localGet(s);
          else this.walkExpr(e.right);
          this.close();
          this.releaseScratch(t, s);
          return;
        }
        if (k === "dyn" || k === "jsval") {
          // Same value semantics over the checked-dynamic tree, with the
          // runtime ToBoolean (scr_dyn_truthy) as the test: the deciding
          // operand IS the result, and the untaken side never runs.
          // jsval ≡ dyn (increment 21): this arm was previously missing
          // a jsval case (measured — 763-any-flow.ts's `zero || name`,
          // `name && zero`, `zero && name` over `any`-typed operands all
          // fell through to the bare `logical:jsval` refusal below).
          // Structurally identical to the dyn arm — same dyn.truthy()
          // test, same short-circuit shape — since a jsval operand IS a
          // dyn box at runtime with no engine to ask separately.
          const t = this.dyn.dynRef();
          this.walkExpr(e.left);
          const s = this.acquireScratch(t);
          code.localSet(s);
          code.localGet(s);
          code.call(this.dyn.truthy());
          this.openIfResult(t);
          if (e.op === "&&") this.walkExpr(e.right);
          else code.localGet(s);
          code.else_();
          if (e.op === "&&") code.localGet(s);
          else this.walkExpr(e.right);
          this.close();
          this.releaseScratch(t, s);
          return;
        }
        if (k !== "f64" && k !== "string" && k !== "bool") {
          this.refuse(`logical:${k}`, e.loc);
          code.unreachable();
          return;
        }
        // JS value semantics: the result is the deciding operand itself,
        // so the left lands in a scratch its truthiness test reads and the
        // untaken side republishes.
        const t = k === "f64" ? F64 : k === "bool" ? I32 : this.strRef;
        this.walkExpr(e.left);
        const s = this.acquireScratch(t);
        code.localSet(s);
        this.emitTruthiness(k, s);
        this.openIfResult(t);
        if (e.op === "&&") this.walkExpr(e.right);
        else code.localGet(s);
        code.else_();
        if (e.op === "&&") code.localGet(s);
        else this.walkExpr(e.right);
        this.close();
        this.releaseScratch(t, s);
        return;
      }

      case "ternary": {
        if (e.type.kind === "void") {
          // Both arms are void calls (`c ? f() : g()` in statement
          // position) — a plain if.
          this.walkCond(e.cond);
          this.openIf();
          this.walkExpr(e.then);
          code.else_();
          this.walkExpr(e.else_);
          this.close();
          return;
        }
        const t = this.mapType(e.type, e.loc); // refusal names the missing representation
        if (t === null) {
          code.unreachable();
          return;
        }
        // A string ternary in value position keeps its arms as values
        // (strings unit S2: `s = c ? s + x : y + s` stays a node; walkExpr
        // has the flat twin).
        const arm = (x: WExpr): void => (this.nodesLive ? this.walkValue(x) : this.walkExpr(x));
        const global = this.globalReadOf(e);
        if (global !== null) {
          this.emitGlobalRead(global, t, () => arm(e.else_));
          return;
        }
        this.walkCond(e.cond);
        this.openIfResult(t);
        arm(e.then);
        code.else_();
        arm(e.else_);
        this.close();
        return;
      }

      case "seqExpr":
        this.walkBody(e.stmts);
        if (this.nodesLive) this.walkValue(e.result);
        else this.walkExpr(e.result);
        return;
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    walkExprCore: (typeof exprCorePart)["walkExprCore"];
  }
}
