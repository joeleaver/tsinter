/* HttpBuilder part: what is read as a property: the net and llhttp
 * builders, the emitter's refs, and the lazily defined types (the
 * entry, chunk, string, eq, outputData, header-value, header-entry and
 * agent-map arrays, and each struct's type index).
 *
 * Installed on HttpBuilder.prototype by installPart (http.ts). */
import { F64, I32, I64, type ValType } from "../module.js";
import { NetBuilder } from "../net.js";
import { LlhttpBuilder } from "../http-llhttp.js";
import { EQ_REF, LL } from "./layout.js";
import type { HttpBuilder } from "../http.js";
import type { PartAccessors } from "../../../partial-class/install-part.js";

export const httpbTypeAccessorsPart = {
  get net(): NetBuilder {
    return this.deps.net();
  },

  get strRef(): ValType {
    return this.deps.strRef();
  },

  get errRef(): ValType {
    return this.ref(this.deps.errType());
  },

  get bytesRef(): ValType {
    return this.ref(this.deps.bytesType());
  },

  get eclosRef(): ValType {
    return this.ref(this.deps.errClos().clos);
  },

  get vclosRef(): ValType {
    return this.ref(this.deps.voidClos().clos);
  },

  get sockRef(): ValType {
    return this.net.sockRef();
  },

  get srvRef(): ValType {
    return this.net.srvRef();
  },

  get sockT(): number {
    return this.net.sockType();
  },

  get srvT(): number {
    return this.net.srvType();
  },

  get entT(): number {
    return this.type("ent", () =>
      this.mb.structType([
        { storage: EQ_REF, mutable: false },
        { storage: I32, mutable: false },
        { storage: I32, mutable: true },
      ]),
    );
  },

  get entArrT(): number {
    return this.type("entArr", () => this.mb.arrayType(this.ref(this.entT), true));
  },

  get chunkArrT(): number {
    return this.type("chunkArr", () => this.mb.arrayType(this.bytesRef, true));
  },

  get strArrT(): number {
    return this.type("strArr", () => this.mb.arrayType(this.strRef, true));
  },

  get eqArrT(): number {
    return this.type("eqArr", () => this.mb.arrayType(EQ_REF, true));
  },

  /** $od: one outputData entry. */
  get odT(): number {
    return this.type("od", () =>
      this.mb.structType([
        { storage: this.strRef, mutable: true },
        { storage: this.bytesRef, mutable: true },
        { storage: I32, mutable: false },
        { storage: this.eclosRef, mutable: false },
      ]),
    );
  },

  get odArrT(): number {
    return this.type("odArr", () => this.mb.arrayType(this.ref(this.odT), true));
  },

  /** $hv: a header value. Self-referential (an array of values). */
  get hvT(): number {
    return this.type("hv", () =>
      this.mb.structType([
        { storage: I32, mutable: false }, // V_KIND
        { storage: this.strRef, mutable: false }, // V_STR
        { storage: F64, mutable: false }, // V_NUM
        { storage: EQ_REF, mutable: true }, // V_ARR (an $hv array)
        { storage: I32, mutable: true }, // V_ARR_N
      ]),
    );
  },

  get hvArrT(): number {
    return this.type("hvArr", () => this.mb.arrayType(this.ref(this.hvT), true));
  },

  /** $hent: one kOutHeaders entry. */
  get hentT(): number {
    return this.type("hent", () =>
      this.mb.structType([
        { storage: this.strRef, mutable: false },
        { storage: this.strRef, mutable: true },
        { storage: this.ref(this.hvT), mutable: true },
      ]),
    );
  },

  get hentArrT(): number {
    return this.type("hentArr", () => this.mb.arrayType(this.ref(this.hentT), true));
  },

  /** $amap: one key of an agent table. */
  get amapT(): number {
    return this.type("amap", () =>
      this.mb.structType([
        { storage: this.strRef, mutable: false },
        { storage: this.ref(this.eqArrT), mutable: true },
        { storage: I32, mutable: true },
        { storage: I32, mutable: false }, // a distinct layout from $ent
      ]),
    );
  },

  get amapArrT(): number {
    return this.type("amapArr", () => this.mb.arrayType(this.ref(this.amapT), true));
  },

  get strT(): number {
    return this.deps.strType();
  },

  get ll(): LlhttpBuilder {
    this.llField ??= new LlhttpBuilder(this.mb, {
      parserType: () => this.parserT(),
      fields: LL,
      bufType: () => this.deps.bufType(),
      pushStrLit: (c, s) => this.deps.pushStrLit(c, s),
      strRef: () => this.strRef,
      spanCb: (name) => this.spanCb(name),
      plainCb: (name) => this.plainCb(name),
    });
    return this.llField;
  },

  get PT(): number {
    return this.parserT();
  },

  get IT(): number {
    return this.incT();
  },

  get OT(): number {
    return this.outT();
  },

  get RT(): number {
    return this.resT();
  },

  get HT(): number {
    return this.hsrvT();
  },

  get CT(): number {
    return this.creqT();
  },

  /** $hcli: a socket's client-side listener closures (lib/_http_client.js
   * and lib/_http_agent.js register module-level functions on it; one
   * closure per socket stands for each, so removeListener finds it). */
  get hcliT(): number {
    return this.type("hcli", () =>
      this.mb.structType([
        { storage: EQ_REF, mutable: false }, // 0 socketOnData
        { storage: EQ_REF, mutable: false }, // 1 socketOnEnd
        { storage: EQ_REF, mutable: false }, // 2 socketCloseListener
        { storage: EQ_REF, mutable: false }, // 3 socketErrorListener
        { storage: EQ_REF, mutable: false }, // 4 ondrain
        { storage: EQ_REF, mutable: false }, // 5 responseOnTimeout
        { storage: EQ_REF, mutable: false }, // 6 emitRequestTimeout
        { storage: EQ_REF, mutable: true }, // 7 the agent's onFree
        { storage: EQ_REF, mutable: true }, // 8 onClose
        { storage: EQ_REF, mutable: true }, // 9 onTimeout
        { storage: EQ_REF, mutable: true }, // 10 onRemove
        { storage: EQ_REF, mutable: false }, // 11 freeSocketErrorListener
        { storage: I64, mutable: false }, // a distinct layout marker
      ]),
    );
  },

  get AT(): number {
    return this.agentT();
  },

  get eqArrTPublic(): number {
    return this.eqArrT;
  },
} satisfies ThisType<HttpBuilder> & PartAccessors;

