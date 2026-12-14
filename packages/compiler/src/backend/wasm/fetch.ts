/* fetch() on the WasmGC tier (#227) through ONE host import, `fetch`
 * (abi.ts). The host does the network half with its own fetch and answers
 * plain data only — a request goes out as (method, URL, redirect mode,
 * header pairs, body bytes) and comes back as (status, statusText, url,
 * redirected, header list, body bytes) or an error's (name, message, cause
 * name / message / code). Everything a program sees is built here: the
 * promise fetch() returns, the Response / Headers / AbortSignal /
 * ArrayBuffer values (dyn HANDLEs, tags 7..10, the node:net precedent:
 * every member this surface does not model throws a named Error), the
 * body readers and their "Body is unusable" TypeError, "fetch failed" and
 * its cause, AbortSignal.timeout's unref'd timer and the TimeoutError it
 * rejects with. SEMANTICS.md S098 registers what is the host's answer.
 *
 * THE EVENT SOURCE. A fetch module is an event module (abi.ts evPoll):
 * source 6 carries a request's HEAD (fetch() fulfils), its BODY (every
 * byte, decoded by the host; the body readers settle) or a FAIL (fetch()
 * rejects before a HEAD, the body readers after one). A request holds the
 * loop from START until its BODY or FAIL is delivered, or the module
 * aborts it. Streaming (Response.body), Blob, FormData, clone() and the
 * Request / Headers / Response constructors are not modelled. */
import { A, Fn, type X } from "./asm.js";
import type { DynBuilder } from "./dyn.js";
import { DK, DYN_KIND, DYN_NUM, DYN_REF } from "./dynb/layout.js";
import { ModuleBuilder, type ValType } from "./module.js";
import type { FetchDeps } from "./fetchb/deps.js";
import { installPart } from "../../partial-class/install-part.js";
import { fetchTypesPart } from "./fetchb/types.js";
import { fetchHostPart } from "./fetchb/host.js";
import { fetchRequestPart } from "./fetchb/request.js";
import { fetchPollPart } from "./fetchb/poll.js";
import { fetchSignalPart } from "./fetchb/signal.js";
import { fetchSurfacePart } from "./fetchb/surface.js";

export class FetchBuilder {
  readonly fns = new Map<string, number>();
  readonly types = new Map<string, number>();
  globalsField: {
    table: number;
    live: number;
    cap: number;
  } | null = null;

  constructor(
    readonly mb: ModuleBuilder,
    readonly deps: FetchDeps,
  ) {}

  /* ── plumbing ──────────────────────────────────────────────────────── */

  fn(name: string, params: ValType[], results: ValType[], build: (f: Fn, $: A) => void): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType(params, results), `%w.fetch.${name}`);
    this.fns.set(name, idx);
    const f = new Fn(params.length);
    build(f, new A(f));
    this.mb.setBody(idx, f.locals, f.c.bytes());
    return idx;
  }

  type(name: string, make: () => number): number {
    const hit = this.types.get(name);
    if (hit !== undefined) return hit;
    const t = make();
    this.types.set(name, t);
    return t;
  }

  ref(typeIndex: number): ValType {
    return { kind: "ref", nullable: true, typeIndex };
  }

  get dyn(): DynBuilder {
    return this.deps.dyn();
  }

  get dynRef(): ValType {
    return this.dyn.dynRef();
  }

  get strRef(): ValType {
    return this.deps.strRef();
  }

  get errRef(): ValType {
    return this.ref(this.deps.errT());
  }

  get bytesRef(): ValType {
    return this.ref(this.deps.bytesType());
  }

  lit($: A, s: string): X {
    return () => this.deps.lit($.c, s);
  }

  cat($: A, a: X, b: X): X {
    return $.call(this.deps.concat(), a, b);
  }

  streq($: A, a: X, b: X): X {
    return $.call(this.deps.strEq(), a, b);
  }

  kind($: A, d: X): X {
    return $.get(this.dyn.dynT(), DYN_KIND, d);
  }

  isKind($: A, d: X, k: number): X {
    return $.eq(this.kind($, d), $.i(k));
  }

  isHandle($: A, d: X, tag: number): X {
    return $.andThen(this.isKind($, d, DK.HANDLE), $.deq($.get(this.dyn.dynT(), DYN_NUM, d), $.d(tag)));
  }

  payload($: A, T: number, d: X): X {
    return $.cast(T, $.get(this.dyn.dynT(), DYN_REF, d));
  }

  strOf($: A, d: X): X {
    return $.flatCast(this.deps.strType(), $.get(this.dyn.dynT(), DYN_REF, d));
  }

  boxHandle($: A, tag: number, ref: X): X {
    return $.new_(this.dyn.dynT(), $.i(DK.HANDLE), $.d(tag), ref);
  }

  boxStr($: A, s: X): X {
    return () => this.dyn.boxStr($.c, () => s());
  }

  boxBool($: A, b: X): X {
    return () => this.dyn.boxBool($.c, () => b());
  }

  boxNum($: A, n: X): X {
    return () => this.dyn.boxNum($.c, () => n());
  }

  undef($: A): X {
    return $.g(this.dyn.undefinedGlobal());
  }

  boxPromise($: A, p: X): X {
    return $.new_(this.dyn.dynT(), $.i(DK.PROMISE), $.d(0), p);
  }

  /** Fill the exception cell with a fresh `className` error. */
  throwErr($: A, className: string, name: string, msg: X, code: string | null = null): void {
    this.deps.setCellError($.c, className, name, () => msg(), code);
  }

  pending($: A): X {
    return $.g(this.deps.exc().kindG);
  }
}

/* FetchBuilder's methods that live in part files (fetchb/, partial-class/install-part.ts). */
installPart(FetchBuilder, fetchTypesPart);
installPart(FetchBuilder, fetchHostPart);
installPart(FetchBuilder, fetchRequestPart);
installPart(FetchBuilder, fetchPollPart);
installPart(FetchBuilder, fetchSignalPart);
installPart(FetchBuilder, fetchSurfacePart);
