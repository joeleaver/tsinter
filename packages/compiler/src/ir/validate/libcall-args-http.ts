/* libCall chain segment: variadic arguments; process, http, net and tls results. */
import { type IrExpr, type IrType, F64, JSVAL } from "../nodes.js";
import type { CheckCx } from "./context.js";

/** libCall's chain from console.call: variadic arguments, and the interned
 * result and callback types of process, http, net and tls functions. */
export function checkLibCallArgsHttp(cx: CheckCx, e: IrExpr): boolean {
  const { unions, err, expectType } = cx;
  switch (e.kind) {
      case "libCall": {
        if (e.fn === "console.call") {
          e.args.slice(3).forEach((x, i) => expectType(x, JSVAL, `libCall console.call arg ${i + 3}`));
        }
        if (e.fn === "math.hypot") {
          e.args.forEach((a, i) => expectType(a, F64, `libCall math.hypot arg ${i}`));
        }
        if (e.fn === "string.fromCharCode") {
          // One packed f64[] or one bytes value (the spread form).
          const t = e.args[0]?.type;
          const ok =
            t && ((t.kind === "array" && t.elem.kind === "f64") || t.kind === "bytes");
          if (!ok) {
            err(`libCall string.fromCharCode arg 0: expected number[] or bytes, got ${t?.kind}`, e.loc);
          }
          break;
        }
        if (e.fn === "process.envGet") {
          // Result is the module's interned `string | undefined` union.
          const def = e.type.kind === "union" ? unions.get(e.type.unionId) : undefined;
          const ok =
            def &&
            def.arms.length === 2 &&
            def.arms[0]!.kind === "string" &&
            def.arms[1]!.kind === "undefinedT";
          if (!ok) {
            err(`libCall process.envGet must return the 'string | undefined' union`, e.loc);
          }
          break;
        }
        if (e.fn === "process.columns") {
          // Result is the module's interned `number | undefined` union.
          const def = e.type.kind === "union" ? unions.get(e.type.unionId) : undefined;
          const ok =
            def &&
            def.arms.length === 2 &&
            def.arms[0]!.kind === "f64" &&
            def.arms[1]!.kind === "undefinedT";
          if (!ok) {
            err(`libCall process.columns must return the 'number | undefined' union`, e.loc);
          }
          break;
        }
        if (e.fn === "http.createServer" || e.fn === "http2.createServerReq") {
          // The request handler: void, at most (req, res) in order.
          const cbT = e.args[0]?.type;
          let ok = cbT?.kind === "func" && cbT.ret.kind === "void" && cbT.params.length <= 2;
          if (ok && cbT?.kind === "func") {
            const [p0, p1] = cbT.params;
            if (p0 !== undefined && p0.kind !== "httpReq") ok = false;
            if (p1 !== undefined && p1.kind !== "httpRes") ok = false;
          }
          if (!ok) {
            err(`libCall ${e.fn} handler shape (frontend must fence)`, e.loc);
          }
          break;
        }
        if (e.fn === "http.serverOnRequest") {
          // The 'request' listener: the same shape as http.createServer's
          // handler — void, at most (req, res) in order.
          const cbT = e.args[1]?.type;
          let ok = cbT?.kind === "func" && cbT.ret.kind === "void" && cbT.params.length <= 2;
          if (ok && cbT?.kind === "func") {
            const [p0, p1] = cbT.params;
            if (p0 !== undefined && p0.kind !== "httpReq") ok = false;
            if (p1 !== undefined && p1.kind !== "httpRes") ok = false;
          }
          if (!ok) {
            err(`libCall http.serverOnRequest handler shape (frontend must fence)`, e.loc);
          }
          break;
        }
        if (e.fn === "http2.serverOnSessionError") {
          const cbT = e.args[1]?.type;
          if (cbT?.kind !== "func" || cbT.ret.kind !== "void") {
            err(`libCall http2.serverOnSessionError callback shape (frontend must fence)`, e.loc);
          }
          break;
        }
        if (e.fn === "http.reqOnData") {
          const cbT = e.args[1]?.type;
          let ok = cbT?.kind === "func" && cbT.ret.kind === "void" && cbT.params.length <= 1;
          if (ok && cbT?.kind === "func" && cbT.params.length === 1) {
            const p = cbT.params[0]!;
            // dyn = the checked-dynamic listener's adapter (the chunk
            // boxes Buffer-flavored in the runtime data thunk).
            ok = (p.kind === "bytes" && p.elem === "u8") || p.kind === "dyn";
          }
          if (!ok) {
            err(`libCall http.reqOnData callback shape (frontend must fence)`, e.loc);
          }
          break;
        }
        if (e.fn === "http.reqStatusCode") {
          // Result is the module's interned `number | undefined` union.
          const def = e.type.kind === "union" ? unions.get(e.type.unionId) : undefined;
          const ok =
            def &&
            def.arms.length === 2 &&
            def.arms[0]!.kind === "f64" &&
            def.arms[1]!.kind === "undefinedT";
          if (!ok) {
            err(`libCall http.reqStatusCode must return the 'number | undefined' union`, e.loc);
          }
          break;
        }
        if (e.fn === "net.sockRemoteAddress") {
          // Result is the interned `string | undefined` union (envGet's).
          const def = e.type.kind === "union" ? unions.get(e.type.unionId) : undefined;
          const ok =
            def &&
            def.arms.length === 2 &&
            def.arms[0]!.kind === "string" &&
            def.arms[1]!.kind === "undefinedT";
          if (!ok) {
            err(`libCall net.sockRemoteAddress must return the 'string | undefined' union`, e.loc);
          }
          break;
        }
        if (e.fn === "net.sockEncrypted") {
          // Result is the interned `boolean | undefined` union.
          const def = e.type.kind === "union" ? unions.get(e.type.unionId) : undefined;
          const ok =
            def &&
            def.arms.length === 2 &&
            def.arms[0]!.kind === "bool" &&
            def.arms[1]!.kind === "undefinedT";
          if (!ok) {
            err(`libCall net.sockEncrypted must return the 'boolean | undefined' union`, e.loc);
          }
          break;
        }
        if (e.fn === "tls.sockAuthError") {
          // Result is the interned `string | null` union (Node's
          // authorizationError: the verify-failure code string, or null).
          const def = e.type.kind === "union" ? unions.get(e.type.unionId) : undefined;
          const ok =
            def &&
            def.arms.length === 2 &&
            def.arms[0]!.kind === "string" &&
            def.arms[1]!.kind === "nullT";
          if (!ok) {
            err(`libCall tls.sockAuthError must return the 'string | null' union`, e.loc);
          }
          break;
        }
        if (e.fn === "http.requestCb" || e.fn === "https.requestCb" ||
            e.fn === "http.requestUrlCb" || e.fn === "http.clientOnResponse" ||
            e.fn === "http.requestAgentCb" || e.fn === "https.requestAgentCb" ||
            e.fn === "https.requestUrlCb") {
          // The response listener: void, no params or exactly (res: httpReq).
          const cbT = e.args[
            e.fn === "http.requestCb" ? 7
            : e.fn === "https.requestCb" ? 9
            : e.fn === "http.requestUrlCb" || e.fn === "https.requestUrlCb" ? 3
            : e.fn === "http.requestAgentCb" ? 8
            : e.fn === "https.requestAgentCb" ? 10
            : 1]?.type;
          let ok = cbT?.kind === "func" && cbT.ret.kind === "void" && cbT.params.length <= 1;
          if (ok && cbT?.kind === "func" && cbT.params.length === 1) {
            ok = cbT.params[0]!.kind === "httpReq";
          }
          if (!ok) {
            err(`libCall ${e.fn} callback shape (frontend must fence)`, e.loc);
          }
          break;
        }
        if (e.fn === "http.reqOnError" || e.fn === "http.clientOnError") {
          // The error listener: void, no params or exactly (err: %Error).
          const cbT = e.args[1]?.type;
          let ok = cbT?.kind === "func" && cbT.ret.kind === "void" && cbT.params.length <= 1;
          if (ok && cbT?.kind === "func" && cbT.params.length === 1) {
            const p = cbT.params[0]!;
            ok = p.kind === "object" && p.className === "%Error";
          }
          if (!ok) {
            err(`libCall ${e.fn} callback shape (frontend must fence)`, e.loc);
          }
          break;
        }
        if (e.fn === "net.sockRead") {
          // Result is the interned `Buffer | null` union.
          const def = e.type.kind === "union" ? unions.get(e.type.unionId) : undefined;
          const ok =
            def &&
            def.arms.length === 2 &&
            def.arms.some((a) => a.kind === "bytes" && a.elem === "u8") &&
            def.arms.some((a) => a.kind === "nullT");
          if (!ok) {
            err(`libCall net.sockRead must return the 'Buffer | null' union`, e.loc);
          }
          break;
        }
        if (e.fn === "http.serverOnUpgrade" || e.fn === "http.clientOnUpgrade" ||
            e.fn === "http.serverOnConnect") {
          // (req, socket, head) or any shorter prefix, void return. The
          // 'connect' registration additionally admits a socket slot
          // that is a UNION carrying a netSocket arm (the h2 compat
          // listener — the emitted adapter wraps the socket there).
          const cbT = e.args[1]?.type;
          let ok = cbT?.kind === "func" && cbT.ret.kind === "void" && cbT.params.length <= 3;
          if (ok && cbT?.kind === "func") {
            const [p0, p1, p2] = cbT.params;
            if (p0 !== undefined && p0.kind !== "httpReq") ok = false;
            if (p1 !== undefined && p1.kind !== "netSocket") {
              if (e.fn === "http.serverOnConnect" && p1?.kind === "union") {
                const def = unions.get(p1.unionId);
                if (!def || !def.arms.some((a) => a.kind === "netSocket")) ok = false;
              } else {
                ok = false;
              }
            }
            if (p2 !== undefined && !(p2.kind === "bytes" && p2.elem === "u8")) ok = false;
          }
          if (!ok) {
            err(`libCall ${e.fn} callback shape (frontend must fence)`, e.loc);
          }
          break;
        }
        if (e.fn === "net.listenOptsCb") {
          const t = e.args[4]?.type;
          const funcOk = (x: IrType | undefined): boolean =>
            x?.kind === "func" && x.params.length === 0 && x.ret.kind === "void";
          let ok = funcOk(t);
          if (!ok && t?.kind === "union") {
            const def = unions.get(t.unionId);
            ok = !!def && def.arms.length === 2 && def.arms.some((a) => funcOk(a)) &&
              def.arms.some((a) => a.kind === "undefinedT");
          }
          if (!ok) {
            err(`libCall net.listenOptsCb callback shape (frontend must fence)`, e.loc);
          }
          break;
        }
        if (e.fn === "net.connectLookup") {
          // The caller's resolver: (hostname: string, options: unknown,
          // callback: (err: <union>, addresses: <record[]>) => void) =>
          // void — the emitter synthesizes the answer thunk from these
          // types, so the structure must hold.
          const t = e.args[2]?.type;
          let ok =
            t?.kind === "func" && t.ret.kind === "void" && t.params.length === 3 &&
            t.params[0]!.kind === "string" && t.params[1]!.kind === "dyn";
          if (ok && t?.kind === "func") {
            const cbT = t.params[2]!;
            ok = cbT.kind === "func" && cbT.ret.kind === "void" && cbT.params.length === 2 &&
              cbT.params[0]!.kind === "union" &&
              cbT.params[1]!.kind === "array" && cbT.params[1]!.elem.kind === "record";
          }
          if (!ok) {
            err(`libCall net.connectLookup resolver shape (frontend must fence)`, e.loc);
          }
          break;
        }
        if (e.fn === "http.requestConn" || e.fn === "http.requestConnCb") {
          const dialT = e.args[0]?.type;
          if (!(dialT?.kind === "func" && dialT.params.length === 0 && dialT.ret.kind === "netSocket")) {
            err(`libCall ${e.fn} dialer shape (frontend must fence)`, e.loc);
            break;
          }
          if (e.fn === "http.requestConnCb") {
            const cbT = e.args[6]?.type;
            const ok = cbT?.kind === "func" && cbT.ret.kind === "void" && cbT.params.length <= 1 &&
              (cbT.params[0] === undefined || cbT.params[0].kind === "httpReq");
            if (!ok) err(`libCall ${e.fn} callback shape (frontend must fence)`, e.loc);
          }
          break;
        }
        if (e.fn === "http.reqStatusMessage") {
          // Result is the interned `string | undefined` union (reqHeader's).
          const def = e.type.kind === "union" ? unions.get(e.type.unionId) : undefined;
          const ok =
            def &&
            def.arms.length === 2 &&
            def.arms.some((a) => a.kind === "string") &&
            def.arms.some((a) => a.kind === "undefinedT");
          if (!ok) {
            err(`libCall http.reqStatusMessage must return the 'string | undefined' union`, e.loc);
          }
          break;
        }
        if (e.fn === "http.resGetHeader") {
          // Result is the interned `number | string | undefined` union.
          const def = e.type.kind === "union" ? unions.get(e.type.unionId) : undefined;
          const ok =
            def &&
            def.arms.length === 3 &&
            def.arms.some((a) => a.kind === "f64") &&
            def.arms.some((a) => a.kind === "string") &&
            def.arms.some((a) => a.kind === "undefinedT");
          if (!ok) {
            err(`libCall http.resGetHeader must return the 'number | string | undefined' union`, e.loc);
          }
          break;
        }
        if (e.fn === "http.reqHeader") {
          // Result is the interned `string | undefined` union (envGet's).
          const def = e.type.kind === "union" ? unions.get(e.type.unionId) : undefined;
          const ok =
            def &&
            def.arms.length === 2 &&
            def.arms[0]!.kind === "string" &&
            def.arms[1]!.kind === "undefinedT";
          if (!ok) {
            err(`libCall ${e.fn} must return the 'string | undefined' union`, e.loc);
          }
          break;
        }
        return true;
      }
  }
  return false;
}
