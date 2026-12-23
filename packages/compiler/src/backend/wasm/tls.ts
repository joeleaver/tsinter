/* INC-29 U4 — node:tls and node:https on the WasmGC tier.
 *
 * THE SPLIT (abi.ts tlsCall). The TLS engine is the HOST's: it builds a
 * secure context from the bytes the module hands it, secures an open net
 * handle as client or server, and answers facts — a context handle, the
 * handshake's completion with the X.509 verification code of the peer's
 * chain and the peer's leaf certificate as DER, a TLS failure's text.
 * Plaintext then travels over netCall's READ / WRITE path exactly as a
 * plain socket's bytes do. Everything Node does lives HERE, transcribed
 * from Node v24.18.1's lib/internal/tls/wrap.js, lib/tls.js,
 * lib/internal/tls/secure-context.js, lib/internal/tls/common.js,
 * lib/https.js and lib/_http_agent.js:
 *
 *   - createSecureContext's option ladders in configSecureContext's own
 *     order, with Node's exact texts; the tls.Server constructor's and
 *     tls.connect's checks around it.
 *   - the TLSSocket life cycle on the same $sock a net.Socket uses
 *     (net.ts carries S_TLS and the 'secureConnect' / 'secureConnection'
 *     lists in TLS modules only): _start, onConnectSecure (the host's
 *     verification code mapped to Node's code and OpenSSL's text, then
 *     tls.checkServerIdentity over the DER — tls-x509.ts), onConnectEnd,
 *     onServerSocketSecure, the 'secureConnect' / 'secureConnection'
 *     emits, socket.authorized / authorizationError.
 *   - the CA store: tls.rootCertificates and getCACertificates('bundled')
 *     from Node's own bundled roots (tls-roots.ts, data in the modules
 *     that read the store), 'system' / 'extra' from the host, 'default'
 *     as Node assembles it, setDefaultCACertificates with OpenSSL's PEM
 *     reading, X509_cmp's order and its errors. A client whose trust
 *     store is unmodified tells the host to use its default trust; once
 *     the store is replaced (or a `ca` option is given) the module sends
 *     the certificates themselves.
 *   - https: the server is an http server whose connection listener runs
 *     on 'secureConnection' (http.ts), the client an http ClientRequest
 *     whose Agent dials through tls.connect (http.ts hooks).
 *
 * SEMANTICS.md S090 registers where this tier and Node part. */
import { A, Fn, type X } from "./asm.js";
import type { BytesStructType } from "./codeb/bytes-struct.js";
import { I32, ModuleBuilder, type ValType } from "./module.js";
import { NetBuilder } from "./net.js";
import type { NetList } from "./netb/lists.js";
import { X509Builder } from "./tls-x509.js";
import type { TlsDeps } from "./tlsb/deps.js";
import {
  EQ_HEAP,
  EQ_REF,
  K_NULL,
  K_STR,
  K_UNDEF,
  E_A,
  E_B,
  E_N,
  type Env,
} from "./tlsb/layout.js";
import { installPart } from "../../partial-class/install-part.js";
import { tlsHostPart } from "./tlsb/host.js";
import { tlsSecureContextPart } from "./tlsb/secure-context.js";
import { tlsServerPart } from "./tlsb/server.js";
import { tlsClientPart } from "./tlsb/client.js";
import { tlsIdentityPart } from "./tlsb/identity.js";
import { tlsCaStorePart } from "./tlsb/ca-store.js";

export class TlsBuilder {
  readonly fns = new Map<string, number>();
  readonly types = new Map<string, number>();
  globalsField: {
    user: number;
    userN: number;
    bundled: number;
    dflt: number;
    system: number;
    extra: number;
    roots: number;
    rootsLen: number;
  } | null = null;
  x509Field: X509Builder | null = null;

  constructor(
    readonly mb: ModuleBuilder,
    readonly deps: TlsDeps,
  ) {}

  /* ── plumbing ─────────────────────────────────────────────────────── */

  get net(): NetBuilder {
    return this.deps.net();
  }

  get x509(): X509Builder {
    this.x509Field ??= this.deps.x509();
    return this.x509Field;
  }

