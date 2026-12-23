/* child_process `execSync`/`execFileSync`: their options, read at compile
 * time or at runtime, and the stdio modes. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { conditionalSpreadOf } from "../exprs/object-literal-members.js";
import { afterArgs, mayReachGetter, mayRunGetter, programSpellsGetter } from "../exprs/operands.js";
import { execSyncValueCall } from "../child-options/exec-sync.js";
import { lowerOptionsValue } from "../child-options/shared.js";
import { BOOL, F64, IrExpr, IrStmt, IrType, STRING, SrcLoc, UNDEFINED_T, arrayOf } from "../../../ir/nodes.js";
import { optionMember } from "./args.js";
import { envAtCall } from "./env-at-call.js";
import { execSyncOptionsAtRuntime } from "./exec-file.js";

/** `execFileSync(file, args?, options?)` / `execSync(command, options?)`
   * → the ONE cp.execSync libCall. execSync wraps the command in
   * `/bin/sh -c` (Node's shell semantics — a single command string, no
   * args array); execFileSync runs the file directly with its args. The
   * options object, when present, must be an object LITERAL whose members
   * are drawn from the honestly-implemented set — `encoding` (must be the
   * "utf8"/"utf-8" literal, like spawnSync — outputs are captured utf8),
   * `cwd`, `env`, `input`, `timeout`, `stdio` (the "pipe"/"ignore"
   * string form or a 3-tuple of those), `maxBuffer` (accepted, not
   * enforced — the capture grows), `killSignal` (accepted only as the
   * SIGTERM default), `windowsHide`/`shell:false` on execFileSync (Node
   * no-ops here). Every other member (a non-default killSignal, shell:true
   * on execFileSync, ...) fences by name. */
  /** Side-effect-free read shapes — identifiers and (optional) property
   * access chains over them (`options?.input`) — the shapes a lowering may
   * evaluate more than once (the readOpt re-read discipline). */
  function isPureReadShape(e: ts.Expression): boolean {
    if (ts.isIdentifier(e) || e.kind === ts.SyntaxKind.ThisKeyword) return true;
    if (ts.isPropertyAccessExpression(e)) return isPureReadShape(e.expression);
    if (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e)) return isPureReadShape(e.expression);
    return false;
  }

  export function lowerExecSyncCall(L: Lowerer, expr: ts.CallExpression, shell: boolean, loc: SrcLoc): IrExpr {
    if (expr.arguments.some(ts.isSpreadElement)) {
      L.noLowering(`${shell ? "execSync" : "execFileSync"} with a spread call`, expr);
    }
    const cmd = L.lowerExprExpecting(expr.arguments[0]!, STRING);
    // execSync: /bin/sh -c <command>; execFileSync: file + its args list.
    let argvExpr: IrExpr;
    let optsNode: ts.Expression | undefined;
    if (shell) {
      if (expr.arguments.length > 2) {
        L.noLowering("execSync with this argument shape", expr, "the supported form is execSync(command, options?)");
      }
      argvExpr = {
        kind: "arrayLit",
        elems: [
          { kind: "strLit", value: "-c", type: STRING, loc },
          cmd,
        ],
        type: arrayOf(STRING),
        loc,
      };
      optsNode = expr.arguments[1];
    } else {
      if (expr.arguments.length > 3) {
        L.noLowering("execFileSync with this argument shape", expr, "the supported form is execFileSync(file, args?, options?)");
      }
      argvExpr = L.lowerChildArgsArg(expr.arguments[1], loc);
      optsNode = expr.arguments[2];
    }
    // The shell command itself is /bin/sh; the "command" string rides as
    // the argv[1] the display formatter reads.
    let cmdArg: IrExpr = shell ? { kind: "strLit", value: "/bin/sh", type: STRING, loc } : cmd;

    const bool = (v: boolean): IrExpr => ({ kind: "boolLit", value: v, type: BOOL, loc });
    const num = (v: number): IrExpr => ({ kind: "numLit", value: v, type: F64, loc });
    const emptyStr: IrExpr = { kind: "strLit", value: "", type: STRING, loc };
    const emptyPairs: IrExpr = { kind: "arrayLit", elems: [], type: arrayOf(STRING), loc };
    // What runs before the call: each value `hold` evaluates into a local.
    const pre: IrStmt[] = [];
    const hold = (e: IrExpr): IrExpr => {
      if (e.kind === "strLit" || e.kind === "numLit" || e.kind === "boolLit") return e;
      const t = L.declareHiddenLocal("%execopt", e.type);
      pre.push({ kind: "varDecl", localId: t.id, init: e, loc });
      return { kind: "varRef", localId: t.id, type: e.type, loc };
    };

    // Defaults: no shell input, inherit cwd/env, no timeout, capture
    // stdout (mode 1), capture+echo stderr (mode 0 — Node's inheritStderr).
    // hasInput carries the input option's PRESENCE separately: undefined
    // means the option is absent (no stdin pipe), distinct from "" (pipe
    // empty stdin — immediate EOF), Node's exact reading of the member.
    let input: IrExpr = emptyStr;
    let hasInput: IrExpr = bool(false);
    let cwd: IrExpr = emptyStr;
    let hasEnv: IrExpr = bool(false);
    let envPairs: IrExpr = emptyPairs;
    let timeout: IrExpr = num(0);
    let stdoutMode = 1;
    let stderrMode = 0;
    let stdinInherit = false;
    // Whether the literal options carry an `encoding` member (the record
    // path's type requires one and returns before the check below).
    let hasEncoding = false;
    // A conditional env spread (`...(c ? { env: ... } : {})`): the call
    // itself splits into a ternary of the two env-nesses at the tail.
    let condEnvSpread: { cond: IrExpr; pairs: IrExpr; whenTrue: boolean; at: number } | null = null;
    // Where in `pre` the env member's object is evaluated (env-at-call.ts).
    let envAt: number | null = null;

    // The WasmGC lanes: an options VALUE other than the interned
    // exec-options record below (a typed ExecSyncOptions, a spread with
    // overrides) is read at run time (child-options/exec-sync.ts).
    if (optsNode && execSyncOptionsAtRuntime(L, optsNode)) {
      const opts = lowerOptionsValue(L, optsNode, shell ? "execSync" : "execFileSync");
      return execSyncValueCall(L, expr, cmdArg, argvExpr, shell, opts, optsNode, loc);
    }
    if (optsNode) {
      if (!ts.isObjectLiteralExpression(optsNode)) {
        // A TYPED options VALUE (the interned exec-options record —
        // ExecFileSyncOptionsWithStringEncoding consts and runner params,
        // the windows-ca idiom): members read at RUNTIME. cwd/input/
        // timeout default like the literal path when the field holds
        // undefined; stdio modes compute through an interned helper that
        // validates the runtime strings ("pipe"/"ignore", the same bounds
        // as the literal path — anything else throws a catchable
        // TypeError, as does a non-utf8 runtime encoding: outputs are
        // captured utf8, and silently mislabeling them would be worse).
        let options = L.lowerExpr(optsNode);
        if (mayRunGetter(options)) {
          // Its members are read one by one: the getter answers once.
          cmdArg = hold(cmdArg);
          argvExpr = hold(argvExpr);
          options = hold(options);
        }
        const runtime = lowerExecSyncRuntimeOptions(L, options, shell, optsNode, loc);
        if (runtime) {
          return afterArgs(pre, {
            kind: "libCall",
            fn: "cp.execSync",
            args: [cmdArg, argvExpr, bool(shell), runtime.input, runtime.hasInput, runtime.cwd, bool(false), emptyPairs, runtime.timeout, runtime.stdoutMode, runtime.stderrMode],
            type: STRING,
            loc,
          }, loc);
        }
        L.noLowering(
          `${shell ? "execSync" : "execFileSync"} with a non-literal options argument`,
          optsNode,
          "pass the options inline so each member can be checked",
        );
      }
      // stdio member: a single string ("pipe"/"ignore"/"inherit") sets all
      // three, a 3-tuple literal sets each fd. Parsed first so an explicit
      // stderr turns off the echo. "inherit" hands the child the parent's
      // fd (stdout mode 2 / stderr mode 3 / stdin as stdout's bit 4);
      // nothing captures on an inherited stream, so the call's RESULT is
      // "" where Node answers null (SEMANTICS.md — the mutate-the-terminal
      // spelling discards it).
      const applyStdio = (node: ts.Expression): void => {
        const modeOf = (v: string, fd: 0 | 1 | 2): void => {
          if (v === "pipe") {
            if (fd === 2) stderrMode = 1; // capture, no echo
            return;
          }
          if (v === "ignore") {
            if (fd === 1) stdoutMode = 0;
            if (fd === 2) stderrMode = 2;
            return;
          }
          if (v === "inherit") {
            if (fd === 0) stdinInherit = true;
            if (fd === 1) stdoutMode = 2;
            if (fd === 2) stderrMode = 3;
            return;
          }
          L.noLowering(
            `${shell ? "execSync" : "execFileSync"} with stdio "${v}"`,
            node,
            '"pipe", "ignore", and "inherit" are the supported stdio modes',
          );
        };
        const t = L.typeOf(node);
        if (t.isStringLiteralType()) {
          modeOf(t.value, 0);
          modeOf(t.value, 1);
          modeOf(t.value, 2);
          return;
        }
        if (ts.isArrayLiteralExpression(node) && node.elements.length === 3) {
          node.elements.forEach((el, i) => {
            const et = L.typeOf(el);
            if (!et.isStringLiteralType()) {
              L.noLowering(`${shell ? "execSync" : "execFileSync"} stdio tuple entries beyond string literals`, el);
            }
            modeOf(et.value, i as 0 | 1 | 2);
          });
          return;
        }
        L.noLowering(
          `${shell ? "execSync" : "execFileSync"} with this stdio option`,
          node,
          'stdio takes a "pipe"/"ignore" literal or a 3-tuple of those',
        );
      };

      // The call takes its arguments in its own order, and reads an optional
      // input twice. In a program with a getter each value is evaluated
      // here instead: once, in the order the source spells them.
      const inOrder = programSpellsGetter();
      const value = (e: IrExpr): IrExpr => (inOrder ? hold(e) : e);
      const unused = (e: IrExpr): void => {
        if (mayReachGetter(e)) pre.push({ kind: "exprStmt", expr: e, loc });
      };
      // A member its type decides: only a getter's read is left to run.
      const typed = (e: ts.Expression): void => {
        if (inOrder && (ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e))) unused(L.lowerExpr(e));
      };
      cmdArg = value(cmdArg);
      argvExpr = value(argvExpr);

      for (const p of optsNode.properties) {
        // The conditional-spread idiom carrying `env` — the openssl-runner
        // shape: `...(c ? { env: { ...process.env, ...extra } } : {})`
        // (either orientation). The condition evaluates ONCE and picks
        // between two copies of the exec call — one with the env pairs
        // (built lazily in that arm, where tsc's narrowing of the
        // condition holds), one inheriting — exactly the spread's
        // semantics (lowerExecSyncCall's tail builds the ternary).
        if (ts.isSpreadAssignment(p)) {
          const cs = conditionalSpreadOf(p.expression);
          if (cs !== null && cs !== "unsupported" && cs.props.length === 1 &&
              cs.props[0]!.name.text === "env" && ts.isPropertyAssignment(cs.props[0]!)) {
            condEnvSpread = {
              cond: value(L.lowerCondition(cs.cond)),
              pairs: L.recordToEnvPairs((cs.props[0] as ts.PropertyAssignment).initializer),
              whenTrue: cs.whenTrue,
              at: pre.length,
            };
            continue;
          }
          L.noLowering(
            `${shell ? "execSync" : "execFileSync"} with this options spread`,
            p,
            "the one supported spread is the conditional `...(c ? { env: ... } : {})` (either orientation) — write other members inline",
          );
        }
        const m = optionMember(p);
        if (!m) {
          L.noLowering(
            `${shell ? "execSync" : "execFileSync"} with this options shape`,
            p,
            "spreads and computed keys have no lowering — write each member inline",
          );
        }
        const member = m.name;
        switch (member) {
          case "encoding": {
            const t = L.typeOf(m.value);
            if (!t.isStringLiteralType() || (t.value !== "utf8" && t.value !== "utf-8")) {
              L.noLowering(
                `${shell ? "execSync" : "execFileSync"} with a non-utf8 encoding`,
                m.value,
                'outputs are captured as utf8 — pass { encoding: "utf8" }',
              );
            }
            typed(m.value);
            hasEncoding = true;
            break;
          }
          case "cwd":
            cwd = value(L.lowerExprExpecting(m.value, STRING));
            break;
          case "input": {
            // string | undefined, Node's exact member semantics: the
            // undefined arm means the option is ABSENT (no stdin pipe),
            // "" pipes EMPTY stdin (the child reads immediate EOF). A
            // union-typed value re-reads for the presence test (the
            // readOpt discipline), so only pure reads qualify — the
            // `options?.input` shape verbatim.
            if (L.typeOf(m.value).flags & ts.TypeFlags.Undefined) {
              // `input: undefined` — Node treats the member as absent.
              break;
            }
            const it = L.mapTypeOf(L.typeOf(m.value));
            const uTag = it?.kind === "union" ? L.armTag(it.unionId, UNDEFINED_T) : -1;
            const sTag = it?.kind === "union" ? L.armTag(it.unionId, STRING) : -1;
            if (it?.kind === "union" && uTag >= 0 && sTag >= 0) {
              if (!isPureReadShape(m.value)) {
                L.noLowering(
                  `${shell ? "execSync" : "execFileSync"} with a computed optional input`,
                  m.value,
                  "the undefined test re-reads the expression — bind the input to a const first",
                );
              }
              const read = value(L.lowerExpr(m.value));
              hasInput = { kind: "unionIsTag", unionId: it.unionId, tag: uTag, negated: true, value: read, type: BOOL, loc };
              input = {
                kind: "ternary",
                cond: { kind: "unionIsTag", unionId: it.unionId, tag: uTag, negated: false, value: read, type: BOOL, loc },
                then: emptyStr,
                else_: { kind: "unionNarrow", unionId: it.unionId, tag: sTag, value: read, type: STRING, loc },
                type: STRING,
                loc,
              };
              break;
            }
            input = value(L.lowerExprExpecting(m.value, STRING));
            hasInput = bool(true);
            break;
          }
          case "env": {
            // (a repeated member: the first is evaluated, then unused)
            if (envAt !== null && inOrder) pre.splice(envAt, 0, { kind: "exprStmt", expr: envPairs, loc });
            hasEnv = bool(true);
            envPairs = L.recordToEnvPairs(m.value);
            envAt = pre.length;
            // A later inline env member overrides an earlier conditional
            // spread (JS object-literal order); an earlier member stays
            // the spread's false-arm fallback.
            condEnvSpread = null;
            break;
          }
          case "timeout":
            timeout = value(L.lowerExprExpecting(m.value, F64));
            break;
          case "stdio":
            applyStdio(m.value);
            typed(m.value);
            break;
          case "maxBuffer":
            // Accepted, not enforced (the capture grows unbounded — no
            // real corpus hits the cap); evaluate for side effects.
            unused(L.lowerExpr(m.value));
            break;
          case "killSignal": {
            const t = L.typeOf(m.value);
            if (!t.isStringLiteralType() || t.value !== "SIGTERM") {
              L.noLowering(
                `${shell ? "execSync" : "execFileSync"} with a non-default killSignal`,
                m.value,
                "only the SIGTERM default is implemented for the timeout kill",
              );
            }
            typed(m.value);
            break;
          }
          case "windowsHide":
            unused(L.lowerExpr(m.value)); // Node no-op on POSIX
            break;
          case "shell":
            if (shell) {
              unused(L.lowerExpr(m.value));
            } else {
              const t = L.typeOf(m.value);
              if (t.flags & ts.TypeFlags.BooleanLiteral && L.checker.typeToString(t) === "false") {
                // execFileSync's default — a no-op.
                typed(m.value);
              } else {
                L.noLowering(
                  "execFileSync with shell enabled",
                  m.value,
                  "use execSync for shell execution",
                );
              }
            }
            break;
          default:
            L.noLowering(
              `${shell ? "execSync" : "execFileSync"} option '${member}'`,
              p,
              "encoding, cwd, env, input, timeout, stdio, and maxBuffer are the supported options",
            );
        }
      }
    }

    // INC-28 U1: without an encoding Node returns a Buffer, while every lane
    // answers the captured utf8 text — so an encoding-less call whose
    // RESULT IS USED is refused by name rather than answering the wrong
    // kind of value. Parentheses, `as T`, `!` and `satisfies T` around the
    // call change no value and are looked through. Two uses stay:
    //  - the result is DISCARDED: the call is an expression statement, the
    //    operand of `void`, the operand of an `await` whose own result is
    //    discarded, or a branch of a conditional whose result is discarded;
    //  - the result is immediately decoded by `.toString()` (no argument, or
    //    "utf8"/"utf-8") and stdout is CAPTURED at the call — Buffer#toString's
    //    utf8 decode is the text every lane already produces. With stdout
    //    "inherit" or "ignore" Node returns null and `.toString()` throws a
    //    TypeError, so that shape is refused like any other used result.
    // Still refused although Node's answer would match: a template-literal
    // hole, an arrow's expression body (a callback's return value is used as
    // far as this check can tell), and a comma expression.
    if (!hasEncoding) {
      const outer = (n: ts.Node): ts.Node => {
        let at = n;
        for (;;) {
          const up = at.parent;
          if (
            up !== undefined &&
            (ts.isParenthesizedExpression(up) ||
              ts.isAsExpression(up) ||
              ts.isNonNullExpression(up) ||
              ts.isSatisfiesExpression(up)) &&
            up.expression === at
          ) {
            at = up;
            continue;
          }
          return at;
        }
      };
      const isDiscarded = (n: ts.Node): boolean => {
        const at = outer(n);
        const up = at.parent;
        if (up === undefined) return false;
        if (ts.isExpressionStatement(up)) return true;
        if (ts.isVoidExpression(up)) return true;
        if (ts.isAwaitExpression(up)) return isDiscarded(up);
        if (ts.isConditionalExpression(up) && (up.whenTrue === at || up.whenFalse === at)) return isDiscarded(up);
        return false;
      };
      const at = outer(expr);
      const up = at.parent;
      const discarded = isDiscarded(expr);
      let decoded = false;
      if (
        stdoutMode === 1 &&
        up !== undefined &&
        ts.isPropertyAccessExpression(up) &&
        up.expression === at &&
        up.name.text === "toString"
      ) {
        const call = up.parent;
        if (call !== undefined && ts.isCallExpression(call) && call.expression === up) {
          const a = call.arguments;
          decoded =
            a.length === 0 ||
            (a.length === 1 && ts.isStringLiteral(a[0]!) && (a[0]!.text === "utf8" || a[0]!.text === "utf-8"));
        }
      }
      if (!discarded && !decoded) {
        L.noLowering(
          `${shell ? "execSync" : "execFileSync"} without an encoding whose result is used (without an encoding, Node returns a Buffer)`,
          expr,
          stdoutMode === 1
            ? 'without an encoding, Node returns a Buffer — pass { encoding: "utf8" }, call .toString() on the result, or discard it'
            : 'stdout is not captured, so Node returns null — discard the result',
        );
      }
    }
    const execCall = (hasE: IrExpr, pairs: IrExpr): IrExpr => ({
      kind: "libCall",
      fn: "cp.execSync",
      args: [cmdArg, argvExpr, bool(shell), input, hasInput, cwd, hasE, pairs, timeout, num(stdoutMode + (stdinInherit ? 4 : 0)), num(stderrMode)],
      type: STRING,
      loc,
    });
    // (the spread's first: it is the later of the two, and adds to `pre`)
    if (condEnvSpread !== null) {
      const { cond, pairs, at, whenTrue } = condEnvSpread;
      condEnvSpread.pairs = envAtCall(L, pairs, pre, at, loc, { cond, is: whenTrue });
    }
    if (envAt !== null) envPairs = envAtCall(L, envPairs, pre, envAt, loc);
    if (condEnvSpread !== null) {
      // The conditional env spread: ONE cond evaluation picks between two
      // copies of the call — every other argument expression is shared
      // between the arms and only the taken arm evaluates, so each still
      // runs exactly once; the env pairs build only in their own arm
      // (where the condition's narrowing holds).
      const withEnv = execCall(bool(true), condEnvSpread.pairs);
      const without = execCall(hasEnv, envPairs);
      return afterArgs(pre, {
        kind: "ternary",
        cond: condEnvSpread.cond,
        then: condEnvSpread.whenTrue ? withEnv : without,
        else_: condEnvSpread.whenTrue ? without : withEnv,
        type: STRING,
        loc,
      }, loc);
    }
    return afterArgs(pre, execCall(hasEnv, envPairs), loc);
  }

