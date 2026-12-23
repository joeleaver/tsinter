/* INC-29 U4 — node:dgram (UDP over IPv4) on the WasmGC tier.
 *
 * THE SPLIT (abi.ts netCall ops 20-23, evPoll source 2 kinds 20-21). The
 * host does what libuv's uv_udp_* do — bind (creating the socket), connect,
 * send one datagram, start receiving, close — and answers facts: a
 * handle, an errno, the bound address, a received datagram and its
 * sender. Everything Node does lives HERE, transcribed from Node v24.18.1's
 * lib/dgram.js and lib/internal/dgram.js: the bind / connect state
 * machines and their queue of work deferred until 'listening', send's
 * signature shuffle and validation ladder (sliceBuffer, fixBufferList,
 * validatePort), the nextTick positions of 'listening', 'connect' and
 * 'close', and the errors (ERR_SOCKET_ALREADY_BOUND,
 * ERR_SOCKET_DGRAM_IS_CONNECTED, ERR_SOCKET_DGRAM_NOT_RUNNING,
 * ERR_SOCKET_BAD_PORT, ERR_BUFFER_OUT_OF_BOUNDS, ExceptionWithHostPort).
 *
 * Out of this tier (each a named fence): a host NAME for an address (dgram
 * resolves it with dns.lookup), send callbacks and buffer lists, and a
 * bind port outside 0..65535. udp6 does not lower.
 *
 * SEMANTICS.md S090 registers where this tier and Node part. */
import { A, Fn, type X } from "./asm.js";
import type { BytesStructType } from "./codeb/bytes-struct.js";
import { I32, ModuleBuilder, type ValType } from "./module.js";
import { NetBuilder } from "./net.js";
import {
  HOST_FAILURE,
} from "./dgramb/codes.js";
import {
  EQ_REF,
} from "./dgramb/layout.js";
import type { DgramDeps } from "./dgramb/deps.js";
import { installPart } from "../../partial-class/install-part.js";
import { dgramListenersPart } from "./dgramb/listeners.js";
import { dgramClosuresPart } from "./dgramb/closures.js";
import { dgramMemoryPart } from "./dgramb/memory.js";
import { dgramBindPart } from "./dgramb/bind.js";
import { dgramConnectPart } from "./dgramb/connect.js";
import { dgramSendPart } from "./dgramb/send.js";
import { dgramSendCheckPart } from "./dgramb/send-check.js";
import { dgramHandlePart } from "./dgramb/handle.js";

export class DgramBuilder {
  readonly fns = new Map<string, number>();
  readonly types = new Map<string, number>();

  constructor(
    readonly mb: ModuleBuilder,
    readonly deps: DgramDeps,
  ) {}

  get net(): NetBuilder {
    return this.deps.net();
  }

  fn(name: string, params: ValType[], results: ValType[], build: (f: Fn, $: A) => void): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType(params, results), `%w.dgram.${name}`);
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
  get DT(): number {
    return this.deps.dynT();
  }
  get dynRef(): ValType {
    return this.deps.dynRef();
  }

  type(key: string, make: () => number): number {
    const hit = this.types.get(key);
    if (hit !== undefined) return hit;
    const t = make();
    this.types.set(key, t);
    return t;
  }

  get entT(): number {
    return this.type("ent", () =>
      this.mb.openStructType("dgram:ent", [
        { storage: EQ_REF, mutable: false },
        { storage: I32, mutable: false },
        { storage: I32, mutable: true },
      ]),
    );
  }
  get entArrT(): number {
    return this.type("entArr", () => this.mb.arrayType(this.ref(this.entT), true));
  }
  get eqArrT(): number {
    return this.type("eqArr", () => this.mb.arrayType(EQ_REF, true));
  }

  /** type:dgramSocket */
  udpT(): number {
    return this.type("udp", () => {
      const ent = this.ref(this.entArrT);
      return this.mb.openStructType("dgram:sock", [
        { storage: I32, mutable: true }, // U_H
        { storage: I32, mutable: true }, // U_BIND
        { storage: I32, mutable: true }, // U_CONN
        { storage: I32, mutable: true }, // U_REUSE
        { storage: I32, mutable: true }, // U_UNREF
        { storage: I32, mutable: true }, // U_RECV
        { storage: I32, mutable: true }, // U_CLOSED
        { storage: this.strRef, mutable: true }, // U_LADDR
        { storage: I32, mutable: true }, // U_LPORT
        { storage: this.ref(this.eqArrT), mutable: true }, // U_QUEUE
        { storage: I32, mutable: true }, // U_QN
        { storage: I32, mutable: true }, // U_QSET
        { storage: EQ_REF, mutable: true }, // U_LSUCC
        ...Array.from({ length: 5 }, () => [
          { storage: ent, mutable: true },
          { storage: I32, mutable: true },
        ]).flat(),
      ]);
    });
  }
  udpRef(): ValType {
    return this.ref(this.udpT());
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
  excReturn($: A, v?: X): void {
    $.if($.g(this.deps.excKind()), () => $.ret(v));
  }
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
  /** A named fence: ends the program (GH #86). */
  fence($: A, what: string): void {
    this.deps.fence($.c, () => this.lit($, `${what} is not supported yet`)());
  }
  trap($: A): void {
    this.deps.namedTrap($.c, HOST_FAILURE);
  }
}

/* DgramBuilder's methods that live in part files (dgramb/, partial-class/install-part.ts). */
installPart(DgramBuilder, dgramListenersPart);
installPart(DgramBuilder, dgramClosuresPart);
installPart(DgramBuilder, dgramMemoryPart);
installPart(DgramBuilder, dgramBindPart);
installPart(DgramBuilder, dgramConnectPart);
installPart(DgramBuilder, dgramSendPart);
installPart(DgramBuilder, dgramSendCheckPart);
installPart(DgramBuilder, dgramHandlePart);
