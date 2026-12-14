/* LlhttpBuilder part: src/http.c: llhttp_message_needs_eof,
 * llhttp_should_keep_alive and the before / after headers-complete and
 * after message-complete hooks.
 *
 * Installed on LlhttpBuilder.prototype by installPart (http-llhttp.ts). */
import { A, type X } from "../asm.js";
import { I32 } from "../module.js";
import {
  F_CONNECTION_KEEP_ALIVE,
  F_CONNECTION_CLOSE,
  F_CONNECTION_UPGRADE,
  F_CHUNKED,
  F_UPGRADE,
  F_CONTENT_LENGTH,
  F_SKIPBODY,
  F_TRANSFER_ENCODING,
  HTTP_REQUEST,
  HTTP_RESPONSE,
  HTTP_CONNECT,
  LENIENT_CHUNKED_LENGTH,
  LENIENT_TRANSFER_ENCODING,
  HTTP_FINISH_SAFE,
} from "./constants.js";
import type { LlhttpBuilder } from "../http-llhttp.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const llHooksPart = {
  /* ── src/http.c ─────────────────────────────────────────────────── */

  g$(P: number, name: string, $: A): X {
    return $.get(this.PT, this.fieldIdx(name), $.l(P));
  },

  /** llhttp_message_needs_eof */
  messageNeedsEofFn(): number {
    return this.fn("messageNeedsEof", [this.pref], [I32], (f, $) => {
      const P = 0;
      const flags = this.g$(P, "flags", $);
      const st = this.g$(P, "status_code", $);
      $.if($.eq(this.g$(P, "type", $), $.i(HTTP_REQUEST)), () => $.ret($.i(0)));
      $.if(
        $.or(
          $.or($.eq($.raw((c) => { st(); c.i32Const(100); c.i32DivS(); }), $.i(1)), $.eq(st, $.i(204))),
          $.or($.eq(st, $.i(304)), $.ne($.and(flags, $.i(F_SKIPBODY)), $.i(0))),
        ),
        () => $.ret($.i(0)),
      );
      $.if(
        $.both($.ne($.and(flags, $.i(F_TRANSFER_ENCODING)), $.i(0)), $.eq($.and(flags, $.i(F_CHUNKED)), $.i(0))),
        () => $.ret($.i(1)),
      );
      $.if($.ne($.and(flags, $.i(F_CHUNKED | F_CONTENT_LENGTH)), $.i(0)), () => $.ret($.i(0)));
      $.do($.i(1));
    });
  },

  /** llhttp_should_keep_alive */
  shouldKeepAliveFn(): number {
    return this.fn("shouldKeepAlive", [this.pref], [I32], (f, $) => {
      const P = 0;
      const flags = this.g$(P, "flags", $);
      $.if(
        $.both($.gt(this.g$(P, "http_major", $), $.i(0)), $.gt(this.g$(P, "http_minor", $), $.i(0))),
        () => $.if($.ne($.and(flags, $.i(F_CONNECTION_CLOSE)), $.i(0)), () => $.ret($.i(0))),
        () => $.if($.eq($.and(flags, $.i(F_CONNECTION_KEEP_ALIVE)), $.i(0)), () => $.ret($.i(0))),
      );
      $.do($.not($.call(this.messageNeedsEofFn(), $.l(P))));
    });
  },

  beforeHeadersCompleteFn(): number {
    return this.fn("beforeHeadersComplete", [this.pref], [I32], (f, $) => {
      const P = 0;
      const flags = this.g$(P, "flags", $);
      $.if(
        $.both($.ne($.and(flags, $.i(F_UPGRADE)), $.i(0)), $.ne($.and(flags, $.i(F_CONNECTION_UPGRADE)), $.i(0))),
        () => this.fset($, P, "upgrade", $.or($.eq(this.g$(P, "type", $), $.i(HTTP_REQUEST)), $.eq(this.g$(P, "status_code", $), $.i(101))), false),
        () => this.fset($, P, "upgrade", $.eq(this.g$(P, "method", $), $.i(HTTP_CONNECT)), false),
      );
      $.do($.i(0));
    });
  },

  afterHeadersCompleteFn(): number {
    return this.fn("afterHeadersComplete", [this.pref], [I32], (f, $) => {
      const P = 0;
      const HAS = f.local(I32);
      const flags = this.g$(P, "flags", $);
      const st = this.g$(P, "status_code", $);
      const isResp = $.eq(this.g$(P, "type", $), $.i(HTTP_RESPONSE));
      $.put(HAS, $.or($.ne($.and(flags, $.i(F_CHUNKED)), $.i(0)), $.raw((c) => {
        c.localGet(P);
        c.structGet(this.PT, this.fieldIdx("content_length"));
        c.i64Const(0n);
        c.i64GtU();
      })));
      $.if(
        $.or(
          $.both(
            $.ne(this.g$(P, "upgrade", $), $.i(0)),
            $.or($.or($.eq(this.g$(P, "method", $), $.i(HTTP_CONNECT)), $.ne($.and(flags, $.i(F_SKIPBODY)), $.i(0))), $.not($.l(HAS))),
          ),
          $.both(isResp, $.eq(st, $.i(101))),
        ),
        () => $.ret($.i(1)),
      );
      $.if($.both(isResp, $.eq(st, $.i(100))), () => $.ret($.i(0)));
      $.if(
        $.or(
          $.ne($.and(flags, $.i(F_SKIPBODY)), $.i(0)),
          $.both(isResp, $.or($.or($.eq(st, $.i(102)), $.eq(st, $.i(103))), $.or($.eq(st, $.i(204)), $.eq(st, $.i(304))))),
        ),
        () => $.ret($.i(0)),
      );
      $.if($.ne($.and(flags, $.i(F_CHUNKED)), $.i(0)), () => $.ret($.i(2)));
      $.if($.ne($.and(flags, $.i(F_TRANSFER_ENCODING)), $.i(0)), () => {
        $.if(
          $.both(
            $.eq(this.g$(P, "type", $), $.i(HTTP_REQUEST)),
            $.eq($.and(this.g$(P, "lenient_flags", $), $.i(LENIENT_CHUNKED_LENGTH | LENIENT_TRANSFER_ENCODING)), $.i(0)),
          ),
          () => $.ret($.i(5)),
        );
        $.ret($.i(4));
      });
      $.if($.eq($.and(flags, $.i(F_CONTENT_LENGTH)), $.i(0)), () => {
        $.if($.not($.call(this.messageNeedsEofFn(), $.l(P))), () => $.ret($.i(0)));
        $.ret($.i(4));
      });
      $.if($.raw((c) => {
        c.localGet(P);
        c.structGet(this.PT, this.fieldIdx("content_length"));
        c.i64Eqz();
      }), () => $.ret($.i(0)));
      $.do($.i(3));
    });
  },

  afterMessageCompleteFn(): number {
    return this.fn("afterMessageComplete", [this.pref], [I32], (f, $) => {
      const P = 0;
      const K = f.local(I32);
      $.put(K, $.call(this.shouldKeepAliveFn(), $.l(P)));
      this.fset($, P, "finish", $.i(HTTP_FINISH_SAFE), false);
      this.fset($, P, "flags", $.i(0), false);
      $.do($.l(K));
    });
  },
} satisfies ThisType<LlhttpBuilder> & PartMethods;

declare module "../http-llhttp.js" {
  interface LlhttpBuilder {
    g$: (typeof llHooksPart)["g$"];
    messageNeedsEofFn: (typeof llHooksPart)["messageNeedsEofFn"];
    shouldKeepAliveFn: (typeof llHooksPart)["shouldKeepAliveFn"];
    beforeHeadersCompleteFn: (typeof llHooksPart)["beforeHeadersCompleteFn"];
    afterHeadersCompleteFn: (typeof llHooksPart)["afterHeadersCompleteFn"];
    afterMessageCompleteFn: (typeof llHooksPart)["afterMessageCompleteFn"];
  }
}
