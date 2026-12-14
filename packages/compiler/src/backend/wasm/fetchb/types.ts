/* FetchBuilder part: the struct and array types of fetch's values
 * (strings arrays, Headers, a request, a Response, the request table,
 * AbortSignal, ArrayBuffer, a signal's closure) and the request table's
 * globals.
 *
 * Installed on FetchBuilder.prototype by installPart (fetch.ts). */
import { F64, I32 } from "../module.js";
import { EV_FIRST_CAPACITY } from "./abi.js";
import type { FetchBuilder } from "../fetch.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const fetchTypesPart = {
  /* ── types ─────────────────────────────────────────────────────────── */

  strArrT(): number {
    return this.type("strArr", () => this.mb.arrayType(this.strRef, true));
  },

  hdrsT(): number {
    return this.type("hdrs", () =>
      this.mb.structType([
        { storage: this.ref(this.strArrT()), mutable: false }, // H_NAMES
        { storage: this.ref(this.strArrT()), mutable: false }, // H_VALUES
        { storage: I32, mutable: false }, // H_N
        { storage: I32, mutable: false }, // a marker (shape distinctness)
      ]),
    );
  },

  reqT(): number {
    return this.type("req", () =>
      this.mb.structType([
        { storage: I32, mutable: false }, // R_H
        { storage: this.deps.promRef(), mutable: false }, // R_P
        { storage: { kind: "ref", nullable: true, typeIndex: this.respT() }, mutable: true }, // R_RESP
        { storage: I32, mutable: true }, // R_STATE
        { storage: F64, mutable: false }, // a marker (shape distinctness)
      ]),
    );
  },

  respT(): number {
    return this.type("resp", () =>
      this.mb.structType([
        { storage: F64, mutable: false }, // S_STATUS
        { storage: this.strRef, mutable: false }, // S_STATUSTEXT
        { storage: this.strRef, mutable: false }, // S_URL
        { storage: I32, mutable: false }, // S_REDIRECTED
        { storage: I32, mutable: false }, // S_NULLBODY
        { storage: this.ref(this.hdrsT()), mutable: false }, // S_HDRS
        { storage: I32, mutable: true }, // S_BODYST
        { storage: this.bytesRef, mutable: true }, // S_BODY
        { storage: this.errRef, mutable: true }, // S_ERR
        { storage: I32, mutable: true }, // S_USED
        { storage: this.deps.promRef(), mutable: true }, // S_WAITP
        { storage: I32, mutable: true }, // S_WAITK
        { storage: this.strRef, mutable: false }, // S_TYPE
      ]),
    );
  },

  reqArrT(): number {
    return this.type("reqArr", () => this.mb.arrayType(this.ref(this.reqT()), true));
  },

  sigT(): number {
    return this.type("sig", () =>
      this.mb.structType([
        { storage: I32, mutable: true }, // G_ABORTED
        { storage: this.errRef, mutable: true }, // G_REASON
        { storage: this.ref(this.reqArrT()), mutable: true }, // G_LIS
        { storage: I32, mutable: true }, // G_LISN
        { storage: I32, mutable: false }, // a marker (shape distinctness)
        { storage: I32, mutable: false },
      ]),
    );
  },

  abT(): number {
    return this.type("ab", () =>
      this.mb.structType([
        { storage: this.bytesRef, mutable: false },
        { storage: F64, mutable: false }, // a marker (shape distinctness)
        { storage: F64, mutable: false },
      ]),
    );
  },

  /** The timer closure: the void closure plus the signal it aborts. */
  sigClosT(): number {
    return this.type("sigClos", () => {
      const pair = this.deps.voidClos();
      return this.mb.subStructType(
        "%w.fetch.sigClos",
        [
          { storage: { kind: "ref", nullable: false, typeIndex: pair.fn }, mutable: false },
          { storage: this.ref(this.sigT()), mutable: false },
        ],
        pair.clos,
      );
    });
  },

  g(): NonNullable<FetchBuilder["globalsField"]> {
    if (this.globalsField === null) {
      const arr = this.reqArrT();
      this.globalsField = {
        table: this.mb.addGlobal(this.ref(arr), true, (w) => {
          w.u8(0xd0);
          w.sleb(arr);
        }),
        live: this.mb.addGlobal(I32, true, (w) => {
          w.u8(0x41);
          w.sleb(0);
        }),
        cap: this.mb.addGlobal(I32, true, (w) => {
          w.u8(0x41);
          w.sleb(EV_FIRST_CAPACITY);
        }),
      };
    }
    return this.globalsField;
  },

  /** The i32 global counting requests that hold the loop. */
  liveGlobal(): number {
    return this.g().live;
  },
} satisfies ThisType<FetchBuilder> & PartMethods;

declare module "../fetch.js" {
  interface FetchBuilder {
    strArrT: (typeof fetchTypesPart)["strArrT"];
    hdrsT: (typeof fetchTypesPart)["hdrsT"];
    reqT: (typeof fetchTypesPart)["reqT"];
    respT: (typeof fetchTypesPart)["respT"];
    reqArrT: (typeof fetchTypesPart)["reqArrT"];
    sigT: (typeof fetchTypesPart)["sigT"];
    abT: (typeof fetchTypesPart)["abT"];
    sigClosT: (typeof fetchTypesPart)["sigClosT"];
    g: (typeof fetchTypesPart)["g"];
    liveGlobal: (typeof fetchTypesPart)["liveGlobal"];
  }
}
