/* `process` property reads (its stdio streams, ids, versions), `exitCode`
 * writes, `process.getuid?.()`, and the write callbacks of the stdio
 * streams. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { exitCodeMessage } from "../containers/node-validators.js";
import { unitEffects } from "../unit-values.js";
import {
  BOOL,
  F64,
  PROCSTREAM_T,
  IrExpr,
  IrStmt,
  IrType,
  NULL_T,
  STRING,
  SrcLoc,
  UNDEFINED_T,
  VOID,
  arrayOf,
  isUnitType,
  typeEquals,
  typeKey,
} from "../../../ir/nodes.js";

/** `process.stdin/stdout/stderr.isTTY` → isatty(3) on the stream's fd
   * (Node's non-TTY streams have no isTTY property — `undefined`: the
   * WasmGC lanes answer the bool slot's undefined there (Unit U, GH #88);
   * the c and llvm lanes answer `false` — SEMANTICS.md S121), and
   * `process.stdout/stderr.columns` → ioctl(TIOCGWINSZ) on the fd, with
   * Node's non-TTY answer intact: the read is `number | undefined` and a
   * non-TTY (or ioctl-refusing) stream yields the undefined arm. The
   * receiver match sees through parens and as-casts to the SYMBOL —
   * `(process.stderr as typeof process.stderr & { columns?: number })
   * .columns` is the wild widening pattern (@types/node declares a plain
   * `number`, so honest code casts the undefined possibility back in), and
   * the cast changes the expression's TYPE, never the value. columns sites
   * whose checker type does NOT admit undefined are fenced with that exact
   * fix instead of lowering to a lie. Null for anything else, so the
   * property chain keeps trying. */
  export function lowerProcessStreamProperty(L: Lowerer, expr: ts.PropertyAccessExpression): IrExpr | null {
    if (expr.questionDotToken) return null;
    const member = expr.name.text;
    if (member !== "isTTY" && member !== "columns") return null;
    let recv: ts.Expression = expr.expression;
    // `(process.stdout || {}).isTTY` (picocolors' probe) is the stream
    // too: the stream is an object, always truthy, so the default never
    // evaluates and the read is the stream's own.
    for (;;) {
      if (ts.isParenthesizedExpression(recv) || ts.isAsExpression(recv) || ts.isTypeAssertion(recv)) recv = recv.expression;
      else if (
        ts.isBinaryExpression(recv) &&
        (recv.operatorToken.kind === ts.SyntaxKind.BarBarToken || recv.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) &&
        ts.isObjectLiteralExpression(recv.right) &&
        recv.right.properties.length === 0
      ) recv = recv.left;
      else break;
    }
    if (!ts.isPropertyAccessExpression(recv)) return null;
    const stream = L.stdlibGlobalMember(recv, "process");
    if (stream !== "stdin" && stream !== "stdout" && stream !== "stderr") return null;
    const loc = locOf(expr);
    const fd: IrExpr = {
      kind: "numLit",
      value: stream === "stdin" ? 0 : stream === "stdout" ? 1 : 2,
      type: F64,
      loc,
    };
    if (member === "isTTY") {
      return { kind: "libCall", fn: "process.isTTY", args: [fd], type: BOOL, loc };
    }
    if (stream === "stdin") return null; // no columns on a ReadStream — generic fences apply
    const declared = L.mapTypeOf(L.typeOf(expr));
    const want = L.withUndefinedArm(F64);
    // JS files skip the annotation fence: there is no annotation to fix —
    // the read IS Node's `number | undefined` and lowers to exactly that
    // (commander's `isTTY ? columns : undefined` help-width probes).
    // `process.stdout.columns ?? 100` (and `|| 100`): the default covers
    // the undefined Node answers off a TTY, so the read is exactly Node's
    // `number | undefined` whatever the annotation says (paperclip's
    // terminal-width probe).
    let up: ts.Node = expr;
    while (ts.isParenthesizedExpression(up.parent)) up = up.parent;
    const defaulted = ts.isBinaryExpression(up.parent) && up.parent.left === up &&
      (up.parent.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || up.parent.operatorToken.kind === ts.SyntaxKind.BarBarToken);
    if ((!declared || typeKey(declared) !== typeKey(want)) && !isJsSourceFile(expr.getSourceFile()) && !defaulted) {
      L.noLowering(
        `process.${stream}.columns as a plain number`,
        expr,
        "on a non-TTY stream Node's .columns is undefined — type the read to admit it: " +
          `(process.${stream} as typeof process.${stream} & { columns?: number }).columns`,
      );
    }
    return { kind: "libCall", fn: "process.columns", args: [fd], type: want, loc };
  }

