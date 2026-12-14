/* LlhttpBuilder part: the C-subset interpreter's statements and the
 * generated parser: the c_* helpers, llparse's match_sequence and
 * llhttp__internal__run, its states behind a br_table dispatch.
 *
 * Installed on LlhttpBuilder.prototype by installPart (http-llhttp.ts). */
import { I32, I64, type ValType } from "../module.js";
import { LL_HELPERS, LL_START, LL_STATES, type LlExpr, type LlStmt } from "../llhttp-tables.js";
import { FIELD_BITS } from "./constants.js";
import type { LlhttpBuilder } from "../http-llhttp.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const llStatesPart = {
  /** Statements. Every C path ends in goto / return, so control never
   * falls out of a state's body (the trailing `unreachable` is C's own
   * UNREACHABLE). */
  stmts(list: readonly LlStmt[]): void {
    for (const s of list) this.stmt(s);
  },

  stmt(s: LlStmt): void {
    const c = this.c!;
    switch (s[0]) {
      case "goto": {
        c.i32Const(s[1] as number);
        c.localSet(this.L["cur"]!);
        c.br(this.depth + this.loopDepth);
        return;
      }
      case "return": {
        const v = s[1] as LlExpr;
        if (this.inHelper) {
          this.ex(v);
          c.return_();
          return;
        }
        if (v[0] !== "state") throw new Error("llhttp: return of a non-state");
        c.i32Const(v[1] as number);
        c.return_();
        return;
      }
      case "if": {
        this.ex(s[1] as LlExpr);
        c.ifVoid();
        this.depth++;
        this.stmts(s[2] as LlStmt[]);
        if (s[3] !== null) {
          c.else_();
          this.stmts(s[3] as LlStmt[]);
        }
        this.depth--;
        c.end();
        return;
      }
      case "switch": {
        const SW = this.L["sw"]!;
        this.ex(s[1] as LlExpr);
        c.localSet(SW);
        const cases = s[2] as [number[], LlStmt[]][];
        const dflt = s[3] as LlStmt[] | null;
        let opened = 0;
        for (const [vals, body] of cases) {
          vals.forEach((v, i) => {
            c.localGet(SW);
            c.i32Const(v);
            c.i32Eq();
            if (i > 0) c.i32Or();
          });
          c.ifVoid();
          this.depth++;
          opened++;
          this.stmts(body);
          c.else_();
        }
        if (dflt !== null) this.stmts(dflt);
        for (let i = 0; i < opened; i++) {
          c.end();
          this.depth--;
        }
        return;
      }
      case "expr":
        this.exprStmt(s[1] as LlExpr);
        return;
      default:
        throw new Error(`llhttp: statement ${String(s[0])}`);
    }
  },

  exprStmt(e: LlExpr): void {
    const c = this.c!;
    const P = this.L["P"]!;
    if (e[0] === "post++") {
      const t = e[1] as LlExpr;
      if (t[0] !== "p") throw new Error("llhttp: ++ of a non-p");
      c.localGet(this.L["p"]!);
      c.i32Const(1);
      c.i32Add();
      c.localSet(this.L["p"]!);
      return;
    }
    if (e[0] === "call") {
      this.ex(e);
      c.drop();
      return;
    }
    if (e[0] !== "assign") throw new Error(`llhttp: expression statement ${String(e[0])}`);
    const op = e[1] as string;
    const lhs = e[2] as LlExpr;
    const rhs = e[3] as LlExpr;
    const valueOf = (wide: boolean): void => {
      if (op === "=") {
        this.rvalue(rhs, wide);
        return;
      }
      this.ex(lhs, wide);
      this.ex(rhs, wide);
      const o = op.slice(0, 1);
      if (wide) {
        if (o === "+") c.i64Add();
        else if (o === "-") c.i64Sub();
        else if (o === "*") c.i64Mul();
        else if (o === "|") c.i64Or();
        else if (o === "&") c.i64And();
        else throw new Error(`llhttp: compound ${op}`);
      } else {
        if (o === "+") c.i32Add();
        else if (o === "-") c.i32Sub();
        else if (o === "*") c.i32Mul();
        else if (o === "|") c.i32Or();
        else if (o === "&") c.i32And();
        else throw new Error(`llhttp: compound ${op}`);
      }
    };
    switch (lhs[0]) {
      case "p":
        valueOf(false);
        c.localSet(this.L["p"]!);
        return;
      case "f": {
        const name = lhs[1] as string;
        const wide = name === "content_length";
        c.localGet(P);
        valueOf(wide);
        const bits = FIELD_BITS[name];
        if (!wide && bits !== undefined && bits < 32) {
          c.i32Const((1 << bits) - 1);
          c.i32And();
        }
        c.structSet(this.PT, this.fieldIdx(name));
        return;
      }
      case "l": {
        const name = lhs[1] as string;
        if (name === "match_seq") {
          // (status, current): the call pushes both.
          this.ex(rhs);
          c.localSet(this.L["msc"]!);
          c.localSet(this.L["mss"]!);
          return;
        }
        valueOf(name === "need");
        c.localSet(this.L[name]!);
        return;
      }
      default:
        throw new Error(`llhttp: assignment target ${String(lhs[0])}`);
    }
  },

  /* ── the generated parts ────────────────────────────────────────── */

  /** `llhttp__internal__c_<name>(parser[, match]) -> i32`. */
  helper(name: string): number {
    const h = LL_HELPERS[name];
    if (h === undefined) throw new Error(`llhttp: helper ${name}`);
    const params: ValType[] = h.match ? [this.pref, I32] : [this.pref];
    return this.fn(`c.${name.slice("llhttp__internal__c_".length)}`, params, [I32], (f) => {
      const saved = { c: this.c, L: this.L, depth: this.depth, inHelper: this.inHelper };
      this.c = f.c;
      this.L = { P: 0, ...(h.match ? { match: 1 } : {}) };
      this.depth = 0;
      this.inHelper = true;
      this.stmts(h.body);
      f.c.unreachable();
      this.c = saved.c;
      this.L = saved.L;
      this.depth = saved.depth;
      this.inHelper = saved.inHelper;
    });
  },

  /** llparse__match_sequence_{id,to_lower,to_lower_unsafe}:
   * `(parser, buf, p, endp, blobOff, len, mode) -> (status, current)`. */
  matchSeqFn(): number {
    return this.fn("matchSeq", [this.pref, this.bufRef, I32, I32, I32, I32, I32], [I32, I32], (f, $) => {
      const [P, B, PP, E, OFF, LEN, MODE] = [0, 1, 2, 3, 4, 5, 6];
      const IDX = f.local(I32);
      const CUR = f.local(I32);
      const idxF = this.fieldIdx("_index");
      $.put(IDX, $.get(this.PT, idxF, $.l(P)));
      $.while($.ne($.l(PP), $.l(E)), () => {
        $.put(CUR, $.agetU(this.deps.bufType(), $.l(B), $.l(PP)));
        // to_lower: 'A'..'Z' | 0x20; to_lower_unsafe: | 0x20.
        $.if($.eq($.l(MODE), $.i(1)), () => {
          $.if($.both($.ge($.l(CUR), $.i(65)), $.le($.l(CUR), $.i(90))), () => $.put(CUR, $.or($.l(CUR), $.i(0x20))));
        });
        $.if($.eq($.l(MODE), $.i(2)), () => $.put(CUR, $.or($.l(CUR), $.i(0x20))));
        $.if(
          $.eq($.l(CUR), $.agetU(this.i8Arr, $.g(this.blobGlobal()), $.add($.l(OFF), $.l(IDX)))),
          () => {
            $.put(IDX, $.add($.l(IDX), $.i(1)));
            $.if($.eq($.l(IDX), $.l(LEN)), () => {
              // kMatchComplete: reset, current = p (the matched byte).
              $.set(this.PT, idxF, $.l(P), $.i(0));
              $.do($.i(0), $.l(PP));
              $.ret();
            });
          },
          () => {
            $.set(this.PT, idxF, $.l(P), $.i(0));
            $.do($.i(2), $.l(PP));
            $.ret();
          },
        );
        $.put(PP, $.add($.l(PP), $.i(1)));
      });
      $.set(this.PT, idxF, $.l(P), $.l(IDX));
      $.do($.i(1), $.l(PP));
    });
  },

  /** llhttp__internal__run(parser, buf, p, endp) -> next state (-1 = s_error). */
  run(): number {
    return this.fn("run", [this.pref, this.bufRef, I32, I32], [I32], (f, $) => {
      const c = f.c;
      this.c = c;
      this.L = {
        P: 0,
        buf: 1,
        p: 2,
        endp: 3,
        cur: f.local(I32),
        match: f.local(I32),
        start: f.local(I32),
        err: f.local(I32),
        avail: f.local(I32),
        need: f.local(I64),
        mss: f.local(I32),
        msc: f.local(I32),
        sw: f.local(I32),
      };
      this.inHelper = false;
      this.emitInitConsts($);
      const n = LL_STATES.length;
      $.put(this.L["cur"]!, $.get(this.PT, this.fieldIdx("_current"), $.l(0)));
      // The resumable check: llhttp only resumes in a `case` state.
      c.loop();
      for (let i = n - 1; i >= 0; i--) c.block();
      c.block(); // the default: not a resumable state
      c.localGet(this.L["cur"]!);
      // Inside n + 1 blocks: label k targets block k from the inside.
      c.brTable(Array.from({ length: n }, (_, i) => i + 1), 0);
      c.end();
      c.unreachable();
      for (let i = 0; i < n; i++) {
        c.end();
        // State i's body: the dispatch loop is (n - 1 - i) blocks out.
        const st = LL_STATES[i]!;
        this.loopDepth = n - 1 - i;
        this.depth = 0;
        this.curTable = st.table;
        this.stmts(st.body);
        c.unreachable();
      }
      c.end(); // loop
      c.unreachable();
      this.c = null;
      void this.resumable;
      void LL_START;
    });
  },
} satisfies ThisType<LlhttpBuilder> & PartMethods;

declare module "../http-llhttp.js" {
  interface LlhttpBuilder {
    stmts: (typeof llStatesPart)["stmts"];
    stmt: (typeof llStatesPart)["stmt"];
    exprStmt: (typeof llStatesPart)["exprStmt"];
    helper: (typeof llStatesPart)["helper"];
    matchSeqFn: (typeof llStatesPart)["matchSeqFn"];
    run: (typeof llStatesPart)["run"];
  }
}
