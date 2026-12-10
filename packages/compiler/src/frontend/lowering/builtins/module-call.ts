/* lowerBuiltinModuleCall: calls of a supported builtin module's functions (fs, path, os, url, ...). */
import { lowerStatCall } from "../lower-bigint.js";
import { lowerFspOpenCall } from "../lower-filehandle.js";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BuiltinModuleFn } from "../surfaces/module-fns.js";
import { FS_WRITE_FILE_DOCUMENTED_OPTIONS, READLINE_DOCUMENTED_OPTIONS, fenceOrDropOptionKey } from "../surfaces/options.js";
import { undefinedAsText } from "../exprs/undef-values.js";
import { checkedFileMode, fspCheckedFileMode } from "../containers/node-validators.js";
import { BOOL, BYTES_U8, DYN, F64, IrExpr, IrStmt, IrType, STRING, SrcLoc, VOID, arrayOf } from "../../../ir/nodes.js";
import {
  literalBoolOptions,
  optionMember,
  FS_PATH_TEXT,
  FS_DATA_TEXT,
  PATH_PARAMS,
  FS_PARAMS,
  FS_FD_MEMBERS,
  isPathModule,
  lowerArgLoose,
  checkedStrParam,
  deferArgChecks,
  lowerExistsProbe,
} from "./args.js";
import { dcChannelNameArg, dcSubscriberArg, DC_TRACE_EVENTS } from "./diagnostics-channel.js";
import { lowerFsWatchCall, lowerFsReaddirTypesCall } from "./fs-watch-dirent.js";
import {
  lowerOsUserInfoCall,
  lowerQuerystringParseCall,
  lowerQuerystringStringifyCall,
  lowerOsNetworkInterfacesCall,
} from "./os-querystring.js";

  export function lowerBuiltinModuleCall(L: Lowerer, expr: ts.CallExpression,
    bi: { module: string; member: string },
    fn: BuiltinModuleFn,
    loc: SrcLoc,): IrExpr {
    const name = expr.expression.getText();
    if (bi.module === "fs" && bi.member === "existsSync" && expr.arguments.length === 1) {
      const probe = lowerExistsProbe(L, expr.arguments[0]!, fn, loc);
      if (probe !== null) return probe;
    }
    // realpathSync ToStrings its argument: `p += ""`, as Node's own does.
    if (L.undefSlots && bi.module === "fs" && bi.member === "realpathSync" && expr.arguments.length === 1) {
      const raw = lowerArgLoose(L, expr.arguments[0]!);
      if (raw.type.kind === "dyn") return { kind: "libCall", fn: fn.fn, args: [{ kind: "libCall", fn: "dyn.toStringCoerce", args: [raw], type: STRING, loc }], type: fn.result, loc };
      if (raw.type.kind === "string") return { kind: "libCall", fn: fn.fn, args: [undefinedAsText(L, raw, loc)], type: fn.result, loc };
    }
    if (bi.module === "child_process" && bi.member === "spawnSync") {
      return L.lowerSpawnSyncCall(expr, loc);
    }
    if (bi.module === "child_process" && bi.member === "spawn") {
      return L.lowerSpawnCall(expr, loc);
    }
    if (bi.module === "fs" && bi.member === "watch") {
      return lowerFsWatchCall(L, expr, loc);
    }
    if (
      bi.module === "child_process" &&
      (bi.member === "execFileSync" || bi.member === "execSync")
    ) {
      return L.lowerExecSyncCall(expr, bi.member === "execSync", loc);
    }
    if (bi.module === "os" && bi.member === "networkInterfaces") {
      return lowerOsNetworkInterfacesCall(L, expr, loc);
    }
    // fs.readdirSync(path, { withFileTypes: true }) — the Dirent form:
    // routed BEFORE the 1-arg table completion. The options must be an
    // object literal with withFileTypes: true (encoding "utf8"/"utf-8" is
    // accepted as the default it is; recursive and encoding:'buffer'
    // fence), and the call site's mapped type must be the interned Dirent
    // record array (types.ts) — the userInfo verification stance.
    if (bi.module === "fs" && bi.member === "readdirSync" && expr.arguments.length === 2) {
      return lowerFsReaddirTypesCall(L, expr, loc);
    }
    if (bi.module === "os" && bi.member === "userInfo") {
      return lowerOsUserInfoCall(L, expr, loc);
    }
    // node:querystring — parse/stringify are entirely special-cased (the
    // sep/eq/options completions, parse's call-site-shaped dictionary
    // result, stringify's dyn-crossing object argument); decode/encode
    // are Node's own aliases of the pair (`const decode = parse` in the
    // module source) and take the same lowerings. escape/unescape ride
    // the generic table tail below.
    if (bi.module === "querystring") {
      if (bi.member === "parse" || bi.member === "decode") {
        return lowerQuerystringParseCall(L, expr, loc);
      }
      if (bi.member === "stringify" || bi.member === "encode") {
        return lowerQuerystringStringifyCall(L, expr, loc);
      }
    }
    // node:timers/promises — setTimeout([delay]) and setImmediate(): void
    // promises the shared timer heap settles. The omitted delay completes
    // to Node's 1ms floor (scr_timer_coerce_ms clamps anyway; the literal
    // keeps the emitted call self-describing); the resolve-value and
    // options (AbortSignal) forms fence per shape — a promise that
    // ignored its cancellation signal would hold the loop open where
    // Node exits.
    if (bi.module === "timers/promises") {
      const promiseVoid: IrType = { kind: "promise", inner: VOID };
      if (bi.member === "setTimeout") {
        if (expr.arguments.length > 1) {
          L.noLowering(
            "timers/promises setTimeout with a resolve value or options",
            expr.arguments[1]!,
            "the lowered form is setTimeout(delay?) resolving undefined — resolve values and AbortSignal cancellation have no lowering",
          );
        }
        const ms: IrExpr = expr.arguments[0]
          ? L.lowerExprExpecting(expr.arguments[0], F64)
          : { kind: "numLit", value: 1, type: F64, loc };
        return { kind: "libCall", fn: "tp.setTimeout", args: [ms], type: promiseVoid, loc };
      }
      if (bi.member === "setImmediate") {
        if (expr.arguments.length > 0) {
          L.noLowering(
            "timers/promises setImmediate with a resolve value",
            expr.arguments[0]!,
            "the lowered form is setImmediate() resolving undefined",
          );
        }
        return { kind: "libCall", fn: "tp.setImmediate", args: [], type: promiseVoid, loc };
      }
    }
    // node:diagnostics_channel — the module-level pub/sub surface. The
    // subscriber arguments box into the checked-dynamic tree (dyn) so JS harness wrappers
    // (test/common's mustCall — a rest-args function value) and typed
    // closures both cross; publish and the Channel methods lower in
    // lowerDcChannelMethodCall over the f64 channel handle.
    if (bi.module === "diagnostics_channel") {
      if (bi.member === "channel" && expr.arguments.length === 1) {
        const name = dcChannelNameArg(L, expr.arguments[0]!);
        return { kind: "libCall", fn: "dc.channel", args: [name], type: F64, loc };
      }
      if ((bi.member === "subscribe" || bi.member === "unsubscribe") && expr.arguments.length === 2) {
        const name = dcChannelNameArg(L, expr.arguments[0]!);
        const cb = dcSubscriberArg(L, expr.arguments[1]!);
        return bi.member === "subscribe"
          ? { kind: "libCall", fn: "dc.subscribe", args: [name, cb], type: VOID, loc }
          : { kind: "libCall", fn: "dc.unsubscribe", args: [name, cb], type: BOOL, loc };
      }
      if (bi.member === "hasSubscribers" && expr.arguments.length === 1) {
        const name = dcChannelNameArg(L, expr.arguments[0]!);
        return { kind: "libCall", fn: "dc.hasSubscribers", args: [name], type: BOOL, loc };
      }
      // tracingChannel: the string form interns the five tracing:<name>:*
      // channels; the collection form takes an object literal whose five
      // event members are Channel-typed values (Node's TracingChannelCollection).
      if (bi.member === "tracingChannel" && expr.arguments.length === 1) {
        const a = expr.arguments[0]!;
        if (ts.isObjectLiteralExpression(a)) {
          const byEvent = new Map<string, IrExpr>();
          for (const p of a.properties) {
            if (!ts.isPropertyAssignment(p) || !ts.isIdentifier(p.name) ||
                !(DC_TRACE_EVENTS as readonly string[]).includes(p.name.text)) {
              L.noLowering(
                "tracingChannel with this collection shape",
                p,
                "the supported collection form assigns each of start/end/asyncStart/asyncEnd/error a Channel value inline",
              );
            }
            byEvent.set(p.name.text, L.lowerExprExpecting(p.initializer, F64));
          }
          if (byEvent.size !== 5) {
            L.noLowering(
              "tracingChannel with a partial collection",
              a,
              "the supported collection form names all five event channels",
            );
          }
          return {
            kind: "libCall",
            fn: "dc.tracingChannelOf",
            args: DC_TRACE_EVENTS.map((ev) => byEvent.get(ev)!),
            type: F64,
            loc,
          };
        }
        const name = dcChannelNameArg(L, a);
        return { kind: "libCall", fn: "dc.tracingChannel", args: [name], type: F64, loc };
      }
    }
    // readline.createInterface({ input: process.stdin, output:
    // process.stdout }): exactly that options shape — the runtime reads
    // fd 0 and writes prompts to stdout, so any OTHER stream would be a
    // lie. `terminal` is accepted only as the literal false (the pipe
    // behavior this implements); other members fence by name.
    if (bi.module === "readline" && bi.member === "createInterface") {
      const optsNode = expr.arguments.length === 1 ? expr.arguments[0] : undefined;
      if (!optsNode || !ts.isObjectLiteralExpression(optsNode)) {
        L.noLowering(
          "createInterface with this argument shape",
          expr,
          "the supported form is createInterface({ input: process.stdin, output: process.stdout })",
        );
      }
      let sawInput = false;
      // Node writes a question's prompt only to an output stream, and
      // honours crlfDelay as `crlfDelay ? max(100, crlfDelay) : 100`: the
      // interface is told whether `output` was given and the raw delay (0,
      // falsy, when absent).
      let sawOutput = false;
      let crlfDelay: IrExpr = { kind: "numLit", value: 0, type: F64, loc };
      for (const p of optsNode.properties) {
        if (!ts.isPropertyAssignment(p) || !ts.isIdentifier(p.name)) {
          L.noLowering(
            "createInterface with this options shape",
            p,
            "spreads, computed keys, and shorthand options have no lowering — write each member inline",
          );
        }
        const member = p.name.text;
        const streamOf = (node: ts.Expression): string | null =>
          ts.isPropertyAccessExpression(node) ? L.stdlibGlobalMember(node, "process") : null;
        if (member === "input") {
          if (streamOf(p.initializer) !== "stdin") {
            L.noLowering(
              "createInterface with a non-stdin input",
              p.initializer,
              "process.stdin is the one supported input stream",
            );
          }
          sawInput = true;
        } else if (member === "output") {
          if (streamOf(p.initializer) !== "stdout") {
            L.noLowering(
              "createInterface with a non-stdout output",
              p.initializer,
              "process.stdout is the one supported output stream",
            );
          }
          sawOutput = true;
        } else if (member === "terminal") {
          const t = L.typeOf(p.initializer);
          if (!(t.flags & ts.TypeFlags.BooleanLiteral) || L.checker.typeToString(t) !== "false") {
            L.noLowering(
              "createInterface with terminal enabled",
              p.initializer,
              "terminal line editing has no lowering — the pipe behavior is what compiles",
            );
          }
        } else if (member === "crlfDelay") {
          // The splitter compares the time since a chunk-final \r with
          // the delay (Node's kSawReturnAt), so any number lowers.
          crlfDelay = L.lowerExprExpecting(p.initializer, F64);
        } else if (member === "completer") {
          L.noLowering(
            "createInterface with a completer",
            p,
            "tab completion needs an interactive terminal — the lowered interface reads piped lines (terminal: false)",
          );
        } else {
          fenceOrDropOptionKey(
            L, p, member, "createInterface", READLINE_DOCUMENTED_OPTIONS,
            "input, output, terminal: false, and crlfDelay: Infinity are the supported options",
          );
          // An undocumented key, dropped like Node drops it.
        }
      }
      if (!sawInput) {
        L.noLowering(
          "createInterface without an input stream",
          optsNode,
          "pass { input: process.stdin, output: process.stdout }",
        );
      }
      return {
        kind: "libCall",
        fn: "rl.create",
        args: [{ kind: "boolLit", value: sawOutput, type: BOOL, loc }, crlfDelay],
        type: F64,
        loc,
      };
    }
    // The Buffer forms of fs: readFileSync(path)/readFile(path) with NO
    // encoding read raw bytes (Node returns a Buffer there), and
    // writeFileSync(path, data) with bytes-typed data writes them —
    // routed BEFORE the arity/type completion against the utf8 table
    // entries.
    if (
      bi.module === "fs" &&
      bi.member === "readFileSync" &&
      expr.arguments.length === 1 &&
      L.mapTypeOf(L.typeOf(expr.arguments[0]!))?.kind !== "f64"
    ) {
      const path = checkedStrParam(L, expr.arguments[0]!, "path", FS_PATH_TEXT, FS_FD_MEMBERS.has(bi.member) ? "fd" : true);
      return { kind: "libCall", fn: "fs.readFileSyncBytes", args: [path], type: BYTES_U8, loc };
    }
    if (bi.module === "fs/promises" && bi.member === "readFile" && expr.arguments.length === 1) {
      const path = L.lowerExprExpecting(expr.arguments[0]!, STRING);
      return {
        kind: "libCall",
        fn: "fsp.readFileBytes",
        args: [path],
        type: { kind: "promise", inner: BYTES_U8 },
        loc,
      };
    }
    // The readFileSync(fd[, "utf8"]) forms — Node accepts a file
    // descriptor where it accepts a path (the stdin pattern:
    // readFileSync(0, "utf8")). Routed by the ARGUMENT's static type,
    // like fileURLToPath; the encoding keeps the utf8-literal fence.
    if (
      bi.module === "fs" &&
      bi.member === "readFileSync" &&
      expr.arguments.length >= 1 &&
      L.mapTypeOf(L.typeOf(expr.arguments[0]!))?.kind === "f64"
    ) {
      const fd = L.lowerExprExpecting(expr.arguments[0]!, F64);
      if (expr.arguments.length === 1) {
        return { kind: "libCall", fn: "fs.readFdSyncBytes", args: [fd], type: BYTES_U8, loc };
      }
      const encT = L.typeOf(expr.arguments[1]!);
      if (
        expr.arguments.length !== 2 ||
        !(encT.isStringLiteralType() && (encT.value === "utf8" || encT.value === "utf-8"))
      ) {
        L.noLowering(
          `readFileSync(fd) with a non-"utf8" encoding`,
          expr.arguments[1] ?? expr,
          'only utf8 reads are supported: readFileSync(fd, "utf8")',
        );
      }
      const enc = L.lowerExprExpecting(expr.arguments[1]!, STRING);
      return { kind: "libCall", fn: "fs.readFdSync", args: [fd, enc], type: STRING, loc };
    }
    // mkdirSync(p, options): the lowered options form is a literal
    // `{ recursive?: <boolean literal>, mode?: <number> }` — recursive:
    // true routes to Node's recursive algorithm (the mode, when present,
    // applies to every directory the walk creates, like Node's), false/
    // absent is the plain mkdir. The recursive form's return value (the
    // first created directory, `string | undefined` under @types/node)
    // has no lowering — statement position only.
    if (bi.module === "fs" && bi.member === "mkdirSync" && expr.arguments.length === 2) {
      const optsNode = expr.arguments[1]!;
      let recursive = false;
      let modeNode: ts.Expression | null = null;
      let ok = ts.isObjectLiteralExpression(optsNode);
      if (ok) {
        for (const p of (optsNode as ts.ObjectLiteralExpression).properties) {
          const m = optionMember(p);
          if (!m) { ok = false; break; }
          if (m.name === "recursive") {
            if (m.value.kind === ts.SyntaxKind.TrueKeyword) recursive = true;
            else if (m.value.kind === ts.SyntaxKind.FalseKeyword) recursive = false;
            else { ok = false; break; }
          } else if (m.name === "mode") {
            modeNode = m.value;
          } else { ok = false; break; }
        }
      }
      if (!ok) {
        L.noLowering(
          "mkdirSync with an options argument beyond { recursive, mode }",
          optsNode,
          "the recursive flag must be a boolean literal and mode a number; other options have no lowering",
        );
      }
      const path = checkedStrParam(L, expr.arguments[0]!, "path", FS_PATH_TEXT, FS_FD_MEMBERS.has(bi.member) ? "fd" : true);
      const mode: IrExpr | null = modeNode ? checkedFileMode(L, L.lowerExprExpecting(modeNode, F64), loc, "options.mode") : null;
      if (!recursive) {
        return mode
          ? deferArgChecks(L, [path, mode], loc, (args) => ({ kind: "libCall", fn: "fs.mkdirModeSync", args, type: VOID, loc }))
          : { kind: "libCall", fn: "fs.mkdirSync", args: [path], type: VOID, loc };
      }
      if (!ts.isExpressionStatement(expr.parent)) {
        L.noLowering(
          "mkdirSync's return value in the recursive form",
          expr,
          "the first-created-directory result has no lowering — call it as a statement",
        );
      }
      return mode
        ? deferArgChecks(L, [path, mode], loc, (args) => ({ kind: "libCall", fn: "fs.mkdirRecursiveModeSync", args, type: VOID, loc }))
        : { kind: "libCall", fn: "fs.mkdirRecursiveSync", args: [path], type: VOID, loc };
    }
    // fs.promises.writeFile(p, data, options): writeFileSync's options
    // matrix behind a settled promise — a literal { mode?: <number>,
    // flag?: "w" | "wx", encoding?: "utf8" } over string data (deepseek's
    // startup report: { flag: 'wx', mode: 0o600 }). "wx" is the exclusive
    // create (EEXIST rejects).
    if (bi.module === "fs/promises" && bi.member === "writeFile" && expr.arguments.length === 3) {
      const optsNode = expr.arguments[2]!;
      // The bare-encoding spelling — writeFile(p, s, "utf8") — is the
      // options record's encoding alone (writeFileSync's own rule).
      {
        const t = L.typeOf(optsNode);
        if (t.isStringLiteralType() && (t.value === "utf8" || t.value === "utf-8") &&
            L.mapTypeOf(L.typeOf(expr.arguments[1]!))?.kind === "string") {
          const path = checkedStrParam(L, expr.arguments[0]!, "path", FS_PATH_TEXT, true);
          const data = checkedStrParam(L, expr.arguments[1]!, "data", FS_DATA_TEXT, true);
          const type: IrType = { kind: "promise", inner: VOID };
          return deferArgChecks(L, [path, data], loc, (args) => ({ kind: "libCall", fn: "fsp.writeFile", args, type, loc }));
        }
      }
      let modeNode: ts.Expression | null = null;
      let exclusive = false;
      let ok = ts.isObjectLiteralExpression(optsNode) && L.mapTypeOf(L.typeOf(expr.arguments[1]!))?.kind === "string";
      if (ok) {
        for (const p of (optsNode as ts.ObjectLiteralExpression).properties) {
          const m = optionMember(p);
          if (!m) { ok = false; break; }
          const t = L.typeOf(m.value);
          if (m.name === "mode") modeNode = m.value;
          else if (m.name === "encoding") {
            if (!t.isStringLiteralType() || (t.value !== "utf8" && t.value !== "utf-8")) { ok = false; break; }
          } else if (m.name === "flag") {
            if (!t.isStringLiteralType() || (t.value !== "w" && t.value !== "wx")) { ok = false; break; }
            exclusive = t.value === "wx";
          } else { ok = false; break; }
        }
      }
      if (!ok) {
        L.noLowering(
          "fs.promises.writeFile with 3 arguments",
          optsNode,
          'the supported options are a literal { mode: <number>, flag: "w" | "wx", encoding: "utf8" } over string data',
        );
      }
      const path = checkedStrParam(L, expr.arguments[0]!, "path", FS_PATH_TEXT, true);
      const data = checkedStrParam(L, expr.arguments[1]!, "data", FS_DATA_TEXT, true);
      const type: IrType = { kind: "promise", inner: VOID };
      if (!exclusive && modeNode === null) {
        return deferArgChecks(L, [path, data], loc, (args) => ({ kind: "libCall", fn: "fsp.writeFile", args, type, loc }));
      }
      const mode: IrExpr = modeNode === null ? { kind: "numLit", value: 0o666, type: F64, loc } : L.lowerExprExpecting(modeNode, F64);
      return deferArgChecks(L, [path, data, mode], loc, ([p, d, m]) => fspCheckedFileMode(L, m!, loc, "mode", (cm) => ({ kind: "libCall", fn: exclusive ? "fsp.writeFileExclMode" : "fsp.writeFileMode", args: [p!, d!, cm], type, loc })));
    }
    // fs.promises.mkdir(p, options): the mkdirSync matrix behind settled
    // promises — literal { recursive?: <boolean literal>, mode?: number }.
    // The recursive form's value (`string | undefined`) has no lowering;
    // `await` in statement position is the supported use.
    if (bi.module === "fs/promises" && bi.member === "mkdir" && expr.arguments.length === 2) {
      const optsNode = expr.arguments[1]!;
      let recursive = false;
      let modeNode: ts.Expression | null = null;
      let ok = ts.isObjectLiteralExpression(optsNode);
      if (ok) {
        for (const p of (optsNode as ts.ObjectLiteralExpression).properties) {
          const m = optionMember(p);
          if (!m) { ok = false; break; }
          if (m.name === "recursive") {
            if (m.value.kind === ts.SyntaxKind.TrueKeyword) recursive = true;
            else if (m.value.kind === ts.SyntaxKind.FalseKeyword) recursive = false;
            else { ok = false; break; }
          } else if (m.name === "mode") {
            modeNode = m.value;
          } else { ok = false; break; }
        }
      }
      if (!ok) {
        L.noLowering(
          "fs.promises.mkdir with an options argument beyond { recursive, mode }",
          optsNode,
          "the recursive flag must be a boolean literal and mode a number; other options have no lowering",
        );
      }
      const path = checkedStrParam(L, expr.arguments[0]!, "path", FS_PATH_TEXT, FS_FD_MEMBERS.has(bi.member) ? "fd" : true);
      const mode: IrExpr | null = modeNode ? L.lowerExprExpecting(modeNode, F64) : null;
      const type: IrType = { kind: "promise", inner: VOID };
      if (!recursive) {
        return mode
          ? deferArgChecks(L, [path, mode], loc, ([p, m]) => fspCheckedFileMode(L, m!, loc, "mode", (cm) => ({ kind: "libCall", fn: "fsp.mkdirMode", args: [p!, cm], type, loc })))
          : { kind: "libCall", fn: "fsp.mkdir", args: [path], type, loc };
      }
      return mode
        ? deferArgChecks(L, [path, mode], loc, ([p, m]) => fspCheckedFileMode(L, m!, loc, "mode", (cm) => ({ kind: "libCall", fn: "fsp.mkdirRecursiveMode", args: [p!, cm], type, loc })))
        : { kind: "libCall", fn: "fsp.mkdirRecursive", args: [path], type, loc };
    }
    // rmSync(p, options): literal { recursive?, force? } booleans — the
    // cleanup shape rmSync(dir, { recursive: true, force: true }) —
    // plus the maxRetries/retryDelay numbers (the tmpdir-harness shape
    // rmSync(p, { maxRetries: 3, recursive: true, force: true })): those
    // lower as ordinary number expressions into the retry libCall, whose
    // runtime implements Node's linear-backoff retry on
    // EBUSY/EMFILE/ENFILE/ENOTEMPTY/EPERM. The retry-free shape keeps the
    // historical rmOptsSync byte for byte.
    // fs/promises rm(path, { recursive, force }) (paperclip's cleanup
    // shape): the rmSync options over a settled promise.
    if (bi.module === "fs/promises" && bi.member === "rm" && expr.arguments.length === 2) {
      const opts = literalBoolOptions(L, expr.arguments[1]!, ["recursive", "force"], []);
      if (opts === null) {
        L.noLowering(
          "fs/promises rm with an options argument beyond { recursive, force }",
          expr.arguments[1]!,
          "the recursive/force flags must be boolean literals; other options have no lowering",
        );
      }
      const path = checkedStrParam(L, expr.arguments[0]!, "path", FS_PATH_TEXT, true);
      const flag = (v: boolean): IrExpr => ({ kind: "boolLit", value: v, type: BOOL, loc });
      return { kind: "libCall", fn: "fsp.rmOpts", args: [path, flag(opts.bools["recursive"] === true), flag(opts.bools["force"] === true)], type: { kind: "promise", inner: VOID }, loc };
    }
    if (bi.module === "fs" && bi.member === "rmSync" && expr.arguments.length === 2) {
      const opts = literalBoolOptions(L, expr.arguments[1]!, ["recursive", "force"], ["maxRetries", "retryDelay"]);
      if (opts === null) {
        L.noLowering(
          "rmSync with an options argument beyond { recursive, force, maxRetries, retryDelay }",
          expr.arguments[1]!,
          "the recursive/force flags must be boolean literals; maxRetries/retryDelay are numbers; other options have no lowering",
        );
      }
      const path = checkedStrParam(L, expr.arguments[0]!, "path", FS_PATH_TEXT, FS_FD_MEMBERS.has(bi.member) ? "fd" : true);
      const flag = (v: boolean): IrExpr => ({ kind: "boolLit", value: v, type: BOOL, loc });
      const recursive = flag(opts.bools["recursive"] === true);
      const force = flag(opts.bools["force"] === true);
      if (opts.exprs["maxRetries"] === undefined && opts.exprs["retryDelay"] === undefined) {
        return { kind: "libCall", fn: "fs.rmOptsSync", args: [path, recursive, force], type: VOID, loc };
      }
      // Node's defaults: maxRetries 0, retryDelay 100 (only reached when
      // at least one of the pair is spelled — the plain form above owns
      // the both-omitted case).
      const num = (node: ts.Expression | undefined, dflt: number): IrExpr =>
        node ? L.lowerExprExpecting(node, F64) : { kind: "numLit", value: dflt, type: F64, loc };
      return deferArgChecks(L, [path, recursive, force, num(opts.exprs["maxRetries"], 0), num(opts.exprs["retryDelay"], 100)], loc, (args) => ({
        kind: "libCall",
        fn: "fs.rmRetrySync",
        args,
        type: VOID,
        loc,
      }));
    }
    // statSync/lstatSync/fstatSync and fs/promises stat/lstat with an
    // options bag, plain fstatSync, fs/promises lstat (lower-bigint.ts).
    {
      const st = lowerStatCall(L, expr, bi.module, bi.member);
      if (st !== null) return st;
    }
    // fs/promises open -> FileHandle (lower-filehandle.ts).
    {
      const fh = lowerFspOpenCall(L, expr, bi.module, bi.member);
      if (fh !== null) return fh;
    }
    // symlinkSync(target, path, type): the type ("dir" | "file" |
    // "junction", a literal) matters on Windows only; Node validates it,
    // then ignores it here. Any other third argument refuses by name.
    if (bi.module === "fs" && bi.member === "symlinkSync" && expr.arguments.length === 3) {
      const t = expr.arguments[2]!;
      if (!ts.isStringLiteral(t) || !["dir", "file", "junction"].includes(t.text)) {
        L.noLowering("symlinkSync with a type other than a 'dir' | 'file' | 'junction' literal", t);
      }
      const target = checkedStrParam(L, expr.arguments[0]!, "target", FS_PATH_TEXT, true);
      const path = checkedStrParam(L, expr.arguments[1]!, "path", FS_PATH_TEXT, true);
      return deferArgChecks(L, [target, path], loc, (args) => ({ kind: "libCall", fn: "fs.symlinkSync", args, type: VOID, loc }));
    }
    // openSync(path, flags, mode) with a mode (paperclip's 0o600 temp
    // files), and copyFileSync(src, dest, mode) with a run-time mode
    // (paperclip's durableCopyFile(…, flags = 0) passing COPYFILE_EXCL):
    // WasmGC lanes. A mode Node would reject (not an integer, out of its
    // range) and COPYFILE_FICLONE_FORCE stop by name (lifted helpers:
    // statement bodies).
    if (L.sharedDynamic && bi.module === "fs" && (bi.member === "openSync" || bi.member === "copyFileSync") && expr.arguments.length === 3 &&
        !expr.arguments.some((a) => ts.isSpreadElement(a))) {
      const [a0, a1, a2] = expr.arguments as unknown as [ts.Expression, ts.Expression, ts.Expression];
      const open = bi.member === "openSync";
      if (open && !ts.isStringLiteral(a1)) L.noLowering("openSync with a flags argument other than a string literal", a1);
      const first = checkedStrParam(L, a0, open ? "path" : "src", FS_PATH_TEXT, true);
      const second: IrExpr = open ? { kind: "strLit", value: (a1 as ts.StringLiteral).text, type: STRING, loc } : checkedStrParam(L, a1, "dest", FS_PATH_TEXT, true);
      const mode = L.lowerExprExpecting(a2, F64);
      if (mode.type.kind !== "f64") L.noLowering(`${bi.member} with a '${L.fmt(mode.type)}' mode`, a2);
      const line = ts.getLineAndCharacterOfPosition(expr.getSourceFile(), expr.getStart()).line + 1;
      const flagsLit = open ? (a1 as ts.StringLiteral).text : "";
      const name = open ? `%fs.openSyncMode.${JSON.stringify(flagsLit)}` : "%fs.copyFileMode";
      if (!L.liftedFns.some((f) => f.name === name)) {
        const hl: SrcLoc = { file: "<builtin>", start: 0, end: 0 };
        const n = (v: number): IrExpr => ({ kind: "numLit", value: v, type: F64, loc: hl });
        const r = (id: string, t: IrType): IrExpr => ({ kind: "varRef", localId: id, type: t, loc: hl });
        const m = r("m.0", F64);
        const max = open ? 0o37777777777 : 7;
        const bad: IrExpr = {
          kind: "logical", op: "||",
          left: { kind: "unary", op: "!", operand: { kind: "bin", op: "===", left: m, right: { kind: "libCall", fn: "math.trunc", args: [m], type: F64, loc: hl }, type: BOOL, loc: hl }, type: BOOL, loc: hl },
          right: { kind: "logical", op: "||", left: { kind: "bin", op: "<", left: m, right: n(0), type: BOOL, loc: hl }, right: { kind: "bin", op: ">", left: m, right: n(max), type: BOOL, loc: hl }, type: BOOL, loc: hl },
          type: BOOL, loc: hl,
        };
        const fence = (what: string): IrStmt => ({ kind: "runtimeFence", code: "SC2020", message: `${what} is not supported yet (SEMANTICS.md S151) [SC2020 at fs.${bi.member}]`, loc: hl });
        const body: IrStmt[] = [{ kind: "if", cond: bad, then: [fence(`fs.${bi.member} with a mode Node rejects (its ERR_OUT_OF_RANGE / ERR_INVALID_ARG_TYPE)`)], else_: null, loc: hl }];
        if (open) {
          body.push({ kind: "return", value: { kind: "libCall", fn: "fs.openSyncMode", args: [r("a.0", STRING), { kind: "strLit", value: flagsLit, type: STRING, loc: hl }, m], type: F64, loc: hl }, loc: hl });
        } else {
          const bit = (b: number): IrExpr => ({ kind: "bin", op: "!==", left: { kind: "bin", op: "&", left: m, right: n(b), type: F64, loc: hl }, right: n(0), type: BOOL, loc: hl });
          body.push({ kind: "if", cond: bit(4), then: [fence("fs.copyFileSync with COPYFILE_FICLONE_FORCE (a copy-on-write clone, or a failure)")], else_: null, loc: hl });
          body.push({
            kind: "if",
            cond: bit(1),
            then: [{ kind: "exprStmt", expr: { kind: "libCall", fn: "fs.copyFileExclSync", args: [r("a.0", STRING), r("b.0", STRING)], type: VOID, loc: hl }, loc: hl }],
            else_: [{ kind: "exprStmt", expr: { kind: "libCall", fn: "fs.copyFileSync", args: [r("a.0", STRING), r("b.0", STRING)], type: VOID, loc: hl }, loc: hl }],
            loc: hl,
          });
        }
        const params = open
          ? [{ localId: "a.0", name: "a", type: STRING }, { localId: "m.0", name: "m", type: F64 }]
          : [{ localId: "a.0", name: "a", type: STRING }, { localId: "b.0", name: "b", type: STRING }, { localId: "m.0", name: "m", type: F64 }];
        L.liftedFns.push({
          name,
          params,
          returnType: open ? F64 : VOID,
          locals: params.map((p) => ({ id: p.localId, name: p.name, type: p.type, mutable: false })),
          body,
          loc: hl,
        });
      }
      void line;
      const callArgs = open ? [first, mode] : [first, second, mode];
      return deferArgChecks(L, callArgs, loc, (args) => ({ kind: "call", callee: name, args, type: open ? F64 : VOID, loc }));
    }
    // accessSync(p, mode?): an omitted mode is Node's F_OK (0). The mode
    // is an ordinary number — fs.constants.* reads bake to literals.
    if (bi.module === "fs" && bi.member === "accessSync") {
      if (expr.arguments.length < 1 || expr.arguments.length > 2) {
        L.noLowering(`accessSync with ${expr.arguments.length} arguments`, expr);
      }
      const path = checkedStrParam(L, expr.arguments[0]!, "path", FS_PATH_TEXT, FS_FD_MEMBERS.has(bi.member) ? "fd" : true);
      const mode: IrExpr = expr.arguments[1]
        ? L.lowerExprExpecting(expr.arguments[1], F64)
        : { kind: "numLit", value: 0, type: F64, loc };
      return deferArgChecks(L, [path, mode], loc, (args) => ({ kind: "libCall", fn: "fs.accessSync", args, type: VOID, loc }));
    }
    if (bi.module === "fs" && bi.member === "writeFileSync" && expr.arguments.length === 2) {
      const dataIr = L.mapTypeOf(L.typeOf(expr.arguments[1]!));
      if (dataIr?.kind === "bytes") {
        if (dataIr.elem !== "u8") {
          L.noLowering(
            `writeFileSync of '${L.fmt(dataIr)}' data`,
            expr.arguments[1]!,
            "byte writes take Uint8Array/Buffer data",
          );
        }
        const path = checkedStrParam(L, expr.arguments[0]!, "path", FS_PATH_TEXT, FS_FD_MEMBERS.has(bi.member) ? "fd" : true);
        const data = L.lowerExprExpecting(expr.arguments[1]!, BYTES_U8);
        return deferArgChecks(L, [path, data], loc, (args) => ({ kind: "libCall", fn: "fs.writeFileSyncBytes", args, type: VOID, loc }));
      }
    }
    // writeFileSync(p, data, options): the lowered options are a literal
    // `{ mode?: <number>, encoding?: "utf8" }` — the mode is open(2)'s
    // O_CREAT argument (creation only; an existing file keeps its
    // permissions, exactly Node), and the encoding may only spell the
    // utf8 the runtime writes anyway. String data only — the Buffer form
    // never carries options in the supported corpus.
    if (bi.module === "fs" && bi.member === "writeFileSync" && expr.arguments.length === 3) {
      const optsNode = expr.arguments[2]!;
      // The bare-encoding spelling — writeFileSync(p, data, "utf-8") — is
      // the options record's encoding key alone: utf8 is what the runtime
      // writes anyway, so string data takes the plain write. Any OTHER
      // encoding name changes bytes and keeps the fence below.
      {
        const t = L.typeOf(optsNode);
        if (
          t.isStringLiteralType() && (t.value === "utf8" || t.value === "utf-8") &&
          L.mapTypeOf(L.typeOf(expr.arguments[1]!))?.kind === "string"
        ) {
          const path = checkedStrParam(L, expr.arguments[0]!, "path", FS_PATH_TEXT, FS_FD_MEMBERS.has(bi.member) ? "fd" : true);
          const data = checkedStrParam(L, expr.arguments[1]!, "data", FS_DATA_TEXT, true);
          return deferArgChecks(L, [path, data], loc, (args) => ({ kind: "libCall", fn: "fs.writeFileSync", args, type: VOID, loc }));
        }
      }
      let modeNode: ts.Expression | null = null;
      // flag: "w" is the default disposition (truncate-or-create); "wx"
      // adds open(2)'s O_EXCL (EEXIST when the path exists, Node's own
      // error). Other flags keep the fence ('a' IS appendFileSync).
      let exclusive = false;
      let ok = ts.isObjectLiteralExpression(optsNode);
      if (ok) {
        for (const p of (optsNode as ts.ObjectLiteralExpression).properties) {
          const m = optionMember(p);
          if (!m) { ok = false; break; }
          if (m.name === "mode") {
            modeNode = m.value;
          } else if (m.name === "encoding") {
            const t = L.typeOf(m.value);
            if (!t.isStringLiteralType() || (t.value !== "utf8" && t.value !== "utf-8")) { ok = false; break; }
          } else if (m.name === "flag") {
            const t = L.typeOf(m.value);
            if (t.isStringLiteralType() && (t.value === "w" || t.value === "wx")) {
              exclusive = t.value === "wx";
              continue;
            }
            // Documented, behavior-changing (open(2)'s disposition — 'a'
            // IS appendFileSync), no lowering: fence by name.
            L.noLowering(
              "writeFileSync with the flag option",
              p,
              "flag 'w' (the default) and 'wx' (exclusive create) lower — appendFileSync is the lowered append; other flags have no lowering",
            );
          } else {
            // The options-record stance: documented keys with no lowering
            // fence by name; undocumented keys drop like Node.
            fenceOrDropOptionKey(
              L, p, m.name, "writeFileSync", FS_WRITE_FILE_DOCUMENTED_OPTIONS,
              'the supported options are { mode: <number>, encoding: "utf8" }',
            );
          }
        }
      }
      if (!ok || L.mapTypeOf(L.typeOf(expr.arguments[1]!))?.kind !== "string") {
        L.noLowering(
          "fs.writeFileSync with 3 arguments",
          optsNode,
          'the supported options are { mode: <number>, encoding: "utf8" } over string data',
        );
      }
      const path = checkedStrParam(L, expr.arguments[0]!, "path", FS_PATH_TEXT, FS_FD_MEMBERS.has(bi.member) ? "fd" : true);
      const data = checkedStrParam(L, expr.arguments[1]!, "data", FS_DATA_TEXT, true);
      if (exclusive) {
        const exclMode: IrExpr = modeNode === null ? { kind: "numLit", value: 0o666, type: F64, loc } : checkedFileMode(L, L.lowerExprExpecting(modeNode, F64), loc);
        return deferArgChecks(L, [path, data, exclMode], loc, (args) => ({ kind: "libCall", fn: "fs.writeFileExclModeSync", args, type: VOID, loc }));
      }
      if (modeNode === null) {
        // encoding-only options change nothing: the plain write.
        return deferArgChecks(L, [path, data], loc, (args) => ({ kind: "libCall", fn: "fs.writeFileSync", args, type: VOID, loc }));
      }
      const mode = checkedFileMode(L, L.lowerExprExpecting(modeNode, F64), loc);
      return deferArgChecks(L, [path, data, mode], loc, (args) => ({ kind: "libCall", fn: "fs.writeFileModeSync", args, type: VOID, loc }));
    }
    // zlib takes Buffers; a string argument (the lib admits it) gets the
    // wrap-it-first hint instead of a generic type mismatch.
    if (bi.module === "zlib" && expr.arguments.length >= 1) {
      const dataIr = L.mapTypeOf(L.typeOf(expr.arguments[0]!));
      if (!(dataIr?.kind === "bytes" && dataIr.elem === "u8")) {
        L.noLowering(
          `${bi.member} of '${dataIr ? L.fmt(dataIr) : L.checker.typeToString(L.typeOf(expr.arguments[0]!))}' data`,
          expr.arguments[0]!,
          `zlib works on Buffers: ${bi.member}(Buffer.from(s, "utf8"))`,
        );
      }
    }
    if (fn.variadicPack) {
      // join(...parts) forwards the array itself; mixing spread and plain
      // arguments (or spreading anything but a string[]) stays out.
      const spread = expr.arguments.find(ts.isSpreadElement);
      if (spread) {
        if (expr.arguments.length === 1) {
          // The whole-array form forwards the operand directly (no copy).
          const packed = L.lowerExprExpecting(spread.expression, arrayOf(STRING));
          return { kind: "libCall", fn: fn.fn, args: [packed], type: fn.result, loc };
        }
        // The MIXED form — resolve(tmpPath, ...paths), test/common's
        // tmpdir.resolve: plain arguments and spread arrays pack into one
        // fresh string[] (arrayLit's spread positions copy element-wise,
        // JS-exact; a dyn spread source rides the validated extraction).
        const elems = expr.arguments.map((a) =>
          ts.isSpreadElement(a)
            ? L.lowerExprExpecting(a.expression, arrayOf(STRING))
            : L.lowerExprExpecting(a, STRING));
        const spreads = expr.arguments.flatMap((a, i) => (ts.isSpreadElement(a) ? [i] : []));
        const packed: IrExpr = { kind: "arrayLit", elems, spreads, type: arrayOf(STRING), loc };
        return { kind: "libCall", fn: fn.fn, args: [packed], type: fn.result, loc };
      }
      // A string-typed argument holding undefined meets the runtime's own
      // check of the packed array, which walks it as Node's join and
      // resolve do (resolve stops at an absolute path).
      const elems = expr.arguments.map((a, i) =>
        isPathModule(bi.module) && L.mapTypeOf(L.typeOf(a))?.kind !== "string"
          ? checkedStrParam(L, a, bi.member === "resolve" ? `paths[${i}]` : "path", "of type string", false)
          : L.lowerExprExpecting(a, STRING));
      return deferArgChecks(L, elems, loc, (elems) => ({ kind: "libCall", fn: fn.fn, args: [{ kind: "arrayLit", elems, type: arrayOf(STRING), loc }], type: fn.result, loc }));
    }
    if (bi.module === "fs" && bi.member === "readFileSync" &&
        expr.arguments.length >= 1 && expr.arguments.length <= 2 &&
        !expr.arguments.some(ts.isSpreadElement)) {
      // The path-form Buffer read and the runtime-encoding dispatch
      // (test/common fixtures.js's readFixtureKey(name, enc) — BOTH the
      // path and the encoding are untyped JS values there: the path is
      // fixturesPath(...)'s checker-any, so the LOWERED kind decides and
      // a dyn path rides a validated string extraction — Node's
      // non-string paths throw ERR_INVALID_ARG_TYPE where the dynCheck
      // throws its path-annotated TypeError. The fd forms (a number
      // argument) and literal-utf8 reads keep their existing lowerings.
      const pathV = lowerArgLoose(L, expr.arguments[0]!);
      if (pathV.type.kind === "string" || pathV.type.kind === "dyn") {
        const pathArg: IrExpr = pathV.type.kind === "dyn"
          ? (L.undefSlots ? checkedStrParam(L, expr.arguments[0]!, "path", FS_PATH_TEXT, FS_FD_MEMBERS.has(bi.member) ? "fd" : true) : { kind: "dynCheck", value: pathV, type: STRING, loc })
          : pathV;
        if (expr.arguments.length === 1) {
          return { kind: "libCall", fn: "fs.readFileSyncBuf", args: [pathArg], type: BYTES_U8, loc };
        }
        // A runtime encoding value: undefined/null read Buffers, utf8
        // reads a string, real-but-unsupported encodings fence loudly,
        // unknown names throw ERR_UNKNOWN_ENCODING — all at runtime. A
        // non-dyn encoding falls through to the literal-utf8 lowering
        // below (the discarded probe IR never emits).
        const encT = L.typeOf(expr.arguments[1]!);
        if (!(encT.isStringLiteralType() && (encT.value === "utf8" || encT.value === "utf-8"))) {
          const enc = L.lowerExpr(expr.arguments[1]!);
          if (enc.type.kind === "dyn") {
            return { kind: "libCall", fn: "fs.readFileSyncDyn", args: [pathArg, enc], type: DYN, loc };
          }
        }
      }
    }
    const required = fn.params.length - (fn.defaults?.length ?? 0);
    if (expr.arguments.length < required || expr.arguments.length > fn.params.length) {
      L.noLowering(
        `${name} with ${expr.arguments.length} argument${expr.arguments.length === 1 ? "" : "s"}`,
        expr,
        bi.member === "readFileSync" || bi.member === "readFile"
          ? `pass the encoding: ${bi.member}(path, "utf8") — Buffer reads and options objects have no lowering`
          : `the supported form takes ${fn.params.length} argument${fn.params.length === 1 ? "" : "s"} (no options objects)`,
      );
    }
    if (bi.module === "url" && bi.member === "fileURLToPath") {
      // Node accepts a URL value or a URL string — one libFn per receiver
      // form, picked by the argument's static type. Unions (URL |
      // undefined, ...) must narrow first, like everywhere else.
      const argNode = expr.arguments[0]!;
      const arg = L.lowerExpr(argNode);
      if (arg.type.kind === "url") {
        return { kind: "libCall", fn: "url.fileURLToPathUrl", args: [arg], type: STRING, loc };
      }
      if (arg.type.kind === "string") {
        return { kind: "libCall", fn: "url.fileURLToPathStr", args: [arg], type: STRING, loc };
      }
      L.noLowering(
        `fileURLToPath of '${L.fmt(arg.type)}' values`,
        argNode,
        "pass a URL value or a URL string (narrow unions first)",
      );
    }
    if ((bi.module === "fs" && bi.member === "readFileSync") ||
        (bi.module === "fs/promises" && bi.member === "readFile")) {
      // The runtime reads utf8 unconditionally; any other encoding would
      // silently decode wrong, so the ARGUMENT'S TYPE must be the literal
      // "utf8" — or Node's "utf-8" alias, the same decoder (the fallback
      // declaration enforces the pair at typecheck; @types/node accepts
      // every BufferEncoding).
      const enc = L.typeOf(expr.arguments[1]!);
      if (!(enc.isStringLiteralType() && (enc.value === "utf8" || enc.value === "utf-8"))) {
        L.noLowering(
          `${bi.member} with a non-"utf8" encoding`,
          expr.arguments[1]!,
          `only utf8 reads are supported: ${bi.member}(path, "utf8")`,
        );
      }
    }
    const paramNames = isPathModule(bi.module) ? PATH_PARAMS[bi.member] : bi.module === "fs" ? FS_PARAMS[bi.member] : undefined;
    const args = expr.arguments.map((a, i) => {
      if (bi.module === "fs" && i === 1 && (bi.member === "writeFileSync" || bi.member === "appendFileSync")) {
        return checkedStrParam(L, a, "data", FS_DATA_TEXT, true);
      }
      const pn = paramNames?.[i];
      if (pn === undefined) return L.lowerExprExpecting(a, fn.params[i]);
      return bi.module === "fs" ? checkedStrParam(L, a, pn, FS_PATH_TEXT, FS_FD_MEMBERS.has(bi.member) ? "fd" : true) : checkedStrParam(L, a, pn, "of type string", false);
    });
    for (let i = args.length; i < fn.params.length; i++) {
      const dflt = fn.defaults![i - required]!;
      args.push({ kind: "strLit", value: dflt, type: STRING, loc });
    }
    return deferArgChecks(L, args, loc, (args) => ({ kind: "libCall", fn: fn.fn, args, type: fn.result, loc }));
  }