/** `process.argv` / `process.platform` / `process.pid` property READS
   * lower to zero-arg libCalls (argv returns +1 on one interned array —
   * identity and mutation semantics match Node's stable process.argv).
   * `process.env` as a WHOLE value lowers to a fresh SNAPSHOT record —
   * `{ [k: string]: string | undefined }` built over environ by the
   * interned %env.snapshot helper: `{ ...process.env }`, Object.keys, and
   * spawn-env flows all snapshot at the read, exactly what Node's own
   * spread does (and nothing in a compiled program mutates environ between
   * a snapshot and its use except process.env writes, which precede the
   * read in source order). Method members referenced without a call are
   * rejected specifically. Null for non-process receivers (the chain keeps
   * trying other property lowerings). */
  /** The interned `%process.<getuid|getgid>` function: () => number, its
   * body the member's libCall. */
  function processIdFn(L: Lowerer, member: "getuid" | "getgid", loc: SrcLoc): string {
    const key = `process.${member}.fn`;
    const existing = L.widthHelpers.get(key);
    if (existing) return existing;
    const name = `%process.${member}.${L.widthHelpers.size}`;
    L.widthHelpers.set(key, name);
    L.liftedFns.push({
      name,
      params: [],
      returnType: F64,
      locals: [],
      body: [{ kind: "return", value: { kind: "libCall", fn: member === "getuid" ? "process.getuid" : "process.getgid", args: [], type: F64, loc }, loc }],
      loc,
    });
    return name;
  }

  /** `process.versions.<runtime>` for a runtime a compiled binary is not
   * (sqlite, bun, deno, electron): undefined, Node's own answer. Claimed
   * ahead of the optional-chain gate too (`process.versions?.electron`). */
  export function lowerProcessVersionsProbe(L: Lowerer, expr: ts.PropertyAccessExpression): IrExpr | null {
    if (
      ts.isPropertyAccessExpression(expr.expression) &&
      ["sqlite", "bun", "deno", "electron"].includes(expr.name.text) &&
      L.stdlibGlobalMember(expr.expression, "process") === "versions"
    ) {
      return { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc: locOf(expr) };
    }
    return null;
  }

  export function lowerProcessProperty(L: Lowerer, expr: ts.PropertyAccessExpression): IrExpr | null {
    // process.versions.node — the ONE lowered member of process.versions:
    // there is no Node under the binary, so the honest answer is the
    // runtime's own Node compatibility target (the version whose semantics
    // SEMANTICS.md verifies against — S072, the execPath stance).
    // Other versions members (v8, openssl, ...) name components that do
    // not exist here and fall through to the member fence.
    if (
      (expr.name.text === "node" || expr.name.text === "openssl") &&
      !expr.questionDotToken &&
      ts.isPropertyAccessExpression(expr.expression) &&
      L.stdlibGlobalMember(expr.expression, "process") === "versions"
    ) {
      // versions.openssl answers the compat target's string for the same
      // reason versions.node does: Boolean(versions.openssl) is Node's own
      // "is crypto available" probe, and the crypto module exists here
      // (unsupported members fence per site). SEMANTICS.md documents that
      // the string names the compat target, not a linked library.
      const fn = expr.name.text === "node" ? "process.versionsNode" : "process.versionsOpenssl";
      return { kind: "libCall", fn, args: [], type: STRING, loc: locOf(expr) };
    }
    // process.version: Node's "v" + process.versions.node — the same
    // compat target (paperclip's supported-Node message).
    if (expr.name.text === "version" && !expr.questionDotToken && L.stdlibGlobalMember(expr, "process") === "version") {
      const loc = locOf(expr);
      return {
        kind: "strConcat",
        left: { kind: "strLit", value: "v", type: STRING, loc },
        right: { kind: "libCall", fn: "process.versionsNode", args: [], type: STRING, loc },
        type: STRING,
        loc,
      };
    }
    // The capability-probe members that honestly DON'T EXIST in a
    // compiled binary — each reads undefined (their declared types carry
    // the undefined arm), so feature probes take their documented
    // fallbacks: no OpenSSL/SQLite components (process.versions.openssl/
    // .sqlite), no gyp build config (process.config.variables.* — no ICU,
    // no QUIC — and process.config.target_defaults), no feature flags
    // (process.features.* — no inspector, not a debug build).
    // versions.bun / versions.deno / versions.electron are the
    // OTHER-runtime probes (a formatter's config loader picks its
    // package.json reader by them; commander's parse() reads
    // `process.versions?.electron` to pick its argv convention): a compiled
    // binary is none of them, so each reads undefined — exactly Node's own
    // answer. (`versions` is never nullish, so `?.` reads the same.)
    {
      const probe = lowerProcessVersionsProbe(L, expr);
      if (probe) return probe;
    }
    if (!expr.questionDotToken && ts.isPropertyAccessExpression(expr.expression)) {
      const container = L.stdlibGlobalMember(expr.expression, "process");
      if (container === "features") {
        return { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc: locOf(expr) };
      }
      if (container === "config" && (expr.name.text === "variables" || expr.name.text === "target_defaults")) {
        // `target_defaults` reads undefined directly. `variables` only
        // appears as the receiver of a member read — that OUTER access is
        // the undefined answer (below); a bare `variables` value fences.
        if (expr.name.text === "target_defaults") {
          return { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc: locOf(expr) };
        }
      }
      // process.config.variables.<name> — the full chain.
      if (
        ts.isPropertyAccessExpression(expr.expression.expression) &&
        expr.expression.name.text === "variables" &&
        L.stdlibGlobalMember(expr.expression.expression, "process") === "config"
      ) {
        return { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc: locOf(expr) };
      }
    }
    const member = L.stdlibGlobalMember(expr, "process");
    if (member === null) return null;
    const loc = locOf(expr);
    if (member === "argv") {
      return { kind: "libCall", fn: "process.argv", args: [], type: arrayOf(STRING), loc };
    }
    // process.execArgv: the extra CLI arguments Node itself consumed — a
    // compiled binary consumed none, so the honest answer is a fresh [].
    if (member === "execArgv") {
      return { kind: "arrayLit", elems: [], type: arrayOf(STRING), loc };
    }
    // process._exiting — the runtime's exit-sequence flag (true while
    // 'exit' listeners run), Node's own undocumented member.
    if (member === "_exiting") {
      return { kind: "libCall", fn: "process.exiting", args: [], type: BOOL, loc };
    }
    if (member === "platform") {
      return { kind: "libCall", fn: "process.platform", args: [], type: STRING, loc };
    }
    // process.arch: the compiled binary's OWN architecture ("arm64",
    // "x64") — the same answer Node gives for its own build on the same
    // machine.
    if (member === "arch") {
      return { kind: "libCall", fn: "process.arch", args: [], type: STRING, loc };
    }
    if (member === "pid") {
      return { kind: "libCall", fn: "process.pid", args: [], type: F64, loc };
    }
    // process.execPath: the compiled binary's own resolved absolute path —
    // the honest answer where Node's is the node executable's (SEMANTICS.md
    // S071, the argv[0]/argv[1] precedent).
    if (member === "execPath") {
      return { kind: "libCall", fn: "process.execPath", args: [], type: STRING, loc };
    }
    if (member === "env") {
      const mapped = L.mapTypeOf(L.typeOf(expr));
      if (mapped?.kind === "record") {
        const helper = L.envSnapshotHelper(mapped.shapeId, loc);
        if (helper !== null) {
          return { kind: "call", callee: helper, args: [], type: mapped, loc };
        }
      }
      L.unsupported(
        "SC1090",
        expr,
        "process.env as a value of this type (read one variable: process.env.NAME or process.env[name])",
      );
    }
    // process.getuid / process.getgid as VALUES (`const getuid =
    // process.getuid; if (typeof getuid === "function") getuid()` — the
    // optional-method probe @types/node's `getuid?: () => number` invites):
    // one interned zero-argument function per member, referenced as a
    // zero-capture closure, so every read is the same function (Node's
    // own identity) and calling it is the libCall. The methods take no
    // `this`, so the detached call is Node's own answer.
    if (member === "getuid" || member === "getgid") {
      const fnT: IrType = { kind: "func", params: [], ret: F64 };
      const closure: IrExpr = { kind: "closure", fnName: processIdFn(L, member, loc), captures: [], type: fnT, loc };
      const mapped = L.mapTypeOf(L.typeOf(expr));
      return mapped === null || typeEquals(mapped, fnT) ? closure : L.coerceToExpected(closure, mapped);
    }
    if (member === "exit" || member === "cwd" || member === "kill") {
      L.unsupported("SC1090", expr, `process methods as values (call '${member}' directly)`);
    }
    // process.stdout / process.stderr as first-class VALUES (flowing into
    // a `NodeJS.WritableStream` slot — the prefixStream idiom): the
    // procStream scalar, minted as the stream's fd. Member reads
    // (`process.stdout.isTTY`, `.write(...)`) never reach here — their
    // OUTER expressions dispatch first.
    if (member === "stdout" || member === "stderr") {
      return { kind: "numLit", value: member === "stdout" ? 1 : 2, type: PROCSTREAM_T, loc };
    }
    // Other members: type errors under the fallback declarations; with
    // @types/node they typecheck and fall through to stdlibMemberFence
    // (SC2020 naming process.<member>, with the console.log hint for
    // stdout/stderr).
    return null;
  }