declare module "../http.js" {
  interface HttpBuilder {
    readonly net: (typeof httpbTypeAccessorsPart)["net"];
    readonly strRef: (typeof httpbTypeAccessorsPart)["strRef"];
    readonly errRef: (typeof httpbTypeAccessorsPart)["errRef"];
    readonly bytesRef: (typeof httpbTypeAccessorsPart)["bytesRef"];
    readonly eclosRef: (typeof httpbTypeAccessorsPart)["eclosRef"];
    readonly vclosRef: (typeof httpbTypeAccessorsPart)["vclosRef"];
    readonly sockRef: (typeof httpbTypeAccessorsPart)["sockRef"];
    readonly srvRef: (typeof httpbTypeAccessorsPart)["srvRef"];
    readonly sockT: (typeof httpbTypeAccessorsPart)["sockT"];
    readonly srvT: (typeof httpbTypeAccessorsPart)["srvT"];
    readonly entT: (typeof httpbTypeAccessorsPart)["entT"];
    readonly entArrT: (typeof httpbTypeAccessorsPart)["entArrT"];
    readonly chunkArrT: (typeof httpbTypeAccessorsPart)["chunkArrT"];
    readonly strArrT: (typeof httpbTypeAccessorsPart)["strArrT"];
    readonly eqArrT: (typeof httpbTypeAccessorsPart)["eqArrT"];
    readonly odT: (typeof httpbTypeAccessorsPart)["odT"];
    readonly odArrT: (typeof httpbTypeAccessorsPart)["odArrT"];
    readonly hvT: (typeof httpbTypeAccessorsPart)["hvT"];
    readonly hvArrT: (typeof httpbTypeAccessorsPart)["hvArrT"];
    readonly hentT: (typeof httpbTypeAccessorsPart)["hentT"];
    readonly hentArrT: (typeof httpbTypeAccessorsPart)["hentArrT"];
    readonly amapT: (typeof httpbTypeAccessorsPart)["amapT"];
    readonly amapArrT: (typeof httpbTypeAccessorsPart)["amapArrT"];
    readonly strT: (typeof httpbTypeAccessorsPart)["strT"];
    readonly ll: (typeof httpbTypeAccessorsPart)["ll"];
    readonly PT: (typeof httpbTypeAccessorsPart)["PT"];
    readonly IT: (typeof httpbTypeAccessorsPart)["IT"];
    readonly OT: (typeof httpbTypeAccessorsPart)["OT"];
    readonly RT: (typeof httpbTypeAccessorsPart)["RT"];
    readonly HT: (typeof httpbTypeAccessorsPart)["HT"];
    readonly CT: (typeof httpbTypeAccessorsPart)["CT"];
    readonly hcliT: (typeof httpbTypeAccessorsPart)["hcliT"];
    readonly AT: (typeof httpbTypeAccessorsPart)["AT"];
    readonly eqArrTPublic: (typeof httpbTypeAccessorsPart)["eqArrTPublic"];
  }
}
