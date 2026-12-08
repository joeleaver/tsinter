/* libCall chain segment: servers, dgram, dns, addresses, fs/os/qs results. */
import type { IrExpr, IrType } from "../nodes.js";
import type { CheckCx } from "./context.js";

/** libCall's chain from net.createServerCb: server, dgram and dns callbacks,
 * addresses, and fs/os/qs index-signature results. */
export function checkLibCallServersFs(cx: CheckCx, e: IrExpr): boolean {
  const { records, unions, err } = cx;
  switch (e.kind) {
      case "libCall": {
        if (e.fn === "net.createServerCb" || e.fn === "net.serverOnConnection" ||
            e.fn === "net.serverOnSecureConnection" ||
            e.fn === "net.sockOnData" || e.fn === "net.serverOnError" ||
            e.fn === "net.sockOnError") {
          // The program-dependent listener shapes: a void closure with no
          // params, or exactly the one supported parameter per event
          // (socket handle / data chunk bytes / error %Error). The
          // callback slot is arg 0 for createServerCb, arg 1 otherwise.
          const cbT = e.args[e.fn === "net.createServerCb" ? 0 : 1]?.type;
          let ok = cbT?.kind === "func" && cbT.ret.kind === "void" && cbT.params.length <= 1;
          if (ok && cbT?.kind === "func" && cbT.params.length === 1) {
            const p = cbT.params[0]!;
            if (e.fn === "net.sockOnData") ok = (p.kind === "bytes" && p.elem === "u8") || p.kind === "dyn";
            else if (e.fn === "net.serverOnError" || e.fn === "net.sockOnError") {
              ok = p.kind === "object" && p.className === "%Error";
            } else ok = p.kind === "netSocket";
          }
          if (!ok) {
            err(`libCall ${e.fn} callback shape (frontend must fence)`, e.loc);
          }
          break;
        }
        if (e.fn === "http2.createSecureServerSni") {
          // The SNI callback: (servername: string, cb: (err, ctx?) => void)
          // => void — as a bare func, or the `| undefined` union from the
          // conditional-spread spelling (exactly two arms: the func and
          // undefined). The cb's own params are program-interned unions
          // (Error|null, SecureContext|undefined) whose arms the emitted
          // answer thunk decodes; here the structural func shape is what
          // the validator can pin.
          const sniOk = (t: IrType | undefined): boolean =>
            t?.kind === "func" && t.ret.kind === "void" && t.params.length === 2 &&
            t.params[0]!.kind === "string" && t.params[1]!.kind === "func";
          const argT = e.args[2]?.type;
          let ok = sniOk(argT);
          if (!ok && argT?.kind === "union") {
            const def = unions.get(argT.unionId);
            ok = def !== undefined && def.arms.length === 2 &&
              def.arms.some((a) => a.kind === "undefinedT") &&
              def.arms.some((a) => sniOk(a));
          }
          if (!ok) {
            err(`libCall ${e.fn} SNI callback shape (frontend must fence)`, e.loc);
          }
          break;
        }
        if (e.fn === "dgram.onMessage" || e.fn === "dgram.onError") {
          // The dgram listener shapes: a void closure with no params, or
          // the per-event parameter shapes — message takes (msg: bytes<u8>
          // [, rinfo: record]), error the one %Error param.
          const cbT = e.args[1]?.type;
          const maxParams = e.fn === "dgram.onMessage" ? 2 : 1;
          let ok = cbT?.kind === "func" && cbT.ret.kind === "void" && cbT.params.length <= maxParams;
          if (ok && cbT?.kind === "func" && cbT.params.length >= 1) {
            if (e.fn === "dgram.onMessage") {
              const p0 = cbT.params[0]!;
              ok = p0.kind === "bytes" && p0.elem === "u8";
              const p1 = cbT.params[1];
              if (ok && p1 !== undefined) ok = p1.kind === "record";
            } else {
              const p = cbT.params[0]!;
              ok = p.kind === "object" && p.className === "%Error";
            }
          }
          if (!ok) {
            err(`libCall ${e.fn} callback shape (frontend must fence)`, e.loc);
          }
          break;
        }
        if (e.fn === "dns.lookup") {
          // The callback: void, at most (err: Error | null, address:
          // string, family: number).
          const cbT = e.args[2]?.type;
          let ok = cbT?.kind === "func" && cbT.ret.kind === "void" && cbT.params.length <= 3;
          if (ok && cbT?.kind === "func" && cbT.params.length >= 1) {
            const p0 = cbT.params[0]!;
            const def = p0.kind === "union" ? unions.get(p0.unionId) : undefined;
            ok =
              def !== undefined &&
              def.arms.length === 2 &&
              def.arms.some((a) => a.kind === "nullT") &&
              def.arms.some((a) => a.kind === "object" && a.className === "%Error");
            const p1 = cbT.params[1];
            if (ok && p1 !== undefined) ok = p1.kind === "string";
            const p2 = cbT.params[2];
            if (ok && p2 !== undefined) ok = p2.kind === "f64";
          }
          if (!ok) {
            err(`libCall dns.lookup callback shape (frontend must fence)`, e.loc);
          }
          break;
        }
        if (e.fn === "net.serverAddress") {
          // Result is the {address, family, port} record (dgram.address's
          // check, another receiver).
          const shape = e.type.kind === "record" ? records.get(e.type.shapeId) : undefined;
          const ok =
            shape !== undefined &&
            shape.fields.length === 3 &&
            shape.fields[0]!.name === "address" && shape.fields[0]!.type.kind === "string" &&
            shape.fields[1]!.name === "family" && shape.fields[1]!.type.kind === "string" &&
            shape.fields[2]!.name === "port" && shape.fields[2]!.type.kind === "f64";
          if (!ok) {
            err(`libCall net.serverAddress must return the {address, family, port} record`, e.loc);
          }
          break;
        }
        if (e.fn === "dgram.address") {
          // Result is the {address, family, port} record.
          const shape = e.type.kind === "record" ? records.get(e.type.shapeId) : undefined;
          const ok =
            shape !== undefined &&
            shape.fields.length === 3 &&
            shape.fields[0]!.name === "address" && shape.fields[0]!.type.kind === "string" &&
            shape.fields[1]!.name === "family" && shape.fields[1]!.type.kind === "string" &&
            shape.fields[2]!.name === "port" && shape.fields[2]!.type.kind === "f64";
          if (!ok) {
            err(`libCall dgram.address must return the {address, family, port} record`, e.loc);
          }
          break;
        }
        if (e.fn === "fs.readdirTypesSync") {
          // Result: the interned Dirent record array — {%dtype: f64,
          // name: string, parentPath: string} rows (canonical field
          // order; the structure lowerFsReaddirTypesCall pinned).
          const shape =
            e.type.kind === "array" && e.type.elem.kind === "record"
              ? records.get(e.type.elem.shapeId)
              : undefined;
          const ok =
            shape !== undefined &&
            !shape.tuple &&
            shape.indexValue === undefined &&
            shape.fields.length === 3 &&
            shape.fields[0]!.name === "%dtype" && shape.fields[0]!.internal === true && shape.fields[0]!.type.kind === "f64" &&
            shape.fields[1]!.name === "name" && shape.fields[1]!.type.kind === "string" &&
            shape.fields[2]!.name === "parentPath" && shape.fields[2]!.type.kind === "string";
          if (!ok) {
            err(`libCall fs.readdirTypesSync must return the Dirent record array`, e.loc);
          }
          break;
        }
        if (e.fn === "os.networkInterfaces") {
          // Result: a pure index-signature record whose value is
          // `Info[] | undefined`, Info a two-record union (one arm's
          // scopeid f64, the other's `number | undefined`) — the structure
          // lowerOsNetworkInterfacesCall pinned.
          const shape = e.type.kind === "record" ? records.get(e.type.shapeId) : undefined;
          let ok = shape !== undefined && !shape.tuple && shape.fields.length === 0 && shape.indexValue !== undefined;
          const ivDef = ok && shape!.indexValue!.kind === "union" ? unions.get(shape!.indexValue!.unionId) : undefined;
          const arrArm = ivDef?.arms.find((a) => a.kind === "array");
          ok = ok && ivDef !== undefined && ivDef.arms.length === 2 && arrArm !== undefined && ivDef.arms.some((a) => a.kind === "undefinedT");
          const infoDef = ok && arrArm!.kind === "array" && arrArm!.elem.kind === "union" ? unions.get(arrArm!.elem.unionId) : undefined;
          ok = ok && infoDef !== undefined && infoDef.arms.length === 2 && infoDef.arms.every((a) => a.kind === "record");
          if (!ok) {
            err(`libCall os.networkInterfaces must return the NetworkInterfaceInfo dictionary record`, e.loc);
          }
          break;
        }
        if (e.fn === "qs.parse") {
          // Result: a pure index-signature record whose value union
          // carries a string arm and a string[] arm (undefined tolerated
          // — @types/node's Dict — and f64 too: the header-family
          // canonicalization interns every such dictionary with the
          // number arm, type-level only) — the structure
          // lowerQuerystringParseCall pinned.
          const shape = e.type.kind === "record" ? records.get(e.type.shapeId) : undefined;
          let ok = shape !== undefined && !shape.tuple && shape.fields.length === 0 && shape.indexValue !== undefined;
          const ivDef = ok && shape!.indexValue!.kind === "union" ? unions.get(shape!.indexValue!.unionId) : undefined;
          ok = ok && ivDef !== undefined &&
            ivDef.arms.some((a) => a.kind === "string") &&
            ivDef.arms.some((a) => a.kind === "array" && a.elem.kind === "string") &&
            ivDef.arms.every((a) => a.kind === "string" || a.kind === "array" || a.kind === "undefinedT" || a.kind === "f64");
          if (!ok) {
            err(`libCall qs.parse must return the ParsedUrlQuery dictionary record`, e.loc);
          }
          break;
        }
        return true;
      }
  }
  return false;
}