/** `process.exitCode = v` in statement position (the WasmGC lanes):
 * Node's setter -- undefined/null clears the code; a number must pass
 * validateInteger(v, "code") (ERR_OUT_OF_RANGE otherwise, the code left as
 * it was); a valid code is what a natural exit, a bare process.exit() and
 * the 'exit' listeners' code argument then use. A string code (Node takes
 * an integer string) and other value kinds stop by name. Null when the
 * target is not process.exitCode. */
export function lowerProcessExitCodeWrite(L: Lowerer, left: ts.PropertyAccessExpression, right: ts.Expression, loc: SrcLoc): IrStmt | null {
  if (left.questionDotToken || L.stdlibGlobalMember(left, "process") !== "exitCode") return null;
  const v = L.lowerExpr(right);
  if (isUnitType(v.type)) {
    // (After the value's effects: `process.exitCode = (f(), undefined)`, GH #797.)
    const clear: IrStmt = { kind: "exprStmt", expr: { kind: "libCall", fn: "process.clearExitCode", args: [], type: VOID, loc }, loc };
    const effects = unitEffects(v, loc);
    return effects.length === 0 ? clear : { kind: "block", body: [...effects, clear], loc };
  }
  if (v.type.kind !== "f64") {
    L.unsupported("SC1090", right, `process.exitCode = <a '${L.fmt(v.type)}' value> (number codes, undefined and null are supported)`);
  }
  const t = L.declareHiddenLocal("%exitCode", F64);
  const m = L.declareHiddenLocal("%exitCodeMsg", STRING);
  const tRef: IrExpr = { kind: "varRef", localId: t.id, type: F64, loc };
  const mRef: IrExpr = { kind: "varRef", localId: m.id, type: STRING, loc };
  return {
    kind: "block",
    body: [
      { kind: "varDecl", localId: t.id, init: v, loc },
      { kind: "varDecl", localId: m.id, init: { kind: "call", callee: exitCodeMessage(L, loc), args: [tRef], type: STRING, loc }, loc },
      {
        kind: "if",
        cond: { kind: "strEq", negated: true, left: mRef, right: { kind: "strLit", value: "", type: STRING, loc }, type: BOOL, loc },
        then: [{
          kind: "exprStmt",
          expr: { kind: "libCall", fn: "error.nodeThrow", args: [{ kind: "numLit", value: 2, type: F64, loc }, { kind: "strLit", value: "ERR_OUT_OF_RANGE", type: STRING, loc }, mRef], type: VOID, loc },
          loc,
        }],
        else_: null,
        loc,
      },
      { kind: "exprStmt", expr: { kind: "libCall", fn: "process.setExitCode", args: [tRef], type: VOID, loc }, loc },
    ],
    loc,
  };
}