  fn(name: string, params: ValType[], results: ValType[], build: (f: Fn, $: A) => void): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType(params, results), `%w.tls.${name}`);
    this.fns.set(name, idx);
    const f = new Fn(params.length);
    build(f, new A(f));
    this.mb.setBody(idx, f.locals, f.c.bytes());
    return idx;
  }

  ref(t: number): ValType {
    return { kind: "ref", nullable: true, typeIndex: t };
  }
  get strRef(): ValType {
    return this.deps.strRef();
  }
  get S(): number {
    return this.deps.strType();
  }
  get errRef(): ValType {
    return this.ref(this.deps.errType());
  }
  get BT(): BytesStructType {
    return this.deps.bytesType();
  }
  get bytesRef(): ValType {
    return this.ref(this.BT);
  }
  get B(): number {
    return this.deps.bufType();
  }
  get sockRef(): ValType {
    return this.net.sockRef();
  }
  get sockT(): number {
    return this.net.sockType();
  }
  get srvRef(): ValType {
    return this.net.srvRef();
  }
  get srvT(): number {
    return this.net.srvType();
  }
  get dynRef(): ValType {
    return this.deps.dynRef();
  }
  get DT(): number {
    return this.deps.dynT();
  }
  get tf(): ReturnType<NetBuilder["tlsFields"]> {
    return this.net.tlsFields();
  }

  type(key: string, make: () => number): number {
    const hit = this.types.get(key);
    if (hit !== undefined) return hit;
    const t = make();
    this.types.set(key, t);
    return t;
  }

  /** $tls */
  xT(): number {
    return this.type("x", () =>
      this.mb.openStructType("tls:sock", [
        { storage: I32, mutable: true }, // X_MODE
        { storage: I32, mutable: true }, // X_CTX
        { storage: I32, mutable: true }, // X_SECURE
        { storage: I32, mutable: true }, // X_CTRL
        { storage: I32, mutable: true }, // X_AUTH
        { storage: this.strRef, mutable: true }, // X_AUTHERR
        { storage: this.strRef, mutable: true }, // X_HOSTID
        { storage: this.strRef, mutable: true }, // X_SNI
        { storage: I32, mutable: true }, // X_REJECT
        { storage: this.bytesRef, mutable: true }, // X_PEER
        { storage: I32, mutable: true }, // X_HADERR
        { storage: this.sockRef, mutable: true }, // X_SOCK
        { storage: this.srvRef, mutable: true }, // X_SRV
        { storage: EQ_REF, mutable: true }, // X_ENDCB
        { storage: I32, mutable: true }, // X_REL
        { storage: this.bytesRef, mutable: true }, // X_HELD
      ]),
    );
  }
  get xRef(): ValType {
    return this.ref(this.xT());
  }

  /** $tsrv */
  tsT(): number {
    return this.type("ts", () =>
      this.mb.openStructType("tls:srv", [
        { storage: I32, mutable: true },
        { storage: I32, mutable: true },
      ]),
    );
  }

  /** $tlso */
  tlsoT(): number {
    return this.type("tlso", () =>
      this.mb.openStructType("tls:opts", [
        { storage: I32, mutable: false },
        { storage: this.bytesRef, mutable: false },
        { storage: this.strRef, mutable: false },
      ]),
    );
  }
  tlsoRef(): ValType {
    return this.ref(this.tlsoT());
  }

  /** type:secureCtx — tls.createSecureContext's answer: the host context. */
  sctxT(): number {
    return this.type("sctx", () => this.mb.openStructType("tls:ctx", [{ storage: I32, mutable: false }]));
  }
  sctxRef(): ValType {
    return this.ref(this.sctxT());
  }

  lit($: A, s: string): X {
    return () => this.deps.pushStrLit($.c, s);
  }
  cat($: A, ...parts: X[]): X {
    return () => {
      parts[0]!();
      for (let i = 1; i < parts.length; i++) {
        parts[i]!();
        $.c.call(this.deps.concat());
      }
    };
  }
  streq($: A, a: X, b: X): X {
    return $.call(this.deps.strEq(), a, b);
  }
  excReturn($: A, v?: X): void {
    $.if($.g(this.deps.excKind()), () => $.ret(v));
  }

  /* ── errors ───────────────────────────────────────────────────────── */

  err($: A, cls: "%Error" | "%TypeError" | "%RangeError", msg: X, code: string | null): X {
    return () =>
      this.deps.newError($.c, cls, cls.slice(1), () => msg(), (c) => {
        if (code === null) c.refNull(this.S);
        else this.deps.pushStrLit(c, code);
      });
  }
  throwErr($: A, cls: "%Error" | "%TypeError" | "%RangeError", msg: X, code: string | null): void {
    this.err($, cls, msg, code)();
    this.deps.throwStack($.c);
  }
  /** A named fence: "<what> is not supported yet" — ends the program
   * (GH #86). */
  fence($: A, what: X): void {
    this.deps.fence($.c, () => this.cat($, what, this.lit($, " is not supported yet"))());
  }
  /** ERR_INVALID_ARG_TYPE: `The "<name>" property|argument must be <expected>. Received ...` */
  argType($: A, name: string, expected: string, d: X): void {
    const kind = name.includes(".") ? "property" : "argument";
    this.throwErr($, "%TypeError", this.cat($, this.lit($, `The "${name}" ${kind} must be ${expected}. Received `), $.call(this.deps.specificType(), d)), "ERR_INVALID_ARG_TYPE");
  }
  /** ERR_INVALID_ARG_VALUE: `The property|argument '<name>' <reason>. Received <inspect>` */
  argValue($: A, name: string, rendered: X, reason = "is invalid"): void {
    const kind = name.includes(".") ? "property" : "argument";
    this.throwErr($, "%TypeError", this.cat($, this.lit($, `The ${kind} '${name}' ${reason}. Received `), $.call(this.cut128Fn(), rendered)), "ERR_INVALID_ARG_VALUE");
  }

  /** inspect's ERR_INVALID_ARG_VALUE cut: over 128 chars -> 128 + '...' */
  cut128Fn(): number {
    return this.fn("cut128", [this.strRef], [this.strRef], (f, $) => {
      const R = f.local(this.strRef);
      $.if($.le($.alen($.l(0)), $.i(128)), () => $.ret($.l(0)));
      $.put(R, $.anew(this.S, $.i(128)));
      $.do($.l(R), $.i(0), $.l(0), $.i(0), $.i(128));
      f.c.arrayCopy(this.S, this.S);
      $.do(this.cat($, $.l(R), this.lit($, "...")));
    });
  }

  inspectDyn($: A, d: X): X {
    return $.call(this.deps.inspectDyn(), d, $.d(0), $.d(2));
  }

  /* ── dyn reading ──────────────────────────────────────────────────── */

  /** A member's kind; an absent member (null) reads as undefined. */
  kind($: A, d: X): X {
    return $.sel(I32, $.isNull(d), $.i(K_UNDEF), $.get(this.DT, 0, d));
  }
  /** `d == null` (absent, undefined or null) */
  nullish($: A, d: X): X {
    return $.orElse($.isNull(d), $.either($.eq(this.kind($, d), $.i(K_UNDEF)), $.eq(this.kind($, d), $.i(K_NULL))));
  }
  truthy($: A, d: X): X {
    return $.andThen($.notNull(d), $.call(this.deps.truthy(), d));
  }
  isKind($: A, d: X, k: number): X {
    return $.andThen($.notNull(d), $.eq(this.kind($, d), $.i(k)));
  }
  dstr($: A, d: X): X {
    return $.flatCast(this.S, $.get(this.DT, 2, d));
  }
  /** A string or ArrayBufferView's bytes (validateKeyOrCertOption has
   * passed): a string's UTF-8, a view's bytes. */
  pemBytes($: A, d: X): X {
    return $.sel(this.bytesRef, $.eq(this.kind($, d), $.i(K_STR)), $.call(this.deps.strToBytes(), this.dstr($, d)), $.call(this.deps.dynBytes(), d));
  }

  /* ── closures ─────────────────────────────────────────────────────── */

  pairOf(kind: "void" | "sock" | "err"): { clos: number; fn: number } {
    return kind === "void" ? this.deps.voidClos() : kind === "sock" ? this.deps.sockClos() : this.deps.errClos();
  }

  envT(kind: "void" | "sock" | "err"): number {
    const pair = this.pairOf(kind);
    return this.type(`env:${kind}`, () =>
      this.mb.subStructType(
        `%w.tls.env.${kind}`,
        [
          { storage: { kind: "ref", nullable: false, typeIndex: pair.fn }, mutable: false },
          { storage: EQ_REF, mutable: false },
          { storage: EQ_REF, mutable: false },
          { storage: I32, mutable: false },
        ],
        pair.clos,
      ),
    );
  }

  closFn(name: string, kind: "void" | "sock" | "err", body: ($: A, env: Env, f: Fn, arg: number) => void): number {
    const key = `clos.${name}`;
    const hit = this.fns.get(key);
    if (hit !== undefined) return hit;
    const pair = this.pairOf(kind);
    const idx = this.mb.declareFunc(pair.fn, `%w.tls.${name}`);
    this.fns.set(key, idx);
    const env = this.envT(kind);
    const nparams = kind === "void" ? 1 : 2;
    const f = new Fn(nparams);
    const $ = new A(f);
    const e: Env = { a: f.local(EQ_REF), b: f.local(EQ_REF), n: f.local(I32) };
    $.put(e.a, $.get(env, E_A, $.cast(env, $.l(0))));
    $.put(e.b, $.get(env, E_B, $.cast(env, $.l(0))));
    $.put(e.n, $.get(env, E_N, $.cast(env, $.l(0))));
    body($, e, f, nparams > 1 ? 1 : -1);
    this.mb.setBody(idx, f.locals, f.c.bytes());
    return idx;
  }

  clos($: A, fn: number, kind: "void" | "sock" | "err", parts: { a?: X; b?: X; n?: X }): X {
    return () => {
      this.mb.declareFuncRef(fn);
      $.c.refFunc(fn);
      (parts.a ?? (() => $.c.refNull(EQ_HEAP)))();
      (parts.b ?? (() => $.c.refNull(EQ_HEAP)))();
      (parts.n ?? (() => $.c.i32Const(0)))();
      $.c.structNew(this.envT(kind));
    };
  }

  son($: A, list: NetList, owner: X, clos: X, once = false, prepend = false): void {
    $.run(this.net.addHelper(list), owner, clos, $.i(once ? 1 : 0), $.i(prepend ? 1 : 0));
  }
}

/* TlsBuilder's methods that live in part files (tlsb/, partial-class/install-part.ts). */
installPart(TlsBuilder, tlsHostPart);
installPart(TlsBuilder, tlsSecureContextPart);
installPart(TlsBuilder, tlsServerPart);
installPart(TlsBuilder, tlsClientPart);
installPart(TlsBuilder, tlsIdentityPart);
installPart(TlsBuilder, tlsCaStorePart);
