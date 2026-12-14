/* LlhttpBuilder part: src/api.c: llhttp_init, llhttp_execute (with the
 * span callback by id), llhttp_finish, pause, resume and
 * resume_after_upgrade.
 *
 * Installed on LlhttpBuilder.prototype by installPart (http-llhttp.ts). */
import { A, type X } from "../asm.js";
import { I32 } from "../module.js";
import { LL_START } from "../llhttp-tables.js";
import {
  SPAN_CB,
  HPE_OK,
  HPE_INVALID_EOF_STATE,
  HPE_PAUSED,
  HPE_PAUSED_UPGRADE,
  HTTP_FINISH_SAFE,
  HTTP_FINISH_SAFE_WITH_CB,
  HTTP_FINISH_UNSAFE,
} from "./constants.js";
import type { LlhttpBuilder } from "../http-llhttp.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const llApiPart = {
  /* ── src/api.c ──────────────────────────────────────────────────── */

  /** llhttp_init(parser, type, settings) — llhttp__internal_init's
   * memset, then the type. */
  initFn(): number {
    return this.fn("init", [this.pref, I32], [], (f, $) => {
      const P = 0;
      const PT = this.PT;
      const F = this.deps.fields;
      for (const name of Object.keys(F)) {
        const idx = (F as unknown as Record<string, number>)[name]!;
        if (name === "content_length") {
          f.c.localGet(P);
          f.c.i64Const(0n);
          f.c.structSet(PT, idx);
        } else if (name === "reason") {
          f.c.localGet(P);
          f.c.refNull((this.deps.strRef() as { typeIndex: number }).typeIndex);
          f.c.structSet(PT, idx);
        } else if (name === "_span_pos0") {
          $.set(PT, idx, $.l(P), $.i(-1));
        } else {
          $.set(PT, idx, $.l(P), $.i(0));
        }
      }
      $.set(PT, F._current, $.l(P), $.i(LL_START));
      $.set(PT, F.type, $.l(P), $.l(1));
    });
  },

  /** The span callback named by `_span_cb0`'s id. */
  callSpanById($: A, P: number, B: number, id: X, start: X, end: X): X {
    return () => {
      const c = $.c;
      const R = $.local(I32);
      c.i32Const(0);
      c.localSet(R);
      for (const [name, n] of Object.entries(SPAN_CB)) {
        const cb = this.deps.spanCb(name);
        if (cb === null) continue;
        $.if($.eq(id, $.i(n)), () => $.put(R, $.call(cb, $.l(P), $.l(B), start, end)));
      }
      c.localGet(R);
    };
  },

  /** llhttp_execute(parser, buf, p, endp) -> errno (llhttp__internal_execute). */
  executeFn(): number {
    return this.fn("execute", [this.pref, this.bufRef, I32, I32], [I32], (f, $) => {
      const [P, B, PP, E] = [0, 1, 2, 3];
      const NEXT = f.local(I32);
      const ERR = f.local(I32);
      const F = this.deps.fields;
      const PT = this.PT;
      $.if($.ne($.get(PT, F.error, $.l(P)), $.i(0)), () => $.ret($.get(PT, F.error, $.l(P))));
      $.if($.ne($.get(PT, F._span_pos0, $.l(P)), $.i(-1)), () => $.set(PT, F._span_pos0, $.l(P), $.l(PP)));
      $.put(NEXT, $.call(this.run(), $.l(P), $.l(B), $.l(PP), $.l(E)));
      $.if($.eq($.l(NEXT), $.i(-1)), () => $.ret($.get(PT, F.error, $.l(P))));
      $.set(PT, F._current, $.l(P), $.l(NEXT));
      $.if($.ne($.get(PT, F._span_pos0, $.l(P)), $.i(-1)), () => {
        $.put(ERR, this.callSpanById($, P, B, $.get(PT, F._span_cb0, $.l(P)), $.get(PT, F._span_pos0, $.l(P)), $.l(E)));
        $.if($.ne($.l(ERR), $.i(0)), () => {
          $.set(PT, F.error, $.l(P), $.l(ERR));
          $.set(PT, F.error_pos, $.l(P), $.l(E));
          $.ret($.l(ERR));
        });
      });
      $.do($.i(0));
    });
  },

  /** llhttp_finish(parser) -> errno; `onComplete` is the
   * on_message_complete callback (CALLBACK_MAYBE). */
  finishFn(onComplete: number): number {
    return this.fn("finish", [this.pref], [I32], (f, $) => {
      const P = 0;
      const ERR = f.local(I32);
      const F = this.deps.fields;
      const PT = this.PT;
      $.if($.ne($.get(PT, F.error, $.l(P)), $.i(0)), () => $.ret($.i(0)));
      $.if($.eq($.get(PT, F.finish, $.l(P)), $.i(HTTP_FINISH_SAFE_WITH_CB)), () => {
        $.put(ERR, $.call(onComplete, $.l(P)));
        $.if($.ne($.l(ERR), $.i(HPE_OK)), () => $.ret($.l(ERR)));
        $.ret($.i(HPE_OK));
      });
      $.if($.eq($.get(PT, F.finish, $.l(P)), $.i(HTTP_FINISH_SAFE)), () => $.ret($.i(HPE_OK)));
      $.if($.eq($.get(PT, F.finish, $.l(P)), $.i(HTTP_FINISH_UNSAFE)), () => {
        f.c.localGet(P);
        this.deps.pushStrLit(f.c, "Invalid EOF state");
        f.c.structSet(PT, F.reason);
        $.ret($.i(HPE_INVALID_EOF_STATE));
      });
      $.trap(); // abort()
    });
  },

  /** llhttp_pause / llhttp_resume / llhttp_resume_after_upgrade. */
  pauseFn(): number {
    return this.fn("pause", [this.pref], [], (f, $) => {
      const P = 0;
      const F = this.deps.fields;
      $.if($.ne($.get(this.PT, F.error, $.l(P)), $.i(HPE_OK)), () => $.ret());
      $.set(this.PT, F.error, $.l(P), $.i(HPE_PAUSED));
      f.c.localGet(P);
      this.deps.pushStrLit(f.c, "Paused");
      f.c.structSet(this.PT, F.reason);
    });
  },

  resumeFn(): number {
    return this.fn("resume", [this.pref], [], (f, $) => {
      const P = 0;
      const F = this.deps.fields;
      $.if($.eq($.get(this.PT, F.error, $.l(P)), $.i(HPE_PAUSED)), () => $.set(this.PT, F.error, $.l(P), $.i(0)));
    });
  },

  resumeAfterUpgradeFn(): number {
    return this.fn("resumeAfterUpgrade", [this.pref], [], (f, $) => {
      const P = 0;
      const F = this.deps.fields;
      $.if($.eq($.get(this.PT, F.error, $.l(P)), $.i(HPE_PAUSED_UPGRADE)), () => $.set(this.PT, F.error, $.l(P), $.i(0)));
    });
  },
} satisfies ThisType<LlhttpBuilder> & PartMethods;

declare module "../http-llhttp.js" {
  interface LlhttpBuilder {
    initFn: (typeof llApiPart)["initFn"];
    callSpanById: (typeof llApiPart)["callSpanById"];
    executeFn: (typeof llApiPart)["executeFn"];
    finishFn: (typeof llApiPart)["finishFn"];
    pauseFn: (typeof llApiPart)["pauseFn"];
    resumeFn: (typeof llApiPart)["resumeFn"];
    resumeAfterUpgradeFn: (typeof llApiPart)["resumeAfterUpgradeFn"];
  }
}