/** A write callback, called with null: `() => cb(null)` as a closure over
   * the typed callback (its error parameter takes the null arm). Interned
   * per callback type. */
  export function writeCallbackThunk(L: Lowerer, cbNode: ts.Expression, what: string, loc: SrcLoc): IrExpr {
    const cb = L.lowerExpr(cbNode);
    const cbT = cb.type;
    if (cbT.kind !== "func" || cbT.params.length > 1) {
      L.noLowering(`${what} with a '${L.fmt(cbT)}' callback`, cbNode, "the callback takes at most the error parameter");
    }
    const fT = cbT as IrType & { kind: "func" };
    const paramT = fT.params[0];
    const nullLit: IrExpr = { kind: "unitLit", unit: "null", type: NULL_T, loc };
    const arg = paramT === undefined ? null : L.coerceToExpected(nullLit, paramT);
    if (arg !== null && !typeEquals(arg.type, paramT!)) {
      L.noLowering(`${what} with a '${L.fmt(cbT)}' callback`, cbNode, "the callback's error parameter must accept null");
    }
    const toT: IrType = { kind: "func", params: [], ret: VOID };
    const key = `write.cbthunk:${typeKey(fT)}`;
    const existing = L.arrHofHelpers.get(key);
    const name = existing ?? `%write.cbthunk.${L.arrHofHelpers.size}`;
    if (!existing) {
      L.arrHofHelpers.set(key, name);
      const impl = `${name}.impl`;
      const fRef: IrExpr = { kind: "varRef", localId: "f.0", type: fT, loc };
      L.liftedFns.push({
        name: impl,
        params: [],
        returnType: VOID,
        captures: [{ localId: "f.0", name: "f", type: fT }],
        locals: [{ id: "f.0", name: "f", type: fT, mutable: false, boxed: true }],
        body: [{ kind: "exprStmt", expr: { kind: "callValue", callee: fRef, args: arg === null ? [] : [arg], type: fT.ret, loc }, loc }],
        loc,
      });
      L.liftedFns.push({
        name,
        params: [{ localId: "f.0", name: "f", type: fT }],
        returnType: toT,
        locals: [{ id: "f.0", name: "f", type: fT, mutable: false, boxed: true }],
        body: [{ kind: "return", value: { kind: "closure", fnName: impl, captures: ["f.0"], type: toT, loc }, loc }],
        loc,
      });
    }
    return { kind: "call", callee: name, args: [cb], type: toT, loc };
  }

/** `process.getuid?.()` — the optional call of an optional process
   * method. On a POSIX target the member always exists, so the `?.` IS the
   * call (the checker's undefined arm covers Windows, which scriptc does
   * not target) and the honest result is the plain number. Intercepted
   * BEFORE the optional-chain machinery: `process.getuid` has no value
   * lowering for the chain to guard. Null when this isn't that shape. */
  export function lowerProcessOptionalMethodCall(L: Lowerer, expr: ts.CallExpression): IrExpr | null {
    if (!expr.questionDotToken) return null;
    if (!ts.isPropertyAccessExpression(expr.expression)) return null;
    const member = L.stdlibGlobalMember(expr.expression, "process");
    if (member !== "getuid" && member !== "getgid") return null;
    if (expr.arguments.length !== 0) {
      L.noLowering(`process.${member} with ${expr.arguments.length} arguments`, expr);
    }
    return { kind: "libCall", fn: member === "getuid" ? "process.getuid" : "process.getgid", args: [], type: F64, loc: locOf(expr) };
  }