/** The RUNTIME half of the exec-options story: a non-literal options
   * argument whose type mapped to the interned exec-options record
   * (ExecFileSyncOptionsWithStringEncoding). cwd/input/timeout read their
   * fields with the literal path's defaults on the undefined arm; the
   * stdio modes (and the encoding gate) compute through interned helpers
   * over the record. The options expression re-reads per member, so only
   * side-effect-free reads qualify (the `in`-operator fold discipline; the
   * caller holds one a getter may answer) — bind computed options to a
   * const first. Null when the shape isn't the
   * exec-options record (the caller keeps its fence). */
  function lowerExecSyncRuntimeOptions(L: Lowerer, opts: IrExpr, shell: boolean,
    optsNode: ts.Expression, loc: SrcLoc,):
    { input: IrExpr; hasInput: IrExpr; cwd: IrExpr; timeout: IrExpr; stdoutMode: IrExpr; stderrMode: IrExpr } | null {
    if (opts.type.kind !== "record") return null;
    const shapeId = opts.type.shapeId;
    const shape = L.shapes.get(shapeId);
    const names = shape?.fields.map((f) => f.name).join(",");
    if (names !== "cwd,encoding,input,maxBuffer,stdio,timeout,windowsHide") return null;
    if (opts.kind !== "varRef" && opts.kind !== "recordGet" && opts.kind !== "fieldGet") {
      L.noLowering(
        `${shell ? "execSync" : "execFileSync"} with a computed options argument`,
        optsNode,
        "the member reads re-read the options — bind the object to a const first",
      );
    }
    const fieldType = (name: string): IrType => shape!.fields.find((f) => f.name === name)!.type;
    // field ?? default — the undefined arm takes the literal path's default.
    const readOpt = (name: string, dflt: IrExpr, armT: IrType): IrExpr => {
      const ft = fieldType(name);
      if (ft.kind !== "union") return { kind: "recordGet", obj: opts, shapeId, field: name, type: ft, loc };
      const uTag = L.armTag(ft.unionId, UNDEFINED_T);
      const vTag = L.armTag(ft.unionId, armT);
      const read: IrExpr = { kind: "recordGet", obj: opts, shapeId, field: name, type: ft, loc };
      return {
        kind: "ternary",
        cond: { kind: "unionIsTag", unionId: ft.unionId, tag: uTag, negated: false, value: read, type: BOOL, loc },
        then: dflt,
        else_: { kind: "unionNarrow", unionId: ft.unionId, tag: vTag, value: read, type: armT, loc },
        type: armT,
        loc,
      };
    };
    const emptyStr: IrExpr = { kind: "strLit", value: "", type: STRING, loc };
    const optsT: IrType = { kind: "record", shapeId };
    const modeCall = (fd: 1 | 2): IrExpr => ({
      kind: "call",
      callee: execStdioModeHelper(L, shapeId, fieldType("stdio"), fd, loc),
      args: [opts],
      type: F64,
      loc,
    });
    void optsT;
    // input's PRESENCE rides separately (undefined = the option is absent
    // — no stdin pipe; "" pipes empty stdin): true exactly when the field
    // holds the string arm.
    const inputT = fieldType("input");
    const hasInput: IrExpr =
      inputT.kind === "union"
        ? {
            kind: "unionIsTag",
            unionId: inputT.unionId,
            tag: L.armTag(inputT.unionId, UNDEFINED_T),
            negated: true,
            value: { kind: "recordGet", obj: opts, shapeId, field: "input", type: inputT, loc },
            type: BOOL,
            loc,
          }
        : { kind: "boolLit", value: true, type: BOOL, loc };
    return {
      input: readOpt("input", emptyStr, STRING),
      hasInput,
      cwd: readOpt("cwd", emptyStr, STRING),
      timeout: readOpt("timeout", { kind: "numLit", value: 0, type: F64, loc }, F64),
      stdoutMode: modeCall(1),
      stderrMode: modeCall(2),
    };
  }

