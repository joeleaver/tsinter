/* NetBuilder part: the errors (lib/internal/errors.js): the errno,
 * host:port, uv and dns exceptions, the errno numbers and Node's
 * coded errors.
 *
 * Installed on NetBuilder.prototype by installPart (net.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import type { NetBuilder } from "../net.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const netbErrorsPart = {
  /* ── errors (lib/internal/errors.js) ───────────────────────────────── */

  /** `%w.net.code(errno) -> string` — Node's name for a negative errno. */
  codeOf(c: Code, pushErrno: () => void): void {
    pushErrno();
    c.i32Const(256);
    c.i32Sub();
    c.call(this.deps.codeName());
  },

  /** `%w.net.errnoEx(errno, syscall) -> err` — ErrnoException:
   * "<syscall> <CODE>", code CODE. */
  errnoExHelper(): number {
    return this.fn("errnoEx", [I32, this.strRef], [this.errRef], (f) => {
      const c = f.c;
      const CODE = f.local(this.strRef);
      this.codeOf(c, () => c.localGet(0));
      c.localSet(CODE);
      this.deps.newError(c, "%Error", "Error", (c2) => {
        c2.localGet(1);
        this.lit(c2, " ");
        this.concat(c2);
        c2.localGet(CODE);
        this.concat(c2);
      }, (c2) => c2.localGet(CODE));
    });
  },

  /** The " <address>:<port>" / " <address>" detail of the host-port
   * exceptions (port > 0 shows the port). */
  hostPortDetail(c: Code, addr: number, port: number): void {
    c.localGet(port);
    c.i32Const(0);
    c.i32GtS();
    c.ifResult(this.strRef);
    this.lit(c, " ");
    c.localGet(addr);
    this.concat(c);
    this.lit(c, ":");
    this.concat(c);
    c.localGet(port);
    c.f64ConvertI32S();
    c.call(this.deps.f64ToStr());
    this.concat(c);
    c.else_();
    c.localGet(addr);
    c.refIsNull();
    c.ifResult(this.strRef);
    this.lit(c, "");
    c.else_();
    c.localGet(addr);
    c.arrayLen();
    c.ifResult(this.strRef);
    this.lit(c, " ");
    c.localGet(addr);
    this.concat(c);
    c.else_();
    this.lit(c, "");
    c.end();
    c.end();
    c.end();
  },

  /** `%w.net.hostPortEx(errno, syscall, address, port) -> err` —
   * ExceptionWithHostPort: "<syscall> <CODE> <address>:<port>". */
  hostPortExHelper(): number {
    return this.fn("hostPortEx", [I32, this.strRef, this.strRef, I32], [this.errRef], (f) => {
      const c = f.c;
      const CODE = f.local(this.strRef);
      this.codeOf(c, () => c.localGet(0));
      c.localSet(CODE);
      this.deps.newError(c, "%Error", "Error", (c2) => {
        c2.localGet(1);
        this.lit(c2, " ");
        this.concat(c2);
        c2.localGet(CODE);
        this.concat(c2);
        this.hostPortDetail(c2, 2, 3);
        this.concat(c2);
      }, (c2) => c2.localGet(CODE));
    });
  },

  /** `%w.net.uvHostPortEx(errno, syscall, address, port) -> err` —
   * UVExceptionWithHostPort: "<syscall> <CODE>: <uv message> <address>:<port>". */
  uvHostPortExHelper(): number {
    return this.fn("uvHostPortEx", [I32, this.strRef, this.strRef, I32], [this.errRef], (f) => {
      const c = f.c;
      const CODE = f.local(this.strRef);
      const MSG = f.local(this.strRef);
      this.codeOf(c, () => c.localGet(0));
      c.localSet(CODE);
      // libuv's message for the host OS's errno (SEMANTICS.md S118),
      // "unknown error" for one its map lacks
      c.localGet(0);
      c.call(this.deps.osErrnoMessage());
      c.localTee(MSG);
      c.arrayLen();
      c.i32Eqz();
      c.ifVoid();
      this.lit(c, "unknown error");
      c.localSet(MSG);
      c.end();
      this.deps.newError(c, "%Error", "Error", (c2) => {
        c2.localGet(1);
        this.lit(c2, " ");
        this.concat(c2);
        c2.localGet(CODE);
        this.concat(c2);
        this.lit(c2, ": ");
        this.concat(c2);
        c2.localGet(MSG);
        this.concat(c2);
        this.hostPortDetail(c2, 2, 3);
        this.concat(c2);
      }, (c2) => c2.localGet(CODE));
    });
  },

  /** `%w.net.dnsEx(errno, hostname) -> err` — DNSException for
   * getaddrinfo: EAI_NODATA and EAI_NONAME read ENOTFOUND. */
  dnsExHelper(): number {
    return this.fn("dnsEx", [I32, this.strRef], [this.errRef], (f) => {
      const c = f.c;
      const CODE = f.local(this.strRef);
      c.localGet(0);
      this.deps.osErrnoNum(c, "EAI_NODATA");
      c.i32Eq();
      c.localGet(0);
      this.deps.osErrnoNum(c, "EAI_NONAME");
      c.i32Eq();
      c.i32Or();
      c.ifResult(this.strRef);
      this.lit(c, "ENOTFOUND");
      c.else_();
      this.codeOf(c, () => c.localGet(0));
      c.end();
      c.localSet(CODE);
      this.deps.newError(c, "%Error", "Error", (c2) => {
        this.lit(c2, "getaddrinfo ");
        c2.localGet(CODE);
        this.concat(c2);
        this.lit(c2, " ");
        this.concat(c2);
        c2.localGet(1);
        this.concat(c2);
      }, (c2) => c2.localGet(CODE));
    });
  },

  /** `() -> i32` Node's default byte highWaterMark on the host's OS (S118). */
  defaultHwmFn(): number {
    return this.deps.defaultHwm();
  },

  /** Push the host OS's libuv number for errno `name` (SEMANTICS.md S118). */
  emitErrnoNum(c: Code, name: string): void {
    this.deps.osErrnoNum(c, name);
  },

  /** Push a fresh Node error (class Error) with a literal message and code. */
  nodeErr(c: Code, message: string, code: string): void {
    this.deps.newError(c, "%Error", "Error", (c2) => this.lit(c2, message), (c2) => this.lit(c2, code));
  },
} satisfies ThisType<NetBuilder> & PartMethods;

declare module "../net.js" {
  interface NetBuilder {
    codeOf: (typeof netbErrorsPart)["codeOf"];
    errnoExHelper: (typeof netbErrorsPart)["errnoExHelper"];
    hostPortDetail: (typeof netbErrorsPart)["hostPortDetail"];
    hostPortExHelper: (typeof netbErrorsPart)["hostPortExHelper"];
    uvHostPortExHelper: (typeof netbErrorsPart)["uvHostPortExHelper"];
    dnsExHelper: (typeof netbErrorsPart)["dnsExHelper"];
    defaultHwmFn: (typeof netbErrorsPart)["defaultHwmFn"];
    emitErrnoNum: (typeof netbErrorsPart)["emitErrnoNum"];
    nodeErr: (typeof netbErrorsPart)["nodeErr"];
  }
}
