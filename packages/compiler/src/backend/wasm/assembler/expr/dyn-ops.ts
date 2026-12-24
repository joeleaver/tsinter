/* Assembler part: walkExprValue's arms for dyn keyed reads, key tests,
 * scalar equality, destructuring checks, iteration, literals and calls.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { fnHas } from "../../dynb/conv-fn-members.js";
import { BUILTIN_PROTO_NAMES } from "../../dynb/names.js";
import { DK, DYN_KIND, DYN_NUM, DYN_REF, BUILTIN_OBJ_PROTO } from "../../dynb/layout.js";
import { bytesProtoLive, pushHasBytesLink } from "../../dynb/bytes-proto.js";
import { BUFFER_ONLY_METHODS, bufferCall } from "../../dyn-bytes-invoke.js";
import { emitLiteralByteArrayIn, pushIsByteArray } from "../../dynb/bytes-has.js";
import { emitDynArrLit } from "../../dyn-arr-lit.js";
import { DIRECT_MAX } from "../../ic-call.js";
import { icCacheableKey } from "../../ic-read.js";
import { emitFlatCast } from "../../stringsb/flat.js";
import { Code } from "../../code.js";
import { F64, I32 } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const exprDynOpsPart = {
  /** walkExprValue's arms for dyn keyed reads, key tests, scalar
   * equality, destructuring checks, iteration, literals and calls: a
   * segment of its switch (unit E10 cut it into ordered segments).
   * walkExprValue routes each of this switch's labels here. */
  walkExprDynOps(e: WExpr): void {
    const code = this.fn.code;
    switch (e.kind) {

      /* The type-independent keyed read on a dyn value (`pkg.name`,
       * `pkg["k"]`, a `?.` chain step). A missing member answers THE
       * undefined immortal — JS's own-property answer, so prototype names
       * like `toString` read undefined too — while a nullish RECEIVER
       * throws Node's catchable TypeError naming the key, unless the step
       * is optional. may-throw.ts seeds this node, so the callers' pending
       * checks come free; the check here is for the throw inside. */
      case "dynKeyGet": {
        this.walkExpr(e.value);
        if (e.key.kind === "strLit" && e.key.value === "constructor") {
          // GH #135: the class of an error, a primitive or an array.
          code.call(this.ctorGetHelper(this.ctorKeepsUndefined(e.loc), e.optional === true, e.loc));
          this.emitPendingCheck();
          return;
        }
        if (e.key.kind === "strLit" && icCacheableKey(e.key.value)) {
          // U8b: a literal key reads through the site's shape cache.
          this.emitIcGet(code, e.key.value, e.optional === true, this.scratchLocals());
          this.emitPendingCheck();
          return;
        }
        this.walkExpr(e.key);
        this.guardDynKeyTop(e.key);
        code.i32Const(e.optional === true ? 1 : 0);
        code.call(this.dyn.keyGet());
        this.emitPendingCheck();
        return;
      }

      /* `"k" in u`: a kind-guarded PRESENCE answer with the key known at
       * compile time, so the array arm folds to a constant or a single
       * length compare — the C emitter's inline lowering, one for one.
       * Nothing allocates and nothing throws (the `in` operator's own
       * TypeError on primitives is checker-unreachable: tsc admits `in`
       * only on object-typed operands). A member holding undefined still
       * answers true — the tree stores presence — and an INHERITED name
       * answers false, which is SEMANTICS.md S015's stance reaching the
       * presence operator. */
      case "dynHasKey": {
        const d = this.acquireScratch(this.dyn.dynRef());
        this.walkExpr(e.value);
        code.localSet(d);
        // GH #238 (review): a literal-key `in` on an error prototype object
        this.dyn.errProtoGuard(code, (c) => c.localGet(d), "'in' on");
        // process.env's record: Node asks for the name up to a NUL, which
        // hasKey cuts (dyn/env-record.ts).
        const env = e.key.includes("\0") ? this.envViewGlobal() : null;
        if (env !== null) {
          this.pushIsEnvValue(code, env, d);
          this.openIfResult(I32);
          code.localGet(d);
          this.pushStrLit(e.key);
          code.call(this.dyn.hasKey());
          code.else_();
        }
        // A typed array, Uint8Array or Buffer answers its elements and
        // inherited names, the key known at compile time (bytes-has.ts).
        // Object.hasOwn takes hasOwn's own-key arm.
        const bytesIn = this.dyn.bytesDynLive;
        if (bytesIn) {
          pushIsByteArray(this.dyn, code, d);
          this.openIfResult(I32);
          emitLiteralByteArrayIn(this.dyn, code, d, e.key);
          code.else_();
        }
        // INC-29 U1 (review): `in` on a net handle is fenced (SEMANTICS.md
        // S087 (f)) — the handle's members are not a table to ask. Only in
        // a module that boxes handles; the may-throw view reads dynHasKey
        // as throwing there, and the pending check follows below.
        if (this.bigModule) {
          // `"k" in 5n`: V8's TypeError (the right operand is no object)
          code.localGet(d);
          code.structGet(this.dyn.dynT(), DYN_KIND);
          code.i32Const(DK.BIGINT);
          code.i32Eq();
          this.openIf();
          this.emitSetCellError(code, "%TypeError", "TypeError", (c2) => {
            this.pushStrLitInto(c2, `Cannot use 'in' operator to search for '${e.key}' in `);
            c2.localGet(d);
            c2.structGet(this.dyn.dynT(), DYN_REF);
            c2.refCast(this.big.bigType);
            c2.call(this.big.toStr10());
            c2.call(this.concatHelper());
          }, null);
          this.emitUnwind();
          this.close();
        }
        const handleIn = (this.netModule || this.fetchModule || this.procStreamModule) && this.dyn.handleLive();
        // `"columns" in process.stdout` (clack's getColumns): a process
        // stream answers its own members (psInFn); every other value takes
        // the arms below.
        const psIn = handleIn && this.procStreamModule;
        if (psIn) {
          code.localGet(d);
          code.structGet(this.dyn.dynT(), DYN_KIND);
          code.i32Const(DK.HANDLE);
          code.i32Eq();
          this.psIsStream(code, d);
          code.i32And();
          this.openIfResult(I32);
          code.localGet(d);
          this.pushStrLit(e.key);
          code.call(this.psInFn());
          code.else_();
        }
        if (handleIn) {
          code.localGet(d);
          code.structGet(this.dyn.dynT(), DYN_KIND);
          code.i32Const(DK.HANDLE);
          code.i32Eq();
          code.ifVoid();
          this.emitFenceFatal(code, (c2) => this.pushStrLitInto(c2, `'in' or Object.hasOwn on a ${this.dyn.handleNoun()} is not supported yet`), null);
          code.end();
        }
        code.localGet(d);
        code.structGet(this.dyn.dynT(), DYN_KIND);
        code.i32Const(DK.OBJ);
        code.i32Eq();
        this.openIfResult(I32);
        // A class-instance view: its prototype's methods and getters are
        // `in` it, as in Node (class-views.ts; the snapshot below holds
        // the own fields only).
        const viewKey = this.dyn.viewsLive ? this.acquireScratch(this.strRef) : -1;
        if (viewKey >= 0) {
          this.pushStrLit(e.key);
          code.localSet(viewKey);
          this.dyn.classViewHasMember(code, d, viewKey);
          this.openIfResult(I32);
          code.i32Const(1);
          code.else_();
        }
        // GH #191: a mirrored error's prototype method or accessor is `in`
        // it (its own members are entries).
        const mirrored = this.dyn.errViewLive;
        if (mirrored) {
          this.dyn.objPayload(code, (c) => c.localGet(d));
          this.pushStrLit(e.key);
          code.call(this.dyn.errViewKind());
          code.f64Const(3);
          code.f64Eq();
          this.dyn.objPayload(code, (c) => c.localGet(d));
          this.pushStrLit(e.key);
          code.call(this.dyn.errViewKind());
          code.f64Const(5);
          code.f64Eq();
          code.i32Or();
          this.openIfResult(I32);
          code.i32Const(1);
          code.else_();
        }
        // SEMANTICS.md S138: a prototype member an Error subclass declares
        // is `in` it in Node; its encoding lacks it — a named stop.
        if (this.errProtoNames().size > 0) {
          this.dyn.objPayload(code, (c) => c.localGet(d));
          this.pushStrLit(e.key);
          code.call(this.dyn.errProtoFence());
        }
        this.dyn.objPayload(code, (c) => c.localGet(d));
        this.pushStrLit(e.key);
        // Unit A2: an accessor member is present (the raw lookup), and a
        // linked island object answers through its prototype chain —
        // `in` is HasProperty, as in Node.
        code.call(this.accessorsLive || this.objCreateLive ? this.dyn.memberLookup() : this.dyn.objGet());
        code.refIsNull();
        code.i32Eqz();
        if (this.builtinObjLive && BUILTIN_PROTO_NAMES.has(e.key)) {
          // GH #183/#185: an untyped container's prototype members are `in`
          // it, as in Node.
          code.localGet(d);
          this.pushStrLit(e.key);
          code.call(this.dyn.builtinProtoHas());
          code.i32Or();
        }
        if (this.regexIslandLive && e.key === "lastIndex") {
          // Unit F1: an island RegExp's lastIndex is an own data property.
          this.dyn.objPayload(code, (c) => c.localGet(d));
          code.refTest(this.dyn.objRegexT());
          code.i32Or();
        }
        if (mirrored) this.close();
        if (viewKey >= 0) {
          this.close();
          this.releaseScratch(this.strRef, viewKey);
        }
        code.else_();
        // The FUNC arm: fnHas, which knows a function's own properties and
        // the Function.prototype and Object.prototype members it inherits
        // (`"call" in f`, GH #647).
        const pushFuncArm = (): void => {
          code.localGet(d);
          code.structGet(this.dyn.dynT(), DYN_KIND);
          code.i32Const(DK.FUNC);
          code.i32Eq();
          this.openIfResult(I32);
          code.localGet(d);
          this.pushStrLit(e.key);
          code.call(fnHas(this.dyn));
          code.else_();
          code.i32Const(0);
          this.close();
        };
        // The ARRAY arm: "length" is always there, a canonical index is
        // there when it is in range, and no other spelling ever is.
        const arrIdx = /^(0|[1-9][0-9]*)$/.test(e.key) ? Number(e.key) : null;
        if (e.key === "raw" && this.tplLive) {
          // Unit A2: a tag call's strings array owns `raw` (S080: its raw
          // array, a `$dynTpl` box holding the undefined immortal, does not).
          code.localGet(d);
          code.refTest(this.dyn.tplT());
          this.openIfResult(I32);
          code.localGet(d);
          code.refCast(this.dyn.tplT());
          code.structGet(this.dyn.tplT(), 3);
          code.globalGet(this.dyn.undefinedGlobal());
          code.refEq();
          code.i32Eqz();
          code.else_();
          pushFuncArm();
          this.close();
        } else if (e.key !== "length" && (arrIdx === null || arrIdx > Number.MAX_SAFE_INTEGER)) {
          pushFuncArm();
        } else {
          code.localGet(d);
          code.structGet(this.dyn.dynT(), DYN_KIND);
          code.i32Const(DK.ARR);
          code.i32Eq();
          this.openIfResult(I32);
          if (e.key === "length") {
            code.i32Const(1);
          } else if (arrIdx! < 2 ** 31 - 1) {
            // GH #86 review: an in-range index asks hasOwn, which answers a
            // hole (a null slot) false and fences over an index that may
            // be one (SEMANTICS.md S016, S119 (b)).
            code.localGet(d);
            this.pushStrLit(e.key);
            code.call(this.dyn.hasOwn());
          } else {
            this.dyn.arrLen(code, (c) => this.dyn.arrPayload(c, (x) => x.localGet(d)));
            code.f64ConvertI32U();
            code.f64Const(arrIdx!);
            code.f64Gt();
          }
          code.else_();
          pushFuncArm();
          this.close();
        }
        this.close();
        if (psIn) this.close();
        if (bytesIn) this.close();
        if (this.dyn.viewExtrasOn() && e.key !== "length" && arrIdx === null) {
          // an array-extending interface's named member (dynb/view-extras.ts)
          const xt = this.acquireScratch(this.dyn.dynRef());
          this.dyn.viewExtras(code, (c) => c.localGet(d));
          code.localTee(xt);
          code.refIsNull();
          code.ifResult(I32);
          code.i32Const(0);
          code.else_();
          code.localGet(xt);
          this.pushStrLit(e.key);
          code.call(this.dyn.hasOwn());
          code.end();
          code.i32Or();
          this.releaseScratch(this.dyn.dynRef(), xt);
        }
        if (env !== null) this.close();
        if (e.negated === true) code.i32Eqz();
        this.releaseScratch(this.dyn.dynRef(), d);
        if (handleIn) this.emitPendingCheck();
        return;
      }

      /* Strict equality where at least one side is dyn. Both operands
       * evaluate in SOURCE order (JS's), the dyn side is found by TYPE,
       * and the compare is a kind test plus a payload compare — f64.eq
       * for numbers (NaN false, ±0 equal, both JS-exact), content for
       * strings. Two dyn operands run the whole-dyn equality instead
       * (scalars by value, units by kind, the reference kinds by node
       * identity). Nothing allocates, nothing throws. */
      case "dynScalarEq": {
        const dynLeft = e.left.type.kind === "dyn";
        const scalarT = dynLeft ? e.right.type : e.left.type;
        const st = scalarT.kind === "dyn" ? "dyn" : scalarT.kind;
        const sType = st === "f64" ? F64 : st === "bool" ? I32 : st === "string" ? this.strRef : this.dyn.dynRef();
        const d = this.acquireScratch(this.dyn.dynRef());
        const s = this.acquireScratch(sType);
        // Source order: whichever side is written first is evaluated
        // first, and only then does the compare pick them apart.
        this.walkExpr(e.left);
        code.localSet(dynLeft ? d : s);
        this.walkExpr(e.right);
        code.localSet(dynLeft ? s : d);
        if (st === "dyn") {
          code.localGet(dynLeft ? d : s);
          code.localGet(dynLeft ? s : d);
          code.call(this.dyn.strictEq());
        } else {
          const kind = st === "f64" ? DK.NUM : st === "bool" ? DK.BOOL : DK.STR;
          code.localGet(d);
          code.structGet(this.dyn.dynT(), DYN_KIND);
          code.i32Const(kind);
          code.i32Eq();
          this.openIfResult(I32);
          if (st === "f64") {
            code.localGet(d);
            code.structGet(this.dyn.dynT(), DYN_NUM);
            code.localGet(s);
            code.f64Eq();
          } else if (st === "bool") {
            code.localGet(d);
            code.structGet(this.dyn.dynT(), DYN_NUM);
            code.f64Const(0);
            code.f64Ne();
            code.localGet(s);
            code.i32Eq();
          } else {
            code.localGet(d);
            code.structGet(this.dyn.dynT(), DYN_REF);
            emitFlatCast(code, this.strType);
            code.localGet(s);
            code.call(this.strEqHelper());
          }
          code.else_();
          code.i32Const(0);
          this.close();
        }
        if (e.negated === true) code.i32Eqz();
        this.releaseScratch(sType, s);
        this.releaseScratch(this.dyn.dynRef(), d);
        return;
      }

      /* RequireObjectCoercible with V8's destructuring TypeError. Both
       * halves of the message are compile-time (`head` and `tail`); only
       * the "undefined"/"null" between them is a runtime choice, so
       * the two whole strings intern as literals and the kind picks. The
       * value passes through unchanged. */
      case "dynDestrCheck": {
        if (e.value.type.kind !== "dyn" && e.value.type.kind !== "jsval") {
          this.refuse(`dynDestrCheck:${e.value.type.kind}`, e.loc);
          code.unreachable();
          return;
        }
        // jsval ≡ dyn (increment 21): the island's own destructuring
        // guard is engine-thrown natively, but on this tier a jsval
        // source IS already a dyn box — validate.ts:1785 admits it and
        // requires e.type to match e.value.type, so the kind-tag test +
        // V8 message build below (already dyn-generic) applies verbatim.
        const d = this.acquireScratch(this.dyn.dynRef());
        this.walkExpr(e.value);
        code.localTee(d);
        code.structGet(this.dyn.dynT(), DYN_KIND);
        const k = this.acquireScratch(I32);
        code.localTee(k);
        code.i32Const(DK.UNDEF);
        code.i32Eq();
        code.localGet(k);
        code.i32Const(DK.NULL);
        code.i32Eq();
        code.i32Or();
        this.openIf();
        code.localGet(k);
        code.i32Const(DK.UNDEF);
        code.i32Eq();
        this.openIfResult(this.strRef);
        this.pushStrLit(`${e.head}undefined${e.tail}`);
        code.else_();
        this.pushStrLit(`${e.head}null${e.tail}`);
        this.close();
        const msg = this.acquireScratch(this.strRef);
        code.localSet(msg);
        this.emitSetCellError(code, "%TypeError", "TypeError", (c) => c.localGet(msg), null);
        this.emitUnwind();
        this.releaseScratch(this.strRef, msg);
        this.close();
        code.localGet(d);
        this.releaseScratch(I32, k);
        this.releaseScratch(this.dyn.dynRef(), d);
        return;
      }

      /* GetIterator plus the first N steps, as array destructuring sees
       * it: a fresh dyn array of exactly `count` elements, undefined past
       * the end. The empty pattern passes 0 and keeps only the
       * validation. Non-iterables throw V8's wording. */
      case "dynIterN": {
        if (e.value.type.kind !== "dyn" && e.value.type.kind !== "jsval") {
          this.refuse(`dynIterN:${e.value.type.kind}`, e.loc);
          code.unreachable();
          return;
        }
        // jsval ≡ dyn (increment 21): dyn.iterN() drains the source by
        // its runtime kind tag, agnostic of the static "dyn" vs "jsval"
        // label — an island-origin value iterates through the SAME
        // dyn.iterN() family the checked-dynamic for-of desugar uses.
        this.walkExpr(e.value);
        code.i32Const(e.count);
        code.call(this.dyn.iterN());
        this.emitPendingCheck();
        return;
      }

      /* The JS-lane dyn LITERALS: a mixed-element array and an object
       * whose keys may be runtime values. Both build the tree directly —
       * their elements and values are already dyn, so there is no
       * conversion, only construction. Neither throws. */
      case "dynArrLit": {
        const a = this.acquireScratch(this.dyn.arrRef());
        emitDynArrLit(this.dyn, code, this.vecs.newLen(this.dynVecInfo()), a, e.elems, e.holes, (el) => this.walkExpr(el));
        this.releaseScratch(this.dyn.arrRef(), a);
        return;
      }

      case "dynObjLit": {
        const o = this.acquireScratch(this.dyn.objRef());
        if (e.builtin !== undefined) {
          // GH #183/#185: an untyped Map / WeakMap / WeakSet carries the
          // typed table its entries live in.
          const weakSet = e.builtin === "WeakSet";
          const info = this.builtinTableInfo(weakSet);
          this.dyn.pushNewBuiltinObj(code, BUILTIN_OBJ_PROTO[e.builtin], (c) => c.call(this.maps.new_(info)));
        } else if (this.emitLitShaped(e.fields ?? [], o)) {
          // U8c: built through the site's final shape (lit-shape.ts).
          this.dyn.boxObj(code, (c) => c.localGet(o));
          this.releaseScratch(this.dyn.objRef(), o);
          return;
        } else {
          this.dyn.pushNewObj(code, false);
        }
        code.localSet(o);
        // Entries evaluate KEY then VALUE in SOURCE order (JS's
        // object-literal evaluation order); later duplicate keys win,
        // which is objPut's own rule.
        for (const f of e.fields ?? []) {
          code.localGet(o);
          this.walkExpr(f.key);
          this.walkExpr(f.value);
          code.call(this.dyn.objPut());
        }
        this.dyn.boxObj(code, (c) => c.localGet(o));
        this.releaseScratch(this.dyn.objRef(), o);
        return;
      }

      /* CALLING a dyn value. The callee expression evaluates first, then
       * the arguments in source order — and only THEN is the callee
       * tested for callability, which is what puts Node's "<name> is not
       * a function" after the arguments' side effects (nodes.ts spells
       * the same order out). Arguments are already dyn (the lowering
       * boxed or converted them), so the vector is a plain push loop;
       * EXTRA arguments ride it and the thunk simply never reads them,
       * which is JS arity from the caller's side. may-throw.ts seeds this
       * node, so the pending check below is the whole family: the
       * not-a-function TypeError, the thunk's per-argument checks, and
       * whatever the called closure itself throws. */
      case "dynCall": {
        // `f(...args)` (INC-27 U5) applies through the same runtime-built
        // argument list: each spread source FLATTENS onto it in source
        // order (dyn.ts spreadPush — arrays element-wise, strings by code
        // point, bytes by element, V8's spread TypeError for every other
        // kind), and the flattening completes before the callee's
        // callable test, as in V8. The TypeError's text depends on the
        // spread's position: the single spread in the last argument takes
        // the apply-path texts, every other position the iterator's.
        const spreadWhat = new Map<number, string>((e.spreads ?? []).map((sp) => [sp.arg, sp.what]));
        const iterPath = !(e.spreads !== undefined && e.spreads.length === 1 && e.spreads[0]!.arg === e.args.length - 1);
        const dynRef = this.dyn.dynRef();
        const arrRef = this.dyn.arrRef();
        const d = this.acquireScratch(dynRef);
        const a = this.acquireScratch(arrRef);
        // GH #133: an element call (`recvThis`) keeps its read's receiver
        // for `this` (jsOp callFn's own rule).
        const recvT = e.recvThis === true ? this.acquireScratch(dynRef) : -1;
        const ctorCallee = e.callee;
        if (recvT >= 0) this.emitKeyedReadKeepRecv(e.callee, recvT);
        else if (ctorCallee.kind === "dynKeyGet" && ctorCallee.key.kind === "strLit" && ctorCallee.key.value === "constructor") {
          // GH #135: `x.constructor(...)` — the miss is a named fence.
          this.walkExpr(ctorCallee.value);
          code.call(this.ctorGetHelper(this.ctorKeepsUndefined(ctorCallee.loc), ctorCallee.optional === true, ctorCallee.loc, true));
          this.emitPendingCheck();
        } else this.walkExpr(e.callee);
        code.localSet(d);
        // A plain call runs with `this` undefined (thisReaders' doc).
        const bracket = recvT >= 0 || this.thisReaders.size > 0;
        const pushThis = (c: Code): void => {
          if (recvT >= 0) c.localGet(recvT);
          else c.globalGet(this.dyn.undefinedGlobal());
        };
        // A method only a Buffer has reads as undefined on one (GH #900).
        const read = e.callee;
        const bufferMethod = recvT >= 0 && read.kind === "dynKeyGet" && read.key.kind === "strLit" && BUFFER_ONLY_METHODS.has(read.key.value)
          ? read.key.value : null;
        const bytesMethods = bufferMethod === null ? undefined : this.dyn.deps.bytesMethods;
        // GH #914: with a replaced prototype it is no Buffer's method. The
        // arguments may replace the prototype, so this is asked before them.
        const replaced = bytesMethods !== undefined && bytesProtoLive(this.dyn) ? this.acquireScratch(I32) : -1;
        if (replaced >= 0) {
          pushHasBytesLink(this.dyn, code, recvT);
          code.localSet(replaced);
        }
        const callFn = (): void => {
          if (bufferMethod === null || bytesMethods === undefined) {
            code.call(this.dyn.callFn());
            return;
          }
          if (replaced >= 0) {
            // no byte array is the receiver `undefined`
            code.localGet(replaced);
            code.ifResult(dynRef);
            code.globalGet(this.dyn.undefinedGlobal());
            code.else_();
            code.localGet(recvT);
            code.end();
            this.releaseScratch(I32, replaced);
          } else code.localGet(recvT);
          code.call(bufferCall(this.dyn, bytesMethods, bufferMethod));
        };
        if (spreadWhat.size === 0 && e.args.length <= DIRECT_MAX) {
          // U8e: the callee's direct entry (ic-call.ts emitDirect), after
          // every argument is evaluated, as callFn is called after them;
          // anything else is the same vector and callFn as below.
          const locals = e.args.map((arg) => {
            this.walkExpr(arg);
            const l = this.acquireScratch(dynRef);
            code.localSet(l);
            return l;
          });
          code.blockResult(dynRef); // $done
          code.block(); // $slow
          this.callIc().emitDirect(code, d, locals, bracket ? pushThis : null, this.scratchLocals(), 0);
          code.br(1);
          code.end(); // $slow
          this.newArgVec(code);
          code.localSet(a);
          for (const l of locals) {
            code.localGet(a);
            code.localGet(l);
            code.call(this.dyn.arrPush());
          }
          if (bracket) {
            pushThis(code);
            code.call(this.dyn.thisPush());
          }
          code.localGet(d);
          code.localGet(a);
          this.pushStrLitInto(code, e.calleeName);
          callFn();
          if (bracket) code.call(this.dyn.thisPop());
          code.end(); // $done
          for (let i = locals.length - 1; i >= 0; i--) this.releaseScratch(dynRef, locals[i]!);
          if (recvT >= 0) this.releaseScratch(dynRef, recvT);
          this.releaseScratch(arrRef, a);
          this.releaseScratch(dynRef, d);
          this.emitPendingCheck();
          return;
        }
        this.newArgVec(code);
        code.localSet(a);
        e.args.forEach((arg, i) => {
          const what = spreadWhat.get(i);
          code.localGet(a);
          this.walkExpr(arg);
          if (what === undefined) {
            code.call(this.dyn.arrPush());
            return;
          }
          // The apply-path nullish text names the source as V8's
          // CallPrinter prints it (the front end's v8Source); a
          // shape with no known rendering arrives EMPTY and refuses by
          // name when nullish.
          const spelling = iterPath || what !== "" ? what : null;
          if (spelling === null) {
            const src = this.acquireScratch(dynRef);
            code.localTee(src);
            code.structGet(this.dyn.dynT(), DYN_KIND);
            code.i32Const(DK.UNDEF);
            code.i32Eq();
            code.localGet(src);
            code.structGet(this.dyn.dynT(), DYN_KIND);
            code.i32Const(DK.NULL);
            code.i32Eq();
            code.i32Or();
            code.ifVoid();
            this.emitFenceFatal(this.fn.code, (fc) => this.pushStrLitInto(fc, "spreading null or undefined from this expression into a call is not supported yet"), null);
            code.end();
            this.emitPendingCheck();
            code.localGet(src);
            this.releaseScratch(dynRef, src);
          }
          this.pushStrLit(spelling ?? what);
          code.i32Const(iterPath ? 1 : 0);
          code.call(this.dyn.spreadPush());
          this.emitPendingCheck();
        });
        if (bracket) {
          pushThis(code);
          code.call(this.dyn.thisPush());
        }
        code.localGet(d);
        code.localGet(a);
        this.pushStrLitInto(code, e.calleeName);
        callFn();
        if (bracket) code.call(this.dyn.thisPop());
        if (recvT >= 0) this.releaseScratch(dynRef, recvT);
        this.releaseScratch(arrRef, a);
        this.releaseScratch(dynRef, d);
        this.emitPendingCheck();
        return;
      }
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    walkExprDynOps: (typeof exprDynOpsPart)["walkExprDynOps"];
  }
}
