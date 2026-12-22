/* Assembler part: walkExprValue's jsOp arms for function calls,
 * construction, spread calls, object spread, getter definitions,
 * template strings and the global reads.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { DK, DYN_KIND } from "../../../dynb/layout.js";
import { callCacheableName } from "../../../ic-call.js";
import { F64 } from "../../../module.js";
import type { WExpr } from "../../../smb/wir.js";
import { CANONICAL_NAN } from "../../consts/layout.js";
import { parseFnEvalConstruct } from "../../fn-eval/parser.js";
import type { Assembler } from "../../../emitter.js";
import type { PartMethods } from "../../../../../partial-class/install-part.js";

export const jsOpCallsPart = {
  /** walkExprValue's jsOp arms for function calls, construction, spread
   * calls, object spread, getter definitions, template strings and the
   * global reads: a segment of its switch on the op (unit E10b cut it
   * into ordered segments). walkExprValue routes each of this switch's
   * ops here. */
  walkJsOpCalls(e: WExpr): void {
    const code = this.fn.code;
    switch (e.kind) {
      case "jsOp": {
        const op = e.op;
        switch (op) {
          // callFn: `dyn.callFn()` — the SAME machinery `invoke`'s OBJ/
          // FUNC arms already call internally (this is the direct
          // `f(...)` form; those arms are `f.call/apply(...)` and
          // `obj.method(...)`, which route back through this exact
          // function). Now guarded against the placeholder-null-thunk
          // trap (dyn.ts's callFn header — the review watch item).
          case "callFn": {
            // globalGet's CLOSED TABLE, continued: `Number.parseFloat`/
            // `Number.parseInt` ARE the global `parseFloat`/`parseInt`
            // functions (the spec aliases them — lowering/surfaces/island.ts's own
            // note) — the frontend's member-access rewrite always
            // routes THIS spelling through the island bridge (1421's
            // measured shape, byte-compared against Node), regardless
            // of a separate static `num.parseInt` path existing for the
            // bare-global spelling. Recognized the same way as
            // callMethod's globalGet patterns: a static IR-shape match
            // on `e.args[0]`, never a real "parseFloat" ambient value.
            const globalGetFnName =
              e.args[0]!.kind === "jsOp" && e.args[0]!.op === "globalGet" ? e.args[0]!.name : undefined;
            if (globalGetFnName === "fetch") {
              // #227: the global fetch(input, init?) — fetch.ts builds the
              // promise and the request; the host's fetch import does the
              // network half.
              if (this.fetchBlocked || e.args.length < 2 || e.args.length > 3) {
                this.refuse(this.fetchBlocked ? "fetch:with-net-or-child" : `expr:${e.kind}`, e.loc);
                code.unreachable();
                return;
              }
              this.walkExpr(e.args[1]!);
              if (e.args.length === 3) this.walkExpr(e.args[2]!);
              else code.globalGet(this.dyn.undefinedGlobal());
              code.call(this.fetch.startFn());
              this.emitPendingCheck();
              return;
            }
            if (globalGetFnName === "parseFloat" || globalGetFnName === "parseInt") {
              // Both ToString their first argument (review round 1, SB7
              // — oracle-measured: `parseFloat(true)`/`parseInt(true,10)`
              // are both NaN, `parseInt("ff", "16")` is 255 — a bare
              // `refCast`/`DYN_NUM` read on a non-STR/non-NUM argument
              // would trap or read garbage instead of coercing).
              // Both arguments evaluate, then ToString of the first (an
              // object's own toString runs and may throw; a symbol is its
              // TypeError, GH #600), then parseInt's ToNumber of the radix.
              this.walkExpr(e.args[1]!);
              const s = this.acquireScratch(this.dyn.dynRef());
              code.localSet(s);
              const r = this.acquireScratch(this.dyn.dynRef());
              const hasRadix = globalGetFnName === "parseInt" && e.args.length > 2;
              if (hasRadix) {
                this.walkExpr(e.args[2]!);
                code.localSet(r);
              }
              const text = this.acquireScratch(this.strRef);
              code.localGet(s);
              code.call(this.dyn.toStrUser());
              code.localSet(text);
              this.emitPendingCheck();
              if (globalGetFnName === "parseFloat") {
                this.dyn.boxNum(code, (c) => {
                  c.localGet(text);
                  c.call(this.parseFloatHelper());
                });
              } else {
                const radix = this.acquireScratch(F64);
                if (hasRadix) {
                  code.localGet(r);
                  code.call(this.dynToNumberFn());
                  code.localSet(radix);
                  this.emitPendingCheck();
                } else {
                  code.f64Const(CANONICAL_NAN); // absent radix reads as ToNumber(undefined) = NaN, the "auto" trigger
                  code.localSet(radix);
                }
                this.dyn.boxNum(code, (c) => {
                  c.localGet(text);
                  c.localGet(radix);
                  c.call(this.parseIntHelper());
                });
                this.releaseScratch(F64, radix);
              }
              this.releaseScratch(this.strRef, text);
              this.releaseScratch(this.dyn.dynRef(), r);
              this.releaseScratch(this.dyn.dynRef(), s);
              return;
            }
            // GH #133: an element call (`recvThis`) keeps its read's
            // receiver for `this`, bound around the call as the invoke
            // ladder's own-member arm binds it.
            const recvT = e.recvThis === true ? this.acquireScratch(this.dyn.dynRef()) : -1;
            if (recvT >= 0) this.emitKeyedReadKeepRecv(e.args[0]!, recvT);
            else this.walkExpr(e.args[0]!);
            const fn = this.acquireScratch(this.dyn.dynRef());
            code.localSet(fn);
            const argsVec = this.acquireScratch(this.dyn.arrRef());
            this.newArgVec(code);
            code.localSet(argsVec);
            for (let i = 1; i < e.args.length; i++) {
              code.localGet(argsVec);
              this.walkExpr(e.args[i]!);
              code.call(this.dyn.arrPush());
            }
            // A plain call runs with `this` undefined (thisReaders' doc).
            const bracket = recvT >= 0 || this.thisReaders.size > 0;
            if (recvT >= 0) code.localGet(recvT);
            else if (bracket) code.globalGet(this.dyn.undefinedGlobal());
            if (bracket) code.call(this.dyn.thisPush());
            code.localGet(fn);
            code.localGet(argsVec);
            // `what`: the front end's V8 spelling of a program's callee
            // (call-printer.ts). The calls the lowering makes itself carry
            // none (a helper, `fetch`, a thenable's `then`): their callee
            // is a function by construction, so this text is never shown.
            this.pushStrLit(e.spelling ?? "value");
            this.emitAskingView(code, e.viewResult, fn, () => code.call(this.dyn.callFn()));
            if (bracket) code.call(this.dyn.thisPop());
            if (recvT >= 0) this.releaseScratch(this.dyn.dynRef(), recvT);
            this.emitPendingCheck();
            this.releaseScratch(this.dyn.dynRef(), fn);
            this.releaseScratch(this.dyn.arrRef(), argsVec);
            return;
          }
          // `new X(...)`: the ONE recognized shape is the compiler's own
          // Function-eval synthesis (this file's header comment above
          // FnEvalValue) — `construct(globalGet("Function"), ...N
          // strLit-marshaled params, 1 strLit-marshaled body)`. Every
          // OTHER construct shape (a real package-exported class isn't
          // reachable here — that's jsval's own "instanceOf"/native
          // class path, not this engine-construct op) refuses named,
          // same as before this gate.
          case "construct": {
            const callee = e.args[0]!;
            if (callee.kind === "jsOp" && callee.op === "globalGet" && callee.name === "RegExp") {
              // Unit F1: the island's `new RegExp(source, flags)` — the
              // boundary's own synthesis for a regex crossing into `any`
              // (lowering/island/marshal-in.ts islandRegexpOf) and the plain spelling — over strings
              // known at compile time (literals, or `.source`/`.flags` of
              // a const regex literal): compiled like a static literal
              // and boxed as an island RegExp (dyn.ts's objRegex). A
              // pattern known only at run time stays refused by name.
              const parts = e.args.slice(1).map((a) => (a.kind === "jsMarshal" ? this.foldRegexArgOrIntrinsic(a.value) : { ok: false as const }));
              if (e.args.length >= 2 && e.args.length <= 3 && parts.some((p) => !p.ok)) {
                // Unit P1: a pattern (or flags string) known only at run
                // time compiles at run time (regex-compiler.ts) when both
                // are statically strings, and boxes like the folded case.
                // Anything else (a number, a dynamic value) still refuses.
                const strArg = (a: WExpr | undefined): WExpr | null =>
                  a !== undefined && a.kind === "jsMarshal" && a.value.type.kind === "string" ? a.value : null;
                const pat = strArg(e.args[1]);
                const flg = e.args.length === 3 ? strArg(e.args[2]) : null;
                if (pat !== null && (e.args.length === 2 || flg !== null)) {
                  this.dyn.boxRegex(code, () =>
                    this.emitRuntimeRegexNew(
                      () => this.walkExpr(pat),
                      () => (flg !== null ? this.walkExpr(flg) : this.pushStrLit("")),
                    ),
                  );
                  return;
                }
              }
              if (e.args.length < 2 || e.args.length > 3 || parts.some((p) => !p.ok)) {
                this.refuse("expr:jsOp:regexp-dynamic-pattern", e.loc);
                code.unreachable();
                return;
              }
              const pattern = (parts[0] as { ok: true; value: string }).value;
              const flags = parts.length > 1 ? (parts[1] as { ok: true; value: string }).value : "";
              // EscapeRegExpPattern: Node's `.source` of `new RegExp("a/b")`
              // is "a\/b" and of `new RegExp("")` is "(?:)"; the static
              // value's source is the pattern text as written, so a pattern
              // that would need that escaping refuses by name.
              if (pattern === "" || /(^|[^\\])(\\\\)*\//.test(pattern) || /[\n\r\u2028\u2029]/.test(pattern)) {
                this.refuse("expr:jsOp:regexp-source-escape", e.loc);
                code.unreachable();
                return;
              }
              if (!/^[dgimsuy]*$/.test(flags) || new Set(flags).size !== flags.length) {
                this.refuse("expr:jsOp:regexp-invalid-flags", e.loc);
                code.unreachable();
                return;
              }
              this.dyn.boxRegex(code, () =>
                this.walkExpr({ kind: "regexLit", pattern, flags, type: { kind: "regex" }, loc: e.loc } as WExpr),
              );
              return;
            }
            if (callee.kind === "jsOp" && callee.op === "globalGet" && callee.name === "Function" && e.args.length >= 2) {
              const paramTexts: string[] = [];
              let allStrLit = true;
              for (let i = 1; i < e.args.length; i++) {
                const a = e.args[i]!;
                if (a.kind === "jsMarshal" && a.value.kind === "strLit") {
                  paramTexts.push(a.value.value);
                } else {
                  allStrLit = false;
                  break;
                }
              }
              if (allStrLit) {
                const plan = parseFnEvalConstruct(paramTexts);
                if (plan !== null) {
                  const thunk = this.emitFnEvalThunk(plan, e.loc);
                  if (thunk !== null) {
                    this.mb.declareFuncRef(thunk);
                    const arity = plan.kind === "pattern" ? 1 + plan.numExtras : 0;
                    const sig = this.dynFnSigId(`%w.fnEval:${thunk}`);
                    this.dyn.boxFn(
                      code,
                      (x) => x.structNew(this.fnEvalClosMarkerType()),
                      (x) => x.refFunc(thunk),
                      sig,
                      (x) => x.refNull(this.strType),
                      arity,
                    );
                    return;
                  }
                }
              }
            }
            if (!(callee.kind === "jsOp" && callee.op === "globalGet")) {
              // Unit U4: `new F(...)` on a dynamic constructor.
              this.walkExpr(callee);
              const argv = this.acquireScratch(this.dyn.arrRef());
              this.dyn.pushNewArr(code);
              code.localSet(argv);
              for (let i = 1; i < e.args.length; i++) {
                code.localGet(argv);
                this.walkExpr(e.args[i]!);
                code.call(this.dyn.arrPush());
              }
              code.localGet(argv);
              this.pushStrLit(e.spelling ?? e.name ?? "value");
              code.call(this.dyn.om.construct());
              this.releaseScratch(this.dyn.arrRef(), argv);
              this.emitPendingCheck();
              return;
            }
            this.refuse(`expr:${e.kind}`, e.loc);
            code.unreachable();
            return;
          }
          // `f(...pre, ...s)` on an island callee (unit A1): the args
          // vector is the leading fixed arguments, then the spread
          // source flattened by `dyn.spreadPush` in its single-last-
          // spread mode — V8's apply path, whose texts are "<s> is not
          // iterable (cannot read property null|undefined)" for a nullish
          // source and "Spread syntax requires ...iterable[Symbol.
          // iterator] to be a function" for every other non-iterable —
          // then the ordinary dyn call. JS's order: callee, the leading
          // arguments, the spread, and only then the callable check.
          //
          // `<s>` is V8's CallPrinter rendering of the source expression,
          // not its source text (`f(1)` prints `f(...)`, `o["x"]` prints
          // `o.x`, parentheses drop) — rendered by the front end for every
          // lane (lowering/calls/call-printer.ts's v8Source), which leaves `name`
          // EMPTY for a shape it does not print: a nullish source there
          // refuses by name instead of naming itself wrongly (the
          // iterable and non-iterable cases never print it). The callee's
          // own spelling (a non-callable callee's "<f> is not a
          // function") is the front end's too: `spelling` in the function
          // form, the last argument in the method form.
          case "callSpread": {
            const pre = e.args[1]!;
            if (pre.kind !== "jsOp" || pre.op !== "arrLit") {
              this.refuse(`expr:${e.kind}`, e.loc);
              code.unreachable();
              return;
            }
            const spelling = e.name === undefined || e.name === "" ? null : e.name;
            // An element call's function form (`recvThis`): callFn's rule.
            const spreadRecv = e.recvThis === true ? this.acquireScratch(this.dyn.dynRef()) : -1;
            if (spreadRecv >= 0) this.emitKeyedReadKeepRecv(e.args[0]!, spreadRecv);
            else this.walkExpr(e.args[0]!);
            const fn = this.acquireScratch(this.dyn.dynRef());
            code.localSet(fn);
            // The method form's member is looked up before the arguments.
            const spreadM = e.args.length === 5 ? e.args[3]! : undefined;
            const spreadName = spreadM?.kind === "jsMarshal" && spreadM.value.kind === "strLit" ? spreadM.value.value : undefined;
            const spreadMember = spreadName !== undefined && callCacheableName(spreadName) ? this.emitMethodLookup(spreadName, fn, false) : -1;
            const argsVec = this.acquireScratch(this.dyn.arrRef());
            this.newArgVec(code);
            code.localSet(argsVec);
            for (const a of pre.args) {
              code.localGet(argsVec);
              this.walkExpr(a);
              code.call(this.dyn.arrPush());
            }
            this.walkExpr(e.args[2]!);
            const src = this.acquireScratch(this.dyn.dynRef());
            code.localSet(src);
            if (spelling === null) {
              code.localGet(src);
              code.structGet(this.dyn.dynT(), DYN_KIND);
              code.i32Const(DK.UNDEF);
              code.i32Eq();
              code.localGet(src);
              code.structGet(this.dyn.dynT(), DYN_KIND);
              code.i32Const(DK.NULL);
              code.i32Eq();
              code.i32Or();
              code.ifVoid();
              this.emitFenceFatal(this.fn.code, (fc) => this.pushStrLitInto(fc, "spreading null or undefined from this expression into an island call is not supported yet"), null);
              code.end();
              this.emitPendingCheck();
            }
            code.localGet(argsVec);
            code.localGet(src);
            this.pushStrLit(spelling ?? "");
            code.i32Const(0);
            code.call(this.dyn.spreadPush());
            this.emitPendingCheck();
            if (e.args.length === 5) {
              // The METHOD form (board #243): the receiver's method by
              // name through the invoke ladder — an own function member
              // runs with `this` = the receiver, a modeled prototype
              // method (an array's push, a string's concat) dispatches on
              // the receiver's kind, anything else throws "<callee> is not
              // a function" with the front end's spelling.
              const m = e.args[3]!;
              const what = e.args[4]!;
              if (m.kind !== "jsMarshal" || m.value.kind !== "strLit" || what.kind !== "jsMarshal" || what.value.kind !== "strLit") {
                throw new Error("emitter bug: callSpread's method form without literal names");
              }
              code.localGet(fn);
              code.localGet(argsVec);
              this.pushStrLit(what.value.value);
              if (spreadMember >= 0) {
                code.localGet(spreadMember);
                code.call(this.callIc().invokeFound(m.value.value));
                this.releaseScratch(this.dyn.dynRef(), spreadMember);
              } else code.call(this.dyn.invoke(m.value.value));
              this.emitPendingCheck();
              this.releaseScratch(this.dyn.dynRef(), src);
              this.releaseScratch(this.dyn.dynRef(), fn);
              this.releaseScratch(this.dyn.arrRef(), argsVec);
              return;
            }
            if (e.spelling === undefined) throw new Error("emitter bug: jsOp callSpread's function form without a callee spelling");
            if (spreadRecv >= 0) {
              code.localGet(spreadRecv);
              code.call(this.dyn.thisPush());
            }
            code.localGet(fn);
            code.localGet(argsVec);
            this.pushStrLit(e.spelling);
            code.call(this.dyn.callFn());
            if (spreadRecv >= 0) {
              code.call(this.dyn.thisPop());
              this.releaseScratch(this.dyn.dynRef(), spreadRecv);
            }
            this.emitPendingCheck();
            this.releaseScratch(this.dyn.dynRef(), src);
            this.releaseScratch(this.dyn.dynRef(), fn);
            this.releaseScratch(this.dyn.arrRef(), argsVec);
            return;
          }
          // `{ ...src }` in an island-native literal (unit A1): the
          // spec's CopyDataProperties onto the fresh literal, which over
          // the dyn tree is `dyn.assign`'s copy exactly — nullish and
          // scalar sources copy nothing, an object its own members in
          // order, an array/string/bytes its index keys — answering the
          // target for chaining. The source first passes `dyn.spreadSource`:
          // a function with an own-property table spreads that table's
          // enumerable members (what Node's CopyDataProperties copies, and
          // assign alone does not read), and a caught error's encoding
          // refuses by name rather than copy its marker.
          case "objSpread": {
            const dynRef = this.dyn.dynRef();
            this.walkExpr(e.args[0]!);
            const t = this.acquireScratch(dynRef);
            code.localSet(t);
            this.walkExpr(e.args[1]!);
            code.call(this.dyn.spreadSource());
            const s = this.acquireScratch(dynRef);
            code.localSet(s);
            this.emitPendingCheck();
            code.localGet(t);
            code.localGet(s);
            code.call(this.dyn.assign());
            this.emitPendingCheck();
            this.releaseScratch(dynRef, s);
            this.releaseScratch(dynRef, t);
            return;
          }
          // `{ get k() {...} }` in an island literal (unit A2): the member
          // is an ACCESSOR CELL (dyn.ts's unit-A2 section) holding the
          // getter's FUNC box, defined onto the literal the front end has
          // already built (args are the object, the marshaled key and the
          // getter), answering the object for chaining. The front end
          // defines every getter after the literal is built, over a
          // placeholder at the getter's own position (GH #181), which
          // objPut replaces in place. A shape whose order that cannot
          // reproduce (a later data member of the getter's name, a getter
          // with no slot before a data member) refuses by name at compile
          // time rather than enumerate out of order.
          case "defineGetter": {
            const keyArg = e.args[1]!;
            if (keyArg.kind !== "jsMarshal" || keyArg.value.kind !== "strLit") {
              this.refuse(`expr:${e.kind}`, e.loc);
              code.unreachable();
              return;
            }
            if (!this.islandGetterInOrder(e)) {
              this.refuse("jsOp:defineGetter-order", e.loc);
              code.unreachable();
              return;
            }
            this.walkExpr(e.args[0]!);
            const o = this.acquireScratch(this.dyn.dynRef());
            code.localSet(o);
            this.dyn.objPayload(code, (c) => c.localGet(o));
            this.pushStrLit(keyArg.value.value);
            this.dyn.pushAccessorCell(code, () => this.walkExpr(e.args[2]!));
            code.call(this.dyn.objPut());
            code.localGet(o);
            this.releaseScratch(this.dyn.dynRef(), o);
            return;
          }
          // An island tag call's strings array (unit A2): the cooked
          // strings as an ordinary dyn array, carrying the raw spellings
          // as its `raw` member (a `$dynTpl`, dyn.ts). Node hands a tag
          // the SAME array object at every evaluation of one site, so the
          // array interns per site in a lazy global (the static
          // templateStrings's own per-key shape). It is not frozen:
          // SEMANTICS.md S080.
          case "tplStrings": {
            const n = e.args.length / 2;
            const dynRef = this.dyn.dynRef();
            const key = `island:${e.loc?.file ?? ""}:${e.loc?.start ?? 0}:${this.templateInternGlobals.size}`;
            const g = this.mb.addGlobal(dynRef, true, (w) => {
              w.u8(0xd0); // ref.null $dyn
              w.sleb(this.dyn.dynT());
            });
            this.templateInternGlobals.set(key, g);
            code.globalGet(g);
            code.refIsNull();
            code.ifVoid();
            const cooked = this.acquireScratch(this.dyn.arrRef());
            const raw = this.acquireScratch(this.dyn.arrRef());
            code.f64Const(0);
            code.call(this.vecs.newLen(this.dynVecInfo()));
            code.localSet(cooked);
            code.f64Const(0);
            code.call(this.vecs.newLen(this.dynVecInfo()));
            code.localSet(raw);
            for (let i = 0; i < n; i++) {
              code.localGet(cooked);
              this.walkExpr(e.args[i]!);
              code.call(this.dyn.arrPush());
              code.localGet(raw);
              this.walkExpr(e.args[n + i]!);
              code.call(this.dyn.arrPush());
            }
            code.i32Const(DK.ARR);
            code.f64Const(0);
            code.localGet(cooked);
            this.dyn.boxArr(code, (c) => c.localGet(raw));
            code.structNew(this.dyn.tplT());
            code.globalSet(g);
            this.releaseScratch(this.dyn.arrRef(), raw);
            this.releaseScratch(this.dyn.arrRef(), cooked);
            code.end();
            code.globalGet(g);
            return;
          }
          // globalGet — later gates of stage B, not yet wired.
          case "globalGet":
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
    walkJsOpCalls: (typeof jsOpCallsPart)["walkJsOpCalls"];
  }
}
