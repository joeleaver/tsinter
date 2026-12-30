/* DynBuilder part: the get-only accessors: the lazily made helpers (the
 * object model, the typed-array constructor box, the frozen strings
 * arrays, error own keys, shapes, the prototype IC) and the flags that
 * say which optional surfaces a module builds.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { TypedCtor } from "../dyn-typed-ctor.js";
import { ObjModel } from "../objmodel.js";
import { TplFrozen } from "../tpl-frozen.js";
import { ErrOwnKeys } from "../err-own.js";
import { Shapes } from "../shapes.js";
import { ProtoIc } from "../proto-ic.js";
import type { DynBuilder } from "../dyn.js";
import type { PartAccessors } from "../../../partial-class/install-part.js";

export const dynAccessorsPart = {
  /** Units U3 + U4: the object model, where live. */
  get objModelLive(): boolean {
    return this.deps.objModel !== undefined;
  },

  get om(): ObjModel {
    this.omInst ??= new ObjModel(this);
    return this.omInst;
  },

  /** Item 10: the typed-array constructor box's `new`, call and
   * instanceof (dyn-typed-ctor.ts), where the box can exist. */
  get typedCtor(): TypedCtor {
    this.typedCtorInst ??= new TypedCtor(this, this.deps.bytesCtor!);
    return this.typedCtorInst;
  },

  /** S080: the frozen strings arrays' write surface, where live. */
  get tpl(): TplFrozen {
    this.tplInst ??= new TplFrozen(this);
    return this.tplInst;
  },

  /** GH #193: which of an error's name/message/code a program made own
   * and enumerable (err-own.ts). */
  get errOwn(): ErrOwnKeys {
    this.errOwnInst ??= new ErrOwnKeys(this);
    return this.errOwnInst;
  },

  /** U8b: the shapes of dynamic objects (shapes.ts). */
  get shapes(): Shapes {
    this.shapesInst ??= new Shapes(this);
    return this.shapesInst;
  },

  /** U8d: the prototype epoch and chain walk of the prototype caches
   * (proto-ic.ts). */
  get protoIc(): ProtoIc {
    this.protoIcInst ??= new ProtoIc(this);
    return this.protoIcInst;
  },

  /** Whether this module can build an opaque container stand-in (proto
   * codes 2-4): every reader of OBJ_PROTO tests codes exactly only then. */
  get builtinObjsLive(): boolean {
    return this.deps.builtinObjs === true;
  },

  get accessorsLive(): boolean {
    return this.deps.accessors !== undefined;
  },

  /** The accessors are those of records that carry them, and no others
   * (GH #1366, dyn-carried-cells.ts). */
  get carriedLive(): boolean {
    return this.deps.accessors?.carried === true;
  },

  get protoLinkLive(): boolean {
    return this.deps.protoLink !== undefined;
  },

  get tplLive(): boolean {
    return this.deps.tpl === true;
  },

  get regexLive(): boolean {
    return this.deps.regex !== undefined;
  },

  get urlLive(): boolean {
    return this.deps.url !== undefined;
  },

  get bytesDynLive(): boolean {
    return this.deps.bytesDyn.live;
  },

  get typedLive(): boolean {
    return this.deps.typed !== undefined;
  },

  get builtinTablesLive(): boolean {
    return this.deps.builtinTables !== undefined;
  },

  get viewsLive(): boolean {
    return this.deps.views === true;
  },

  /** SEMANTICS.md S156: does some view carry an integrity accessor? */
  get viewIntegLive(): boolean {
    return this.deps.viewInteg === true;
  },

  /** SEMANTICS.md S161: does some record view carry inherited keys
   * (VIEW_F5, a prototype literal's methods)? */
  get viewInhLive(): boolean {
    return this.deps.viewInh === true;
  },

  /** GH #655: can a class instance held in a dynamic value iterate? */
  get iterCursorsLive(): boolean {
    return this.deps.iterCursors === true;
  },

  /** GH #191: does this module mirror any user Error subclass? */
  get errViewLive(): boolean {
    return this.deps.errView !== undefined;
  },

  /** Does this module hold symbols as dynamic values / keys? */
  get symLive(): boolean {
    return this.deps.sym !== undefined;
  },
} satisfies ThisType<DynBuilder> & PartAccessors;

declare module "../dyn.js" {
  interface DynBuilder {
    readonly objModelLive: (typeof dynAccessorsPart)["objModelLive"];
    readonly om: (typeof dynAccessorsPart)["om"];
    readonly typedCtor: (typeof dynAccessorsPart)["typedCtor"];
    readonly tpl: (typeof dynAccessorsPart)["tpl"];
    readonly errOwn: (typeof dynAccessorsPart)["errOwn"];
    readonly shapes: (typeof dynAccessorsPart)["shapes"];
    readonly protoIc: (typeof dynAccessorsPart)["protoIc"];
    readonly builtinObjsLive: (typeof dynAccessorsPart)["builtinObjsLive"];
    readonly accessorsLive: (typeof dynAccessorsPart)["accessorsLive"];
    readonly carriedLive: (typeof dynAccessorsPart)["carriedLive"];
    readonly protoLinkLive: (typeof dynAccessorsPart)["protoLinkLive"];
    readonly tplLive: (typeof dynAccessorsPart)["tplLive"];
    readonly regexLive: (typeof dynAccessorsPart)["regexLive"];
    readonly urlLive: (typeof dynAccessorsPart)["urlLive"];
    readonly bytesDynLive: (typeof dynAccessorsPart)["bytesDynLive"];
    readonly typedLive: (typeof dynAccessorsPart)["typedLive"];
    readonly builtinTablesLive: (typeof dynAccessorsPart)["builtinTablesLive"];
    readonly viewsLive: (typeof dynAccessorsPart)["viewsLive"];
    readonly viewIntegLive: (typeof dynAccessorsPart)["viewIntegLive"];
    readonly viewInhLive: (typeof dynAccessorsPart)["viewInhLive"];
    readonly iterCursorsLive: (typeof dynAccessorsPart)["iterCursorsLive"];
    readonly errViewLive: (typeof dynAccessorsPart)["errViewLive"];
    readonly symLive: (typeof dynAccessorsPart)["symLive"];
  }
}
