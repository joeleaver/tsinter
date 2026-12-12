/* INC-29 U2 — llhttp on the WasmGC tier: the HTTP/1 parser Node v24.18.1
 * links (deps/llhttp, llhttp 9.4.3), as wasm.
 *
 * llhttp's parser proper is generated C (llparse): one function,
 * llhttp__internal__run, whose labelled blocks are the parser's states.
 * llhttp-tables.ts carries that function converted to data, block for
 * block; llhttpb/exprs.ts and states.ts turn the data back into code —
 * one wasm function with a br_table dispatch over the state ids, every
 * `goto` a jump back to the dispatch, every `return <state>` a suspension
 * the next execute resumes from, exactly where the C resumes. The few
 * parts llhttp writes by hand (src/api.c's execute / finish / pause,
 * src/http.c's header and message hooks) are transcribed as functions of
 * their own, in llhttpb/api.ts and hooks.ts.
 *
 * The parser state is llhttp__internal_t's fields, kept in the http
 * parser struct (http.ts owns the struct and hands this builder its field
 * indices). Pointers into the input become indices into the bytes being
 * parsed: `p`, `endp`, `_span_pos0` (-1 is NULL) and `error_pos`. The
 * span callbacks (on_url, on_header_value, on_body, ...) and the plain
 * ones (on_message_begin, on_headers_complete, ...) are http.ts's
 * transcription of Node's Parser (src/node_http_parser.cc); the callbacks
 * Node leaves NULL answer 0, exactly as CALLBACK_MAYBE does for them. */
import { Code } from "./code.js";
import { A, Fn, type X } from "./asm.js";
import { ModuleBuilder, type ValType } from "./module.js";
import { LL_BLOBS, LL_STATES, LL_TABLES } from "./llhttp-tables.js";
import type { LlDeps } from "./llhttpb/deps.js";
import {
  FIELD_BITS,
} from "./llhttpb/constants.js";
import { installPart } from "../../partial-class/install-part.js";
import { llExprsPart } from "./llhttpb/exprs.js";
import { llStatesPart } from "./llhttpb/states.js";
import { llHooksPart } from "./llhttpb/hooks.js";
import { llApiPart } from "./llhttpb/api.js";

export class LlhttpBuilder {
  readonly fns = new Map<string, number>();
  blobG: number | null = null;
  tableG: number | null = null;
  i8ArrT: number | null = null;

  constructor(
    readonly mb: ModuleBuilder,
    readonly deps: LlDeps,
  ) {}

  fn(name: string, params: ValType[], results: ValType[], build: (f: Fn, $: A) => void): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType(params, results), `%w.http.ll.${name}`);
    this.fns.set(name, idx);
    const f = new Fn(params.length);
    build(f, new A(f));
    this.mb.setBody(idx, f.locals, f.c.bytes());
    return idx;
  }

  get PT(): number {
    return this.deps.parserType();
  }

  get pref(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.PT };
  }

  get bufRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.deps.bufType() };
  }

  fieldIdx(name: string): number {
    const f = (this.deps.fields as unknown as Record<string, number>)[name];
    if (f === undefined) throw new Error(`llhttp: no field ${name}`);
    return f;
  }

  /* ── constant data ──────────────────────────────────────────────── */

  get i8Arr(): number {
    this.i8ArrT ??= this.mb.arrayType("i8", true);
    return this.i8ArrT;
  }

  blobOffsets: number[] = [];

  /** The global holding every match blob back to back (lazily built). */
  blobGlobal(): number {
    if (this.blobG === null) {
      const all: number[] = [];
      for (const b of LL_BLOBS) {
        this.blobOffsets.push(all.length);
        all.push(...b);
      }
      const T = this.i8Arr;
      this.blobG = this.mb.addGlobal({ kind: "ref", nullable: true, typeIndex: T }, true, (w) => {
        w.u8(0xd0);
        w.sleb(T);
      });
      this.blobData = { offset: this.mb.internData(Uint8Array.from(all)), len: all.length };
    }
    return this.blobG;
  }

  blobData: { offset: number; len: number } | null = null;
  tableData: { offset: number; len: number } | null = null;

  tableGlobal(): number {
    if (this.tableG === null) {
      const all: number[] = [];
      for (const t of LL_TABLES) all.push(...t);
      const T = this.i8Arr;
      this.tableG = this.mb.addGlobal({ kind: "ref", nullable: true, typeIndex: T }, true, (w) => {
        w.u8(0xd0);
        w.sleb(T);
      });
      this.tableData = { offset: this.mb.internData(Uint8Array.from(all)), len: all.length };
    }
    return this.tableG;
  }

  /** Make sure the constant arrays exist (called at the top of run). */
  emitInitConsts($: A): void {
    const bg = this.blobGlobal();
    const tg = this.tableGlobal();
    const T = this.i8Arr;
    $.if($.isNull($.g(bg)), () => {
      $.c.i32Const(this.blobData!.offset);
      $.c.i32Const(this.blobData!.len);
      $.c.arrayNewData(T, 0);
      $.c.globalSet(bg);
      $.c.i32Const(this.tableData!.offset);
      $.c.i32Const(this.tableData!.len);
      $.c.arrayNewData(T, 0);
      $.c.globalSet(tg);
    });
  }

  /* ── field access ───────────────────────────────────────────────── */

  fset($: A, P: number, name: string, v: X, is64: boolean): void {
    const c = $.c;
    c.localGet(P);
    v();
    const bits = FIELD_BITS[name];
    if (!is64 && bits !== undefined && bits < 32) {
      c.i32Const((1 << bits) - 1);
      c.i32And();
    }
    c.structSet(this.PT, this.fieldIdx(name));
  }

  /** The Code currently being emitted (the interpreter's target). */
  c: Code | null = null;

  /* ── the C-subset interpreter ───────────────────────────────────── */

  /** Locals of the function under construction. */
  L: Record<string, number> = {};
  /** Extra block depth inside the current state's body (if-blocks). */
  depth = 0;
  /** The dispatch loop's depth from the state body's top level. */
  loopDepth = 0;
  /** Are we emitting a c_* helper (return = function return)? */
  inHelper = false;
  /** The state ids that are resumable (C `case` labels). */
  readonly resumable = new Set(LL_STATES.flatMap((s, i) => (s.resumable ? [i] : [])));

  /** The table index of the state being emitted (its lookup_table). */
  curTable = -1;
}

/* LlhttpBuilder's methods that live in part files (llhttpb/, partial-class/install-part.ts). */
installPart(LlhttpBuilder, llExprsPart);
installPart(LlhttpBuilder, llStatesPart);
installPart(LlhttpBuilder, llHooksPart);
installPart(LlhttpBuilder, llApiPart);
