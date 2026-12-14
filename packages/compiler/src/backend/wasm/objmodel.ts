/* Units U3 + U4 (docs/design/dynamic-values.md §4.6, "U3 + U4 plan as
 * built"): the ES5 object model on dynamic values — property attributes,
 * accessors with setters, defineProperty and its readers, delete, for-in,
 * mutable prototype links, and the dynamic constructors of ES5 code.
 *
 * Present ONLY in a module whose IR reaches an object-model operation
 * (DynDeps.objModel, the emitter's prescan), so every other module is
 * byte-identical. Where live:
 *
 *  - every OBJ payload is the A2 LINKED struct, widened with a mutable
 *    prototype box, a HIDDEN entry table (the non-enumerable keys) and an
 *    object-flags word (bit 0: not extensible). A null prototype box ends
 *    the chain at Object.prototype; the interned `null` box (or the
 *    Object.prototype stand-in) means the chain ends there.
 *  - enumerable keys stay in `entries`, so every existing walker honors
 *    enumerability by construction; only own-key readers consult `hidden`.
 *  - a key whose writable/configurable is not the default rides a
 *    `$dynEntryA` subtype entry carrying flags (F_RO, F_NC; a hidden
 *    entry also F_HID and, above bit 8, its position among the enumerable
 *    keys at insertion — getOwnPropertyNames' combined order).
 *  - an accessor property is the A2 cell; one with a setter is the
 *    `$dynAcc` subtype (the getter in the ref slot, either half may be the
 *    `undefined` box). */
import type { DynBuilder } from "./dyn.js";
import { Code } from "./code.js";
import type { ValType } from "./module.js";
import { installPart } from "../../partial-class/install-part.js";
import { omKitPart } from "./om/kit.js";
import { omEntriesPart } from "./om/entries.js";
import { omCellsPart } from "./om/cells.js";
import { omSetPart } from "./om/set.js";
import { omProtoPart } from "./om/proto.js";
import { omDefinePart } from "./om/define.js";
import { omDescriptorsPart } from "./om/descriptors.js";
import { omKeysPart } from "./om/keys.js";
import { omDeletePart } from "./om/delete.js";
import { omIntegrityPart } from "./om/integrity.js";
import { omConstructPart } from "./om/construct.js";
import { omBindPart } from "./om/bind.js";
import { omDynClassPart } from "./om/dyn-class.js";

export class ObjModel {
  entryAType: number | null = null;
  accType: number | null = null;
  objProtoG: number | null = null;
  sloppyG: number | null = null;

  constructor(readonly d: DynBuilder) {}

  get k() {
    return this.d.omKit();
  }

  fn(name: string, params: ValType[], results: ValType[], locals: ValType[], body: (c: Code) => void): number {
    return this.k.cached(`om.${name}`, params, results, (idx) => {
      const c = new Code();
      body(c);
      this.k.mb.setBody(idx, locals, c.bytes());
    });
  }

  lit(c: Code, s: string): void {
    this.k.deps.lit(c, s);
  }

  concat(c: Code): void {
    c.call(this.k.deps.concat());
  }

  strRef(): ValType {
    return this.k.deps.strRef();
  }

  entriesRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.d.entriesArrayType() };
  }

  linkedRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.d.objLinkedT() };
  }

  boundType: number | null = null;

  /* ── `class X extends <dynamic>` ───────────────────────────────────── */

  dynClassType: number | null = null;
}

/* ObjModel's methods that live in part files (om/, partial-class/install-part.ts). */
installPart(ObjModel, omKitPart);
installPart(ObjModel, omEntriesPart);
installPart(ObjModel, omCellsPart);
installPart(ObjModel, omSetPart);
installPart(ObjModel, omProtoPart);
installPart(ObjModel, omDefinePart);
installPart(ObjModel, omDescriptorsPart);
installPart(ObjModel, omKeysPart);
installPart(ObjModel, omDeletePart);
installPart(ObjModel, omIntegrityPart);
installPart(ObjModel, omConstructPart);
installPart(ObjModel, omBindPart);
installPart(ObjModel, omDynClassPart);
