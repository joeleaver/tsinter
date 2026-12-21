/* Assembler part: walkExprValue's libCall arms for os information and
 * network interfaces.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrType } from "../../../../../ir/nodes.js";
import {
  HOST_NUM_KIND_OS_TOTALMEM,
  HOST_STR_KIND_OS_NETWORK_INTERFACES_JSON,
  HOST_STR_KIND_OS_RELEASE,
  HOST_STR_KIND_OS_TYPE,
  HOST_STR_KIND_OS_USERINFO_HOMEDIR,
  HOST_STR_KIND_OS_USERINFO_SHELL,
  HOST_STR_KIND_OS_USERINFO_USERNAME,
} from "../../../abi.js";
import { DK, DYN_KIND, DYN_NUM, DYN_REF, ENTRY_KEY, ENTRY_VALUE, OBJ_ENTRIES, OBJ_LEN } from "../../../dynb/layout.js";
import { emitFlatCast } from "../../../stringsb/flat.js";
import { Code } from "../../../code.js";
import { I32, type ValType } from "../../../module.js";
import type { WExpr } from "../../../smb/wir.js";
import type { Assembler } from "../../../emitter.js";
import type { PartMethods } from "../../../../../partial-class/install-part.js";

export const libCallOsPart = {
  /** walkExprValue's libCall arms for os information and network
   * interfaces: a run of its if-chain (unit E10b cut it into ordered
   * segments). Returns false when none of them matched, and
   * walkExprValue tries the next segment. */
  walkLibCallOs(e: WExpr, code: Code): false | undefined {
    switch (e.kind) {
      case "libCall":
        // ── end INC-26 P5 (fs tail) ──────────────────────────────────────
        // ── INC-26 P5 — os tail (6 hostStr + 1 hostNum keys) ─────────────
        if (e.fn === "os.type" || e.fn === "os.release" || e.fn === "os.userName" || e.fn === "os.userHomedir" || e.fn === "os.userShell") {
          const kind =
            e.fn === "os.type" ? HOST_STR_KIND_OS_TYPE
            : e.fn === "os.release" ? HOST_STR_KIND_OS_RELEASE
            : e.fn === "os.userName" ? HOST_STR_KIND_OS_USERINFO_USERNAME
            : e.fn === "os.userHomedir" ? HOST_STR_KIND_OS_USERINFO_HOMEDIR
            : HOST_STR_KIND_OS_USERINFO_SHELL;
          code.i32Const(kind);
          code.i32Const(0); // index ignored for these kinds
          code.call(this.proc.readHostStr());
          return;
        }
        if (e.fn === "os.totalmem") {
          code.i32Const(HOST_NUM_KIND_OS_TOTALMEM);
          code.i32Const(0); // arg ignored for this kind
          code.call(this.hostNumFuncOrThrow());
          return;
        }
        if (e.fn === "os.networkInterfaces") {
          // INC-26 P5 3C-3 (brief-p5-delta-3c.txt 0c29d591, POST-ACK #5):
          // the entry point is this inline dispatch arm — no separate
          // helper, matching readdirTypesSync's own precedent. Walks the
          // CALL's own result type exactly as ir/validate.ts:3928-3941
          // checks it (never validate.ts's own maps — the union ids live
          // ON the IR types themselves, ir/nodes.ts:273): e.type (a pure
          // index-signature record, 0 declared fields) -> indexValue is
          // {kind:"union", unionId:U1} (`Info[] | undefined`) -> U1's
          // array arm's elem is {kind:"union", unionId:U2} (the two Info
          // record arms) -> each arm's OWN "scopeid" field distinguishes
          // IPv6 (f64 directly) from IPv4 (a THIRD union, U3, whose
          // undefinedT arm is what M-14 wants: the tier's OWN "omitted
          // optional field" representation — the SAME unit singleton
          // `unionWrap` uses for a unit-typed value, `this.unions.
          // unitGlobal`, never a materialized runtime undefined).
          // Field order (address, netmask, family, mac, internal, cidr,
          // [scopeid]) and the whole tag-by-scopeid-shape discriminator
          // are the LLVM lane's own vendored reference (emitter.ts
          // ~10638-10829), read for structure only — no C, no manual
          // retain/release (this tier's GC needs none).
          if (e.type.kind !== "record") throw new Error("wasm emitter bug: os.networkInterfaces result is not a record");
          const dictShape = this.recordShapes.get(e.type.shapeId);
          if (dictShape === undefined || dictShape.indexValue === undefined) {
            throw new Error("wasm emitter bug: os.networkInterfaces dict shape missing indexValue");
          }
          const ivType = dictShape.indexValue;
          if (ivType.kind !== "union") throw new Error("wasm emitter bug: os.networkInterfaces indexValue is not a union");
          const u1Def = this.unionDef(ivType.unionId);
          const arrTag = u1Def.arms.findIndex((a) => a.kind === "array");
          const arrArm = u1Def.arms[arrTag];
          if (arrTag < 0 || arrArm === undefined || arrArm.kind !== "array" || arrArm.elem.kind !== "union") {
            throw new Error("wasm emitter bug: os.networkInterfaces bucket union shape");
          }
          const infoUnionId = arrArm.elem.unionId;
          const u2Def = this.unionDef(infoUnionId);
          if (u2Def.arms.length !== 2) throw new Error("wasm emitter bug: os.networkInterfaces Info union arity");
          let ipv6Tag = -1;
          let ipv4Tag = -1;
          for (let i = 0; i < u2Def.arms.length; i++) {
            const arm = u2Def.arms[i]!;
            if (arm.kind !== "record") throw new Error("wasm emitter bug: os.networkInterfaces Info arm not a record");
            const armShape = this.recordShapes.get(arm.shapeId);
            const scopeidType = armShape?.fields.find((f) => f.name === "scopeid")?.type;
            if (scopeidType?.kind === "f64") ipv6Tag = i;
            else if (scopeidType?.kind === "union") ipv4Tag = i;
          }
          if (ipv6Tag < 0 || ipv4Tag < 0) throw new Error("wasm emitter bug: os.networkInterfaces Info arms not distinguishable by scopeid");
          const ipv6Arm = u2Def.arms[ipv6Tag]!;
          const ipv4Arm = u2Def.arms[ipv4Tag]!;
          if (ipv6Arm.kind !== "record" || ipv4Arm.kind !== "record") throw new Error("wasm emitter bug: os.networkInterfaces Info arms");
          const ipv6Info = this.plainRecordInfo(ipv6Arm.shapeId, e.loc, false);
          const ipv4Info = this.plainRecordInfo(ipv4Arm.shapeId, e.loc, false);
          if (ipv6Info === null || ipv4Info === null) {
            code.unreachable();
            return;
          }
          const ipv4Shape = this.recordShapes.get(ipv4Arm.shapeId)!;
          const ipv4ScopeidType = ipv4Shape.fields.find((f) => f.name === "scopeid")!.type;
          if (ipv4ScopeidType.kind !== "union") throw new Error("wasm emitter bug: os.networkInterfaces IPv4 scopeid type");
          const u3Def = this.unionDef(ipv4ScopeidType.unionId);
          const undefTag3 = u3Def.arms.findIndex((a) => a.kind === "undefinedT");
          if (undefTag3 < 0) throw new Error("wasm emitter bug: os.networkInterfaces IPv4 scopeid union has no undefined arm");
          const cidrType6 = this.recordShapes.get(ipv6Arm.shapeId)!.fields.find((f) => f.name === "cidr")?.type;
          const cidrType4 = ipv4Shape.fields.find((f) => f.name === "cidr")?.type;
          if (cidrType6?.kind !== "union" || cidrType4?.kind !== "union" || cidrType6.unionId !== cidrType4.unionId) {
            throw new Error("wasm emitter bug: os.networkInterfaces cidr union shape");
          }
          const cidrDef = this.unionDef(cidrType6.unionId);
          const cidrStrTag = cidrDef.arms.findIndex((a) => a.kind === "string");
          const cidrNullTag = cidrDef.arms.findIndex((a) => a.kind === "nullT");
          if (cidrStrTag < 0 || cidrNullTag < 0) throw new Error("wasm emitter bug: os.networkInterfaces cidr union arms");

          const dictInfo = this.recordInfo(e.type.shapeId, e.loc, false);
          if (dictInfo === null || dictInfo.overflow === null) {
            code.unreachable();
            return;
          }
          const vecInfo = this.vecInfoFor(arrArm as IrType & { kind: "array" }, e.loc);
          if (vecInfo === null) {
            code.unreachable();
            return;
          }
          const vecRefT = this.vecs.vecRef(vecInfo);
          const u1ArrStruct = this.unionArmStruct(ivType.unionId, arrTag, e.loc);
          const u2Ipv6Struct = this.unionArmStruct(infoUnionId, ipv6Tag, e.loc);
          const u2Ipv4Struct = this.unionArmStruct(infoUnionId, ipv4Tag, e.loc);
          const cidrStrStruct = this.unionArmStruct(cidrType6.unionId, cidrStrTag, e.loc);
          if (u1ArrStruct === null || u2Ipv6Struct === null || u2Ipv4Struct === null || cidrStrStruct === null) {
            code.unreachable();
            return;
          }
          const cidrNullGlobal = this.unions.unitGlobal(cidrDef.arms, cidrNullTag);
          const scopeidUndefGlobal = this.unions.undefGlobal();

          code.i32Const(HOST_STR_KIND_OS_NETWORK_INTERFACES_JSON);
          code.i32Const(0);
          code.call(this.proc.readHostStr());
          const RAWJSON = this.acquireScratch(this.strRef);
          code.localSet(RAWJSON);
          code.localGet(RAWJSON);
          code.call(this.json.parse());
          this.emitPendingCheck();
          const dynRefT = this.dyn.dynRef();
          const objRefT = this.dyn.objRef();
          const arrRefT = this.dyn.arrRef();
          const objT = this.dyn.objT();
          const entryT = this.dyn.entryT();
          const entriesArrT = this.dyn.entriesArrayType();
          const entryRefT: ValType = { kind: "ref", nullable: true, typeIndex: entryT };
          const TOPDYN = this.acquireScratch(dynRefT);
          code.localSet(TOPDYN);
          const TOPOBJ = this.acquireScratch(objRefT);
          this.dyn.objPayload(code, (c) => c.localGet(TOPDYN));
          code.localSet(TOPOBJ);

          const dictRecRefT: ValType = { kind: "ref", nullable: true, typeIndex: dictInfo.struct };
          const DICT = this.acquireScratch(dictRecRefT);
          code.structNewDefault(dictInfo.struct);
          code.localSet(DICT);
          code.localGet(DICT);
          code.call(this.maps.new_(dictInfo.overflow));
          code.structSet(dictInfo.struct, 0); // 0 declared fields -> the overflow slot is field 0

          // Reads ONE address-entry's own common fields (address, netmask,
          // family, mac, internal, cidr) into a fresh record of `struct`,
          // returning the record local — shared by both the IPv4 and
          // IPv6 branches, which differ ONLY in the scopeid field.
          const buildCommonFields = (struct: number, fieldIndex: Map<string, number>, addrObj: number): number => {
            const recRefT: ValType = { kind: "ref", nullable: true, typeIndex: struct };
            const REC = this.acquireScratch(recRefT);
            code.structNewDefault(struct);
            code.localSet(REC);
            for (const name of ["address", "netmask", "family", "mac"]) {
              const idx = fieldIndex.get(name)!;
              code.localGet(REC);
              code.localGet(addrObj);
              this.pushStrLit(name);
              code.call(this.dyn.objGet());
              code.structGet(this.dyn.dynT(), DYN_REF);
              emitFlatCast(code, this.strType);
              code.structSet(struct, idx);
            }
            const internalIdx = fieldIndex.get("internal")!;
            // dyn's own bool representation: {kind:DK.BOOL, num:0|1} —
            // the SAME "read DYN_NUM, compare to 0" pattern
            // emitSettledPayload's own bool fast path uses.
            code.localGet(REC);
            code.localGet(addrObj);
            this.pushStrLit("internal");
            code.call(this.dyn.objGet());
            code.structGet(this.dyn.dynT(), DYN_NUM);
            code.f64Const(0);
            code.f64Ne();
            code.structSet(struct, internalIdx);
            // cidr: string | null — the dyn KIND decides the arm (JSON
            // `null` parses to DK.NULL; a real cidr string to DK.STR).
            const cidrIdx = fieldIndex.get("cidr")!;
            const CIDRDYN = this.acquireScratch(dynRefT);
            code.localGet(addrObj);
            this.pushStrLit("cidr");
            code.call(this.dyn.objGet());
            code.localSet(CIDRDYN);
            code.localGet(REC);
            code.localGet(CIDRDYN);
            code.structGet(this.dyn.dynT(), DYN_KIND);
            code.i32Const(DK.NULL);
            code.i32Eq();
            code.ifResult({ kind: "ref", nullable: true, typeIndex: this.unions.base() });
            code.globalGet(cidrNullGlobal);
            code.else_();
            code.i32Const(cidrStrTag);
            code.localGet(CIDRDYN);
            code.structGet(this.dyn.dynT(), DYN_REF);
            emitFlatCast(code, this.strType);
            code.structNew(cidrStrStruct);
            code.end();
            code.structSet(struct, cidrIdx);
            this.releaseScratch(dynRefT, CIDRDYN);
            return REC;
          };

          const N1 = this.acquireScratch(I32);
          code.localGet(TOPOBJ);
          code.structGet(objT, OBJ_LEN);
          code.localSet(N1);
          const I1 = this.acquireScratch(I32);
          code.i32Const(0);
          code.localSet(I1);
          code.block();
          code.loop();
          code.localGet(I1);
          code.localGet(N1);
          code.i32GeU();
          code.brIf(1);
          const ENTRY = this.acquireScratch(entryRefT);
          code.localGet(TOPOBJ);
          code.structGet(objT, OBJ_ENTRIES);
          code.localGet(I1);
          code.arrayGet(entriesArrT);
          code.localSet(ENTRY);
          const IFNAME = this.acquireScratch(this.strRef);
          code.localGet(ENTRY);
          code.structGet(entryT, ENTRY_KEY);
          code.localSet(IFNAME);
          const ENTRIESDYN = this.acquireScratch(dynRefT);
          code.localGet(ENTRY);
          code.structGet(entryT, ENTRY_VALUE); this.dyn.guardCell(code);
          code.localSet(ENTRIESDYN);
          this.releaseScratch(entryRefT, ENTRY);

          const ADDRARR = this.acquireScratch(arrRefT);
          this.dyn.arrPayload(code, (c) => c.localGet(ENTRIESDYN));
          code.localSet(ADDRARR);
          this.releaseScratch(dynRefT, ENTRIESDYN);
          const N2 = this.acquireScratch(I32);
          this.dyn.arrLen(code, (c) => c.localGet(ADDRARR));
          code.localSet(N2);
          code.localGet(N2);
          code.f64ConvertI32S();
          code.call(this.vecs.newLen(vecInfo));
          const IFVEC = this.acquireScratch(vecRefT);
          code.localSet(IFVEC);
          const I2 = this.acquireScratch(I32);
          code.i32Const(0);
          code.localSet(I2);
          code.block();
          code.loop();
          code.localGet(I2);
          code.localGet(N2);
          code.i32GeU();
          code.brIf(1);
          this.dyn.arrOwn(code, (c) => c.localGet(ADDRARR), (c) => c.localGet(I2), "built");
          const ADDRDYN = this.acquireScratch(dynRefT);
          code.localSet(ADDRDYN);
          const ADDROBJ = this.acquireScratch(objRefT);
          this.dyn.objPayload(code, (c) => c.localGet(ADDRDYN));
          code.localSet(ADDROBJ);
          this.releaseScratch(dynRefT, ADDRDYN);
          // M-14: presence of "scopeid" (never a fixed field list) picks
          // the arm — IPv6 rows carry it, IPv4 rows never do (the host's
          // own JSON.stringify already omits an undefined-valued key).
          code.localGet(ADDROBJ);
          this.pushStrLit("scopeid");
          code.call(this.dyn.objGet());
          const SCOPEIDDYN = this.acquireScratch(dynRefT);
          code.localTee(SCOPEIDDYN);
          code.refIsNull();
          const infoUnionRefT: ValType = { kind: "ref", nullable: true, typeIndex: this.unions.base() };
          code.ifResult(infoUnionRefT);
          // IPv4: no scopeid key -> the always-undefined arm.
          {
            const REC = buildCommonFields(ipv4Info.struct, ipv4Info.fieldIndex, ADDROBJ);
            const scopeidIdx = ipv4Info.fieldIndex.get("scopeid")!;
            // The union's own INTERNED unit instance IS the complete
            // value — no wrapping structNew (unitGlobal already answers
            // the {tag} struct itself, matching unionWrap's own unit-type
            // arm exactly).
            code.localGet(REC);
            code.globalGet(scopeidUndefGlobal);
            code.structSet(ipv4Info.struct, scopeidIdx);
            code.i32Const(ipv4Tag);
            code.localGet(REC);
            code.structNew(u2Ipv4Struct);
            this.releaseScratch({ kind: "ref", nullable: true, typeIndex: ipv4Info.struct }, REC);
          }
          code.else_();
          // IPv6: scopeid is a real number.
          {
            const REC = buildCommonFields(ipv6Info.struct, ipv6Info.fieldIndex, ADDROBJ);
            const scopeidIdx = ipv6Info.fieldIndex.get("scopeid")!;
            code.localGet(REC);
            code.localGet(SCOPEIDDYN);
            code.structGet(this.dyn.dynT(), DYN_NUM);
            code.structSet(ipv6Info.struct, scopeidIdx);
            code.i32Const(ipv6Tag);
            code.localGet(REC);
            code.structNew(u2Ipv6Struct);
            this.releaseScratch({ kind: "ref", nullable: true, typeIndex: ipv6Info.struct }, REC);
          }
          code.end();
          this.releaseScratch(dynRefT, SCOPEIDDYN);
          this.releaseScratch(objRefT, ADDROBJ);
          const ROWU = this.acquireScratch(infoUnionRefT);
          code.localSet(ROWU);
          code.localGet(IFVEC);
          code.localGet(I2);
          code.f64ConvertI32S();
          code.localGet(ROWU);
          code.call(this.vecs.set(vecInfo));
          this.releaseScratch(infoUnionRefT, ROWU);
          code.localGet(I2);
          code.i32Const(1);
          code.i32Add();
          code.localSet(I2);
          code.br(0);
          code.end();
          code.end();
          this.releaseScratch(I32, I2);
          this.releaseScratch(arrRefT, ADDRARR);

          // Wrap this interface's own vec into the U1 array arm, insert
          // into the dict's overflow map under its own name.
          code.localGet(DICT);
          code.structGet(dictInfo.struct, 0);
          code.localGet(IFNAME);
          code.i32Const(arrTag);
          code.localGet(IFVEC);
          code.structNew(u1ArrStruct);
          code.call(this.maps.set(dictInfo.overflow));
          this.releaseScratch(vecRefT, IFVEC);
          this.releaseScratch(I32, N2);
          this.releaseScratch(this.strRef, IFNAME);

          code.localGet(I1);
          code.i32Const(1);
          code.i32Add();
          code.localSet(I1);
          code.br(0);
          code.end();
          code.end();
          this.releaseScratch(I32, I1);
          this.releaseScratch(I32, N1);
          this.releaseScratch(objRefT, TOPOBJ);
          this.releaseScratch(dynRefT, TOPDYN);
          this.releaseScratch(this.strRef, RAWJSON);
          code.localGet(DICT);
          this.releaseScratch(dictRecRefT, DICT);
          return;
        }
    }
    return false;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../../emitter.js" {
  interface Assembler {
    walkLibCallOs: (typeof libCallOsPart)["walkLibCallOs"];
  }
}