/** Interned `%cp.stdioMode.<fd>` — the runtime stdio-mode computation over
   * the exec-options record: undefined stdio keeps the defaults (stdout
   * captured, stderr captured+echoed), a single "pipe"/"ignore" string
   * applies to all three fds, an array reads its fd's entry ("pipe" when
   * the array is short — Node's default per fd). Any other runtime string
   * throws the catchable TypeError the literal path fences at compile
   * time; the fd-1 helper also gates the encoding (utf8/utf-8 only —
   * outputs are captured utf8). */
  function execStdioModeHelper(L: Lowerer, shapeId: string, stdioT: IrType, fd: 1 | 2, loc: SrcLoc): string {
    const key = `cp.stdiomode:${shapeId}:${fd}`;
    const existing = L.arrHofHelpers.get(key);
    if (existing) return existing;
    const name = `%cp.stdioMode.${fd}.${L.arrHofHelpers.size}`;
    L.arrHofHelpers.set(key, name);
    const optsT: IrType = { kind: "record", shapeId };
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const num = (v: number): IrExpr => ({ kind: "numLit", value: v, type: F64, loc });
    const str = (v: string): IrExpr => ({ kind: "strLit", value: v, type: STRING, loc });
    const strEq = (l: IrExpr, r: string): IrExpr => ({ kind: "strEq", negated: false, left: l, right: str(r), type: BOOL, loc });
    const throwType = (msg: IrExpr): IrStmt => ({
      kind: "throw",
      value: { kind: "libCall", fn: "error.new", args: [msg], type: { kind: "object", className: "%TypeError" }, loc },
      loc,
    });
    const concat = (l: IrExpr, r: IrExpr): IrExpr => ({ kind: "strConcat", left: l, right: r, type: STRING, loc });
    const o = ref("o.0", optsT);
    const locals = [
      { id: "o.0", name: "o", type: optsT, mutable: false },
      { id: "s.0", name: "s", type: STRING, mutable: false },
      { id: "a.0", name: "a", type: arrayOf(STRING), mutable: false },
      { id: "e.0", name: "e", type: STRING, mutable: false },
    ];
    // pipe/ignore → the fd's mode; anything else throws (the literal
    // path's fence, moved to runtime). fd 1: pipe=1 (capture), ignore=0.
    // fd 2: pipe=1 (capture, no echo), ignore=2; the no-stdio default is
    // 1 for stdout and 0 (capture+echo) for stderr.
    const modeStmts = (s: IrExpr): IrStmt[] => [
      { kind: "if", cond: strEq(s, "pipe"), then: [{ kind: "return", value: num(1), loc }], else_: null, loc },
      {
        kind: "if",
        cond: strEq(s, "ignore"),
        then: [{ kind: "return", value: num(fd === 1 ? 0 : 2), loc }],
        else_: null,
        loc,
      },
      throwType(concat(concat(str('execSync stdio "'), s), str('" has no static lowering ("pipe" and "ignore" are the supported modes)'))),
    ];
    const body: IrStmt[] = [];
    if (fd === 1) {
      // The encoding gate rides the first helper call: outputs are
      // captured utf8, and a runtime encoding this lowering would
      // mislabel throws instead.
      body.push({
        kind: "varDecl",
        localId: "e.0",
        init: { kind: "recordGet", obj: o, shapeId, field: "encoding", type: STRING, loc },
        loc,
      });
      body.push({
        kind: "if",
        cond: {
          kind: "logical",
          op: "&&",
          left: { kind: "strEq", negated: true, left: ref("e.0", STRING), right: str("utf8"), type: BOOL, loc },
          right: { kind: "strEq", negated: true, left: ref("e.0", STRING), right: str("utf-8"), type: BOOL, loc },
          type: BOOL,
          loc,
        },
        then: [
          throwType(concat(concat(str('execSync output is captured as utf8 — encoding "'), ref("e.0", STRING)), str('" has no static lowering'))),
        ],
        else_: null,
        loc,
      });
    }
    if (stdioT.kind !== "union") throw new Error("emitter bug: exec-options stdio is not a union");
    const uTag = L.armTag(stdioT.unionId, UNDEFINED_T);
    const sTag = L.armTag(stdioT.unionId, STRING);
    const aTag = L.armTag(stdioT.unionId, arrayOf(STRING));
    const sd: IrExpr = { kind: "recordGet", obj: o, shapeId, field: "stdio", type: stdioT, loc };
    body.push({
      kind: "if",
      cond: { kind: "unionIsTag", unionId: stdioT.unionId, tag: uTag, negated: false, value: sd, type: BOOL, loc },
      then: [{ kind: "return", value: num(fd === 1 ? 1 : 0), loc }],
      else_: null,
      loc,
    });
    body.push({
      kind: "if",
      cond: { kind: "unionIsTag", unionId: stdioT.unionId, tag: sTag, negated: false, value: sd, type: BOOL, loc },
      then: [
        { kind: "varDecl", localId: "s.0", init: { kind: "unionNarrow", unionId: stdioT.unionId, tag: sTag, value: sd, type: STRING, loc }, loc },
        ...modeStmts(ref("s.0", STRING)),
      ],
      else_: null,
      loc,
    });
    body.push({
      kind: "varDecl",
      localId: "a.0",
      init: { kind: "unionNarrow", unionId: stdioT.unionId, tag: aTag, value: sd, type: arrayOf(STRING), loc },
      loc,
    });
    const aRef = ref("a.0", arrayOf(STRING));
    const lenGt: IrExpr = {
      kind: "bin",
      op: "<",
      left: num(fd),
      right: { kind: "arrIntrinsic", method: "length", receiver: aRef, args: [], type: F64, loc },
      type: BOOL,
      loc,
    };
    body.push({
      kind: "if",
      cond: { kind: "unary", op: "!", operand: lenGt, type: BOOL, loc },
      then: [{ kind: "return", value: num(1), loc }],
      else_: null,
      loc,
    });
    body.push(...modeStmts({ kind: "arrayGet", arr: aRef, index: num(fd), type: STRING, loc }));
    L.liftedFns.push({
      name,
      params: [{ localId: "o.0", name: "o", type: optsT }],
      returnType: F64,
      locals,
      body,
      loc,
    });
    return name;
  }
