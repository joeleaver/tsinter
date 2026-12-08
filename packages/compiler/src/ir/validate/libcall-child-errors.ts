/* libCall chain segment: child processes, exit hooks, URLs, symbols, bytes,
 * errors, classes and assert. */
import { type IrExpr, bytesElemOfCtorName, typeEquals } from "../nodes.js";
import type { CheckCx } from "./context.js";
import { isBuiltinErrorObject } from "./helpers.js";

/** libCall's chain from child.onExit: child processes, exit hooks, url and
 * search params, symbols, island casts, bytes, errors, classes and assert. */
export function checkLibCallChildErrors(cx: CheckCx, e: IrExpr): boolean {
  const { unions, err } = cx;
  switch (e.kind) {
      case "libCall": {
        if (e.fn === "child.onExit" || e.fn === "child.onError") {
          // The listener: a closure with no params, or exactly the
          // supported parameter shapes per event — exit takes (code:
          // number | null) with an optional (signal: string | null)
          // second parameter, error exactly (err: %Error).
          const cb = e.args[1];
          const cbT = cb?.type;
          const maxParams = e.fn === "child.onExit" ? 2 : 1;
          let ok = cbT?.kind === "func" && cbT.ret.kind === "void" && cbT.params.length <= maxParams;
          if (ok && cbT?.kind === "func" && cbT.params.length >= 1) {
            const p = cbT.params[0]!;
            if (e.fn === "child.onExit") {
              const def = p.kind === "union" ? unions.get(p.unionId) : undefined;
              ok =
                def !== undefined &&
                def.arms.length === 2 &&
                def.arms[0]!.kind === "f64" &&
                def.arms[1]!.kind === "nullT";
              if (ok && cbT.params.length === 2) {
                const s = cbT.params[1]!;
                const sdef = s.kind === "union" ? unions.get(s.unionId) : undefined;
                ok =
                  sdef !== undefined &&
                  sdef.arms.length === 2 &&
                  sdef.arms.some((a) => a.kind === "string") &&
                  sdef.arms.some((a) => a.kind === "nullT");
              }
            } else {
              ok = p.kind === "object" && p.className === "%Error";
            }
          }
          if (!ok) {
            err(`libCall ${e.fn} callback shape (frontend must fence)`, e.loc);
          }
          break;
        }
        if (e.fn === "process.onExit" || e.fn === "process.offExit" ||
            e.fn === "stdin.onData" || e.fn === "stdin.onError") {
          // The listener: a void closure with no params, or exactly the
          // one supported parameter shape per event (code number / data
          // chunk bytes / error %Error).
          const cbT = e.args[0]?.type;
          let ok = cbT?.kind === "func" && cbT.ret.kind === "void" && cbT.params.length <= 1;
          if (ok && cbT?.kind === "func" && cbT.params.length === 1) {
            const p = cbT.params[0]!;
            if (e.fn === "stdin.onData") ok = p.kind === "bytes" && p.elem === "u8";
            else if (e.fn === "stdin.onError") ok = p.kind === "object" && p.className === "%Error";
            else ok = p.kind === "f64";
          }
          if (!ok) {
            err(`libCall ${e.fn} callback shape (frontend must fence)`, e.loc);
          }
          break;
        }
        if (e.fn === "spawnRes.status") {
          // Result is the module's interned `number | null` union.
          const def = e.type.kind === "union" ? unions.get(e.type.unionId) : undefined;
          const ok =
            def &&
            def.arms.length === 2 &&
            def.arms[0]!.kind === "f64" &&
            def.arms[1]!.kind === "nullT";
          if (!ok) {
            err(`libCall spawnRes.status must return the 'number | null' union`, e.loc);
          }
          break;
        }
        if (e.fn === "spawnRes.signal") {
          // Result is the module's interned `string | null` union.
          const def = e.type.kind === "union" ? unions.get(e.type.unionId) : undefined;
          const ok =
            def &&
            def.arms.length === 2 &&
            def.arms.some((a) => a.kind === "string") &&
            def.arms.some((a) => a.kind === "nullT");
          if (!ok) {
            err(`libCall spawnRes.signal must return the 'string | null' union`, e.loc);
          }
          break;
        }
        if (e.fn === "url.parse" || e.fn === "url.parseBase") {
          // Result is the interned `URL | null` union (the backend builds
          // the arms from a URL-or-null answer).
          const def = e.type.kind === "union" ? unions.get(e.type.unionId) : undefined;
          const ok =
            def &&
            def.arms.length === 2 &&
            def.arms.some((a) => a.kind === "url") &&
            def.arms.some((a) => a.kind === "nullT");
          if (!ok) {
            err(`libCall ${e.fn} must return the 'URL | null' union`, e.loc);
          }
          break;
        }
        if (e.fn === "sp.get") {
          // Result is the interned `string | null` union (the runtime
          // answers +1-or-NULL; the backend builds the arms).
          const def = e.type.kind === "union" ? unions.get(e.type.unionId) : undefined;
          const ok =
            def &&
            def.arms.length === 2 &&
            def.arms.some((a) => a.kind === "string") &&
            def.arms.some((a) => a.kind === "nullT");
          if (!ok) {
            err(`libCall sp.get must return the 'string | null' union`, e.loc);
          }
          break;
        }
        if (e.fn === "sp.fromPairs") {
          const t = e.args[0]?.type;
          const ok = t && t.kind === "array" && t.elem.kind === "array" && t.elem.elem.kind === "string";
          if (!ok) {
            err(`libCall sp.fromPairs arg 0: expected string[][], got ${t?.kind}`, e.loc);
          }
          break;
        }
        if (e.fn === "sym.desc" || e.fn === "sym.keyFor") {
          // Result is the interned `string | undefined` union (the
          // runtime answers +1-or-NULL; the backend builds the arms).
          const def = e.type.kind === "union" ? unions.get(e.type.unionId) : undefined;
          const ok =
            def &&
            def.arms.length === 2 &&
            def.arms.some((a) => a.kind === "string") &&
            def.arms.some((a) => a.kind === "undefinedT");
          if (!ok) {
            err(`libCall ${e.fn} must return the 'string | undefined' union`, e.loc);
          }
          break;
        }
        if (e.fn === "spawnRes.error") {
          // Result is the interned `%Error | undefined` union.
          const def = e.type.kind === "union" ? unions.get(e.type.unionId) : undefined;
          const ok =
            def &&
            def.arms.length === 2 &&
            def.arms.some((a) => a.kind === "object" && a.className === "%Error") &&
            def.arms.some((a) => a.kind === "undefinedT");
          if (!ok) {
            err(`libCall spawnRes.error must return the 'Error | undefined' union`, e.loc);
          }
          break;
        }
        if (e.fn === "child.pid" || e.fn === "child.exitCode") {
          // pid: the interned `number | undefined`; exitCode: `number | null`.
          const wantUnit = e.fn === "child.pid" ? "undefinedT" : "nullT";
          const def = e.type.kind === "union" ? unions.get(e.type.unionId) : undefined;
          const ok =
            def &&
            def.arms.length === 2 &&
            def.arms[0]!.kind === "f64" &&
            def.arms[1]!.kind === wantUnit;
          if (!ok) {
            err(
              `libCall ${e.fn} must return the 'number | ${wantUnit === "nullT" ? "null" : "undefined"}' union`,
              e.loc,
            );
          }
          break;
        }
        if (e.fn === "child.signalCode") {
          // the interned `string | null` (Signals | null).
          const def = e.type.kind === "union" ? unions.get(e.type.unionId) : undefined;
          const ok =
            def &&
            def.arms.length === 2 &&
            def.arms.some((a) => a.kind === "string") &&
            def.arms.some((a) => a.kind === "nullT");
          if (!ok) err("libCall child.signalCode must return the 'string | null' union", e.loc);
          break;
        }
        if (e.fn === "net.serverCloseBind") {
          // The bound close: (cbUnion) => netServer, cbUnion carrying a
          // void-returning func arm (≤1 param) and the undefined arm.
          const t = e.type;
          const cbU = t.kind === "func" && t.params.length === 1 ? t.params[0]! : null;
          const def = cbU?.kind === "union" ? unions.get(cbU.unionId) : undefined;
          const ok =
            t.kind === "func" && (t.ret.kind === "netServer" || t.ret.kind === "void") &&
            def &&
            def.arms.some((a) => a.kind === "func" && a.params.length <= 1 && a.ret.kind === "void") &&
            def.arms.some((a) => a.kind === "undefinedT");
          if (!ok) {
            err(`libCall net.serverCloseBind must produce the bound-close func type`, e.loc);
          }
          break;
        }
        if (e.fn === "child.stdout" || e.fn === "child.stderr") {
          const def = e.type.kind === "union" ? unions.get(e.type.unionId) : undefined;
          const ok =
            def &&
            def.arms.length === 2 &&
            def.arms.some((a) => a.kind === "childStream") &&
            def.arms.some((a) => a.kind === "nullT");
          if (!ok) {
            err(`libCall ${e.fn} must return the 'Readable | null' union`, e.loc);
          }
          break;
        }
        if (e.fn === "island.castFail") {
          // The deferred boundary failure's typed dummy: a promise (the
          // only cast shape the frontend defers).
          if (e.type.kind !== "promise") {
            err(`libCall island.castFail must return a promise type, got ${e.type.kind}`, e.loc);
          }
          break;
        }
        if (e.fn === "ab.view") {
          if (e.type.kind !== "bytes") err(`libCall ab.view must return a typed array, got ${e.type.kind}`, e.loc);
          break;
        }
        if (e.fn === "typed.newFromDyn") {
          if (e.type.kind !== "bytes") err(`libCall typed.newFromDyn must return a typed array, got ${e.type.kind}`, e.loc);
          break;
        }
        if (e.fn === "bytes.mark") {
          const a = e.args[1];
          if (a?.kind !== "strLit" || (a.value !== "Buffer" && a.value !== "DataView")) {
            err("libCall bytes.mark takes the kind as a string literal: Buffer or DataView", e.loc);
          }
        }
        if (e.fn === "typed.ctor") {
          const a = e.args[0];
          if (a?.kind !== "strLit" || bytesElemOfCtorName(a.value) === undefined) {
            err("libCall typed.ctor takes the constructor's name as a string literal", e.loc);
          }
        }
        if (e.fn === "global.undefRead") {
          // Always throws — the result type is whatever the declared type
          // of the undefined global mapped to (never materialized).
          break;
        }
        if (e.fn === "error.nodeThrow" || e.fn === "error.argTypeThrow" || e.fn === "error.propTypeThrow" ||
            e.fn === "fs.mkdtempChk" || e.fn === "fs.readFileChk" ||
            e.fn === "fs.opendirChk" || e.fn === "fs.watchFileChk" || e.fn === "fs.lchmodChk" ||
            e.fn === "fs.readChk" || e.fn === "fs.streamOptsChk" || e.fn === "net.connectOptsChk" ||
            e.fn === "tls.caCertsChk") {
          // Always throws — the result type is the replaced expression's
          // own (never materialized; the global.undefRead pattern). The
          // fs Chk ladders qualify: every validation failure throws
          // Node's typed error, and a full pass throws the trailing
          // compiler-rendered fence.
          break;
        }
        if (e.fn === "error.new" || e.fn === "error.newCoded") {
          // Which builtin the runtime constructs is named by the result type.
          if (!isBuiltinErrorObject(e.type)) {
            err(`libCall error.new must return a builtin error class, got ${e.type.kind}`, e.loc);
          }
          break;
        }
        if (e.fn === "error.newDom") {
          if (e.type.kind !== "object" || e.type.className !== "%DOMException") {
            err(`libCall error.newDom must return %DOMException, got ${e.type.kind}`, e.loc);
          }
          break;
        }
        if (e.fn === "error.domCode" || e.fn === "error.domHasCause" || e.fn === "error.domCause" || e.fn === "error.domClone") {
          // Receiver: exactly %DOMException (subclassing is fenced — the
          // hidden runtime slots admit no other layout).
          const recv = e.args[0];
          if (!recv || recv.type.kind !== "object" || recv.type.className !== "%DOMException") {
            err(`libCall ${e.fn} receiver must be %DOMException`, e.loc);
          }
          break;
        }
        if (e.fn === "class.name") {
          // The arg is any class value (program-dependent classval).
          if (e.args[0]?.type.kind !== "classval") {
            err(`libCall class.name takes a class value`, e.loc);
          }
          if (e.type.kind !== "string") {
            err(`libCall class.name must return string`, e.loc);
          }
          break;
        }
        if (e.fn === "assert.refEqBytes" || e.fn === "assert.bytesDeepEq") {
          // Both value slots: ONE static bytes type (the frontend's
          // same-static-type gate — a u8/u32 mix would memcmp garbage).
          const a = e.args[0]?.type;
          const b = e.args[1]?.type;
          if (a?.kind !== "bytes" || b === undefined || !typeEquals(a, b)) {
            err(`libCall ${e.fn} takes two same-typed bytes values`, e.loc);
          }
          break;
        }
        if (e.fn === "assert.refEqFn") {
          // ANY two function signatures: the compare is pointer identity.
          if (e.args[0]?.type.kind !== "func" || e.args[1]?.type.kind !== "func") {
            err(`libCall assert.refEqFn takes two function values`, e.loc);
          }
          break;
        }
        if (e.fn === "error.errno") {
          const def = e.type.kind === "union" ? unions.get(e.type.unionId) : undefined;
          if (!def || def.arms.length !== 2 || !def.arms.some((a) => a.kind === "f64") || !def.arms.some((a) => a.kind === "undefinedT")) {
            err(`libCall error.errno must return the 'number | undefined' union`, e.loc);
          }
          break;
        }
        if (e.fn === "error.code" || e.fn === "error.syscall") {
          // Receiver: any error-hierarchy object (a user subclass embeds
          // the code slot in its prefix); result: the interned
          // `string | undefined` union (the process.envGet pattern).
          const recv = e.args[0];
          if (!recv || recv.type.kind !== "object") {
            err(`libCall error.code receiver must be an error object`, e.loc);
            break;
          }
          const def = e.type.kind === "union" ? unions.get(e.type.unionId) : undefined;
          const ok =
            def &&
            def.arms.length === 2 &&
            def.arms[0]!.kind === "string" &&
            def.arms[1]!.kind === "undefinedT";
          if (!ok) {
            err(`libCall error.code must return the 'string | undefined' union`, e.loc);
          }
          break;
        }
        return true;
      }
  }
  return false;
}
