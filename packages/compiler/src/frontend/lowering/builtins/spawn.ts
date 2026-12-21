/* child_process `spawnSync` and `spawn`: their argument lists, options and
 * kill signals. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import { conditionalSpreadOf } from "../exprs/object-literal-members.js";
import { lowerOptionsValue } from "../child-options/shared.js";
import { spawnValueCall } from "../child-options/spawn.js";
import { BOOL, CHILD_T, F64, IrExpr, SPAWNRES_T, STRING, SrcLoc, arrayOf } from "../../../ir/nodes.js";
import { optionMember } from "./args.js";
import { spawnOptionsAtRuntime } from "./exec-file.js";
import { OptionGuards, literalMembersProven } from "./child-option-guards.js";
import { literalArgOf } from "../exprs/literal-arg.js";

/** The child-process args list: one string[] value. An omitted list
   * completes to an empty literal (Node's default); an array LITERAL
   * builds element-wise (its contextual type is the optional parameter's
   * `string[] | undefined`, which the generic literal path cannot map —
   * the Set-seed situation exactly); everything else lowers as itself. */
  export function lowerChildArgsArg(L: Lowerer, node: ts.Expression | undefined, loc: SrcLoc): IrExpr {
    if (!node) return { kind: "arrayLit", elems: [], type: arrayOf(STRING), loc };
    if (ts.isArrayLiteralExpression(node) && !node.elements.some(ts.isSpreadElement)) {
      const elems = node.elements.map((el) => L.lowerExprExpecting(el, STRING));
      return { kind: "arrayLit", elems, type: arrayOf(STRING), loc: locOf(node) };
    }
    return L.lowerExprExpecting(node, arrayOf(STRING));
  }

/** The signal names Node's table (and the runtime's twin) resolves —
   * killSignal literals are validated HERE so an unknown name is a
   * compile-time fence instead of Node's runtime ERR_UNKNOWN_SIGNAL. */
  const NODE_SIGNAL_NAMES = new Set([
    "SIGHUP", "SIGINT", "SIGQUIT", "SIGILL", "SIGTRAP", "SIGABRT", "SIGIOT",
    "SIGBUS", "SIGFPE", "SIGKILL", "SIGUSR1", "SIGSEGV", "SIGUSR2", "SIGPIPE",
    "SIGALRM", "SIGTERM", "SIGCHLD", "SIGCONT", "SIGSTOP", "SIGTSTP", "SIGTTIN",
    "SIGTTOU", "SIGURG", "SIGXCPU", "SIGXFSZ", "SIGVTALRM", "SIGPROF",
    "SIGWINCH", "SIGSYS", "SIGIO", "SIGINFO",
  ]);

/** `spawnSync(command, args?, options?)` → one cp.spawnSync /
   * cp.spawnSyncOpts libCall. An omitted args list completes to an empty
   * string[] literal (Node's default). The options argument must be an
   * object LITERAL whose members are drawn from the honestly-implemented
   * set: `encoding` (the "utf8"/"utf-8" literal — the runtime captures
   * utf8 unconditionally, and the option flips @types/node's
   * stdout/stderr to string), `timeout` (ms — killSignal fires at the
   * deadline and the result carries error: ETIMEDOUT + the signal, never
   * a throw: Node's spawnSync shape), `killSignal` (a signal-name
   * literal, validated against Node's table), `stdio` (the "pipe"/
   * "ignore"/"inherit" string form or a 3-tuple of those — non-piped
   * outputs read "" where Node types them null, spawnSync's documented
   * stance), and `windowsHide` (a POSIX no-op, evaluated for side
   * effects). Everything else (shell, cwd, env, input, maxBuffer, ...)
   * fences by name. The bare `{ encoding: "utf8" }` shape keeps its
   * historical cp.spawnSync lowering. */
  export function lowerSpawnSyncCall(L: Lowerer, expr: ts.CallExpression, loc: SrcLoc): IrExpr {
    if (expr.arguments.length > 3 || expr.arguments.some(ts.isSpreadElement)) {
      L.noLowering(
        "spawnSync with this argument shape",
        expr,
        "the supported form is spawnSync(command, args?, options?)",
      );
    }
    const optsNode = expr.arguments[2];
    // A member whose type decides the modes but whose value the text does
    // not prove (S162 item 8): there is no run-time reader of spawnSync
    // options, so every operand evaluates in Node's order and the call
    // stops by name unless each such member holds what its type says.
    const g = new OptionGuards(L, optsNode !== undefined && ts.isObjectLiteralExpression(optsNode) && spawnSyncGuarded(L, optsNode));
    const cmd = g.hold(L.lowerExprExpecting(expr.arguments[0]!, STRING));
    const argv = g.hold(L.lowerChildArgsArg(expr.arguments[1], loc));

    const num = (v: number): IrExpr => ({ kind: "numLit", value: v, type: F64, loc });
    let timeout: IrExpr = num(0);
    let killSignal: IrExpr = { kind: "strLit", value: "", type: STRING, loc };
    // stdio modes (the C runtime's child core): stdin 0 = /dev/null
    // ("pipe" with no input and "ignore" both read nothing), 2 = inherit;
    // stdout/stderr 0 = capture, 1 = ignore, 2 = inherit.
    let inMode = 0, outMode = 0, errMode = 0;
    // A RUNTIME stdio string (the defaultRunner idiom: `options?.stdio ??
    // "pipe"`) — accepted when its TYPE proves every arm is a supported
    // literal; the runtime maps the value to the modes at the call.
    let stdioStr: IrExpr | null = null;
    let plain = true; // no behavior-changing option: the historical libCall

    if (optsNode) {
      if (!ts.isObjectLiteralExpression(optsNode)) {
        L.noLowering(
          "spawnSync with a non-literal options argument",
          optsNode,
          "pass the options inline so each member can be checked",
        );
      }
      const applyStdio = (node: ts.Expression): void => {
        const modeOf = (v: string, fd: 0 | 1 | 2): void => {
          if (v === "pipe") return; // the default modes
          if (v === "ignore") {
            if (fd === 1) outMode = 1;
            if (fd === 2) errMode = 1;
            return;
          }
          if (v === "inherit") {
            if (fd === 0) inMode = 2;
            if (fd === 1) outMode = 2;
            if (fd === 2) errMode = 2;
            return;
          }
          L.noLowering(
            `spawnSync with stdio "${v}"`,
            node,
            '"pipe", "ignore", and "inherit" are the supported stdio modes',
          );
        };
        const t = L.typeOf(node);
        if (t.isStringLiteralType()) {
          modeOf(t.value, 0);
          modeOf(t.value, 1);
          modeOf(t.value, 2);
          g.guard(node, [t.value], "a spawnSync stdio");
          return;
        }
        if (ts.isArrayLiteralExpression(node) && node.elements.length === 3) {
          node.elements.forEach((el, i) => {
            const et = L.typeOf(el);
            if (!et.isStringLiteralType()) {
              L.noLowering("spawnSync stdio tuple entries beyond string literals", el);
            }
            modeOf(et.value, i as 0 | 1 | 2);
            g.guard(el, [et.value], "a spawnSync stdio entry");
          });
          return;
        }
        // A runtime string whose TYPE pins every possible value to the
        // supported literals — the modes resolve at the call instead.
        const arms: readonly ts.Type[] = t.isUnionType() ? t.getTypes() : [t];
        if (
          arms.length > 0 &&
          arms.every(
            (a) =>
              a.isStringLiteralType() &&
              (a.value === "pipe" || a.value === "ignore" || a.value === "inherit"),
          )
        ) {
          // The runtime maps the value by its length and first letter, as
          // the type allows: any other value stops by name first (Node
          // throws ERR_INVALID_ARG_VALUE for it).
          stdioStr = g.guarded(node, ["pipe", "ignore", "inherit"], "a spawnSync stdio", true) ?? L.lowerExprExpecting(node, STRING);
          return;
        }
        L.noLowering(
          "spawnSync with this stdio option",
          node,
          'stdio takes a "pipe"/"ignore"/"inherit" literal (or a value typed as a union of those), or a 3-tuple of literals',
        );
      };
      for (const p of optsNode.properties) {
        const m = optionMember(p);
        if (!m) {
          L.noLowering(
            "spawnSync with this options shape",
            p,
            "spreads and computed keys have no lowering — write each member inline",
          );
        }
        switch (m.name) {
          case "encoding": {
            const t = L.typeOf(m.value);
            if (!t.isStringLiteralType() || (t.value !== "utf8" && t.value !== "utf-8")) {
              L.noLowering(
                "spawnSync with a non-utf8 encoding",
                m.value,
                'outputs are captured as utf8 — pass { encoding: "utf8" }',
              );
            }
            g.guard(m.value, [t.value, t.value === "utf8" ? "utf-8" : "utf8"], "a spawnSync encoding");
            break;
          }
          case "timeout":
            timeout = g.hold(L.lowerExprExpecting(m.value, F64));
            plain = false;
            break;
          case "killSignal": {
            const t = L.typeOf(m.value);
            if (!t.isStringLiteralType() || !NODE_SIGNAL_NAMES.has(t.value)) {
              L.noLowering(
                "spawnSync with this killSignal",
                m.value,
                'a signal-name literal from Node\'s table ("SIGTERM", "SIGKILL", ...) is the supported form',
              );
            }
            killSignal = { kind: "strLit", value: t.value, type: STRING, loc };
            g.guard(m.value, [t.value], "a spawnSync killSignal");
            plain = false;
            break;
          }
          case "stdio":
            applyStdio(m.value);
            plain = false;
            break;
          case "windowsHide":
            L.lowerExpr(m.value); // Node no-op on POSIX
            break;
          default:
            L.noLowering(
              `spawnSync option '${m.name}'`,
              p,
              "encoding, timeout, killSignal, stdio, and windowsHide are the supported options",
            );
        }
      }
    }
    if (plain) {
      return g.wrap({ kind: "libCall", fn: "cp.spawnSync", args: [cmd, argv], type: SPAWNRES_T, loc });
    }
    if (stdioStr !== null) {
      return g.wrap({
        kind: "libCall",
        fn: "cp.spawnSyncStdioStr",
        args: [cmd, argv, timeout, killSignal, stdioStr],
        type: SPAWNRES_T,
        loc,
      });
    }
    return g.wrap({
      kind: "libCall",
      fn: "cp.spawnSyncOpts",
      args: [cmd, argv, timeout, killSignal, num(inMode), num(outMode), num(errMode)],
      type: SPAWNRES_T,
      loc,
    });
  }

/** Does a spawnSync options literal have a member to guard: one whose
   * literal type the text does not prove, or a stdio typed as a union of
   * the modes (never proven: the runtime trusts its type)? */
  function spawnSyncGuarded(L: Lowerer, obj: ts.ObjectLiteralExpression): boolean {
    if (!literalMembersProven(L, obj, ["stdio", "encoding", "killSignal"])) return true;
    return obj.properties.some((p) => {
      const m = optionMember(p);
      return m !== null && m.name === "stdio" && !ts.isArrayLiteralExpression(m.value) && literalArgOf(L, m.value).value === null;
    });
  }

/** `spawn(command, args?, options)` → one cp.spawn / cp.spawnOpts
   * libCall. The options argument must be an object LITERAL with an
   * EXPLICIT stdio — "ignore" or "inherit" as the scalar, or the 3-tuple
   * whose stdout/stderr slots may also be "pipe" (the child.stdout/
   * child.stderr streams) or number fds; piped STDIN fences, and
   * OMITTING the options means Node's default stdio, "pipe" on all
   * three — fenced too, so a program never silently loses its child's
   * output. The other lowered
   * members: `detached` (a boolean literal, inline or carried by the
   * conditional spread `...(c ? { detached: true } : {})` in either
   * orientation — POSIX_SPAWN_SETSID, the child gets its own session and
   * process group like Node's), `env` (a
   * REPLACEMENT environment, the exec-core pairs machinery), `cwd`, and
   * `windowsHide` (a POSIX no-op). The bare `{ stdio: "ignore" }` shape
   * keeps its historical cp.spawn lowering. */
  export function lowerSpawnCall(L: Lowerer, expr: ts.CallExpression, loc: SrcLoc): IrExpr {
    if (expr.arguments.length > 3 || expr.arguments.some(ts.isSpreadElement)) {
      L.noLowering(
        "spawn with this argument shape",
        expr,
        'the supported form is spawn(command, args?, { stdio: "ignore" | "inherit", detached?, env?, cwd? })',
      );
    }
    const cmd0 = L.lowerExprExpecting(expr.arguments[0]!, STRING);
    const argsNode = expr.arguments.length === 3 ? expr.arguments[1] : undefined;
    const optsNode = expr.arguments[expr.arguments.length - 1];
    // The WasmGC lanes: an options VALUE (a typed SpawnOptions, a spread
    // with overrides, a literal whose stdio the text does not prove) is
    // read at run time (child-options/spawn.ts).
    if (optsNode && expr.arguments.length >= 2 && spawnOptionsAtRuntime(L, optsNode)) {
      const opts = lowerOptionsValue(L, optsNode, "spawn");
      return spawnValueCall(L, cmd0, L.lowerChildArgsArg(argsNode, loc), opts, optsNode, loc);
    }
    // A literal the reader cannot take (a piped slot, the conditional
    // spread) with an unproven stdio: checked before the call (S162 item 8).
    const g = new OptionGuards(L, optsNode !== undefined && ts.isObjectLiteralExpression(optsNode) && expr.arguments.length >= 2 &&
      !literalMembersProven(L, optsNode, ["stdio"]));
    const cmd = g.hold(cmd0);
    // The args list evaluates before the options, as written.
    const argvEarly = argsNode !== undefined && g.active ? g.hold(L.lowerChildArgsArg(argsNode, loc)) : null;

    const bool = (v: boolean): IrExpr => ({ kind: "boolLit", value: v, type: BOOL, loc });
    const numLit = (v: number): IrExpr => ({ kind: "numLit", value: v, type: F64, loc });
    const emptyStr: IrExpr = { kind: "strLit", value: "", type: STRING, loc };
    // Per-slot stdio modes (0 ignore, 1 inherit, 2 fd) and
    // the out/err fd expressions for mode 2 (the daemon-log idiom:
    // stdio: ["ignore", logFd, logFd]).
    let sawStdio = false;
    let inMode = 0, outMode = 0, errMode = 0;
    let outFd: IrExpr = numLit(0);
    let errFd: IrExpr = numLit(0);
    let detached: IrExpr = bool(false);
    let hasEnv: IrExpr = bool(false);
    let envPairs: IrExpr = { kind: "arrayLit", elems: [], type: arrayOf(STRING), loc };
    let cwd: IrExpr = emptyStr;
    let plain = true; // exactly { stdio: "ignore" }: the historical libCall

    const pipeFence = (node: ts.Node): never =>
      L.noLowering(
        'spawn with stdio: "pipe"',
        node,
        'piped STDIN has no lowering — pipe stdout/stderr with the tuple form (stdio: ["ignore", "pipe", "pipe"]), or capture with spawnSync',
      );
    if (optsNode && ts.isObjectLiteralExpression(optsNode) && expr.arguments.length >= 2) {
      for (const p of optsNode.properties) {
        // The conditional-spread idiom `...(isWindows ? {} : { detached:
        // true })` (either orientation): the one carried member supported
        // is `detached` with a boolean literal — the platform-conditional
        // setsid. The condition evaluates at runtime; the empty arm
        // contributes Node's default (false).
        if (ts.isSpreadAssignment(p)) {
          const cs = conditionalSpreadOf(p.expression);
          if (cs !== null && cs !== "unsupported" && cs.props.length === 1 &&
              cs.props[0]!.name.text === "detached" && ts.isPropertyAssignment(cs.props[0]!)) {
            const v = (cs.props[0] as ts.PropertyAssignment).initializer;
            const lit =
              v.kind === ts.SyntaxKind.TrueKeyword ? true :
              v.kind === ts.SyntaxKind.FalseKeyword ? false : null;
            if (lit !== null) {
              const cond = L.lowerCondition(cs.cond);
              detached = g.hold({
                kind: "ternary",
                cond,
                then: bool(cs.whenTrue ? lit : false),
                else_: bool(cs.whenTrue ? false : lit),
                type: BOOL,
                loc,
              });
              plain = false;
              continue;
            }
          }
          L.noLowering(
            "spawn with this options spread",
            p,
            "the one supported spread is the conditional `...(c ? { detached: <literal> } : {})` (either orientation) — write other members inline",
          );
        }
        const m = optionMember(p);
        if (!m) {
          L.noLowering(
            "spawn with this options shape",
            p,
            "spreads and computed keys have no lowering — write each member inline",
          );
        }
        switch (m.name) {
          case "stdio": {
            // The 3-tuple form: stdin a "ignore"/"inherit" literal,
            // stdout/stderr each a literal (including "pipe" — the
            // child.stdout/stderr stream slots) OR a number-typed fd (an
            // openSync result — dup2'd into the child, Node's fd slots).
            if (ts.isArrayLiteralExpression(m.value) && m.value.elements.length === 3) {
              const slot = (el: ts.Expression, which: 0 | 1 | 2): void => {
                const t = L.typeOf(el);
                if (t.isStringLiteralType()) {
                  if (t.value === "pipe" && which === 0) pipeFence(el);
                  if (t.value !== "ignore" && t.value !== "inherit" && t.value !== "pipe") {
                    L.noLowering(
                      `spawn with stdio "${t.value}"`,
                      el,
                      '"ignore", "inherit", "pipe" (stdout/stderr), and number fds are the supported stdio slots',
                    );
                  }
                  const mode = t.value === "inherit" ? 1 : t.value === "pipe" ? 3 : 0;
                  if (which === 0) inMode = mode;
                  else if (which === 1) outMode = mode;
                  else errMode = mode;
                  if (t.value === "pipe") plain = false;
                  g.guard(el, [t.value], "a spawn stdio entry");
                  return;
                }
                if (which === 0) {
                  L.noLowering(
                    "spawn with this stdin slot",
                    el,
                    'stdin takes "ignore" or "inherit" (fd stdin has no lowering)',
                  );
                }
                if (L.mapTypeOf(t)?.kind !== "f64") {
                  L.noLowering(
                    "spawn with this stdio option",
                    el,
                    'each slot is "ignore", "inherit", or a number fd (an openSync result)',
                  );
                }
                const fd = g.hold(L.lowerExprExpecting(el, F64));
                if (which === 1) { outMode = 2; outFd = fd; }
                else { errMode = 2; errFd = fd; }
              };
              m.value.elements.forEach((el, i) => slot(el, i as 0 | 1 | 2));
              sawStdio = true;
              plain = false;
              break;
            }
            const t = L.typeOf(m.value);
            const v = t.isStringLiteralType() ? t.value : null;
            if (v === "pipe") pipeFence(m.value);
            if (v !== "ignore" && v !== "inherit") {
              L.noLowering(
                "spawn with this stdio option",
                m.value,
                '"ignore" and "inherit" are the supported stdio literals ' +
                  '(or a 3-tuple of those and number fds; "pipe" has no lowering)',
              );
            }
            const mode = v === "inherit" ? 1 : 0;
            g.guard(m.value, [v], "a spawn stdio");
            inMode = outMode = errMode = mode;
            sawStdio = true;
            if (v !== "ignore") plain = false;
            break;
          }
          case "detached": {
            if (m.value.kind === ts.SyntaxKind.TrueKeyword) {
              detached = bool(true);
              plain = false;
            } else if (m.value.kind === ts.SyntaxKind.FalseKeyword) {
              detached = bool(false);
            } else {
              L.noLowering(
                "spawn with a non-literal detached option",
                m.value,
                "detached must be a boolean literal",
              );
            }
            break;
          }
          case "env":
            hasEnv = bool(true);
            envPairs = g.hold(L.recordToEnvPairs(m.value));
            plain = false;
            break;
          case "cwd":
            cwd = g.hold(L.lowerExprExpecting(m.value, STRING));
            plain = false;
            break;
          case "windowsHide":
            L.lowerExpr(m.value); // Node no-op on POSIX
            break;
          default:
            L.noLowering(
              `spawn option '${m.name}'`,
              p,
              "stdio, detached, env, cwd, and windowsHide are the supported options",
            );
        }
      }
    }
    if (!sawStdio) {
      L.noLowering(
        "spawn without { stdio: \"ignore\" }",
        expr,
        'Node\'s default stdio is "pipe" (streams, no lowering) — pass { stdio: "ignore" } or { stdio: "inherit" } explicitly, or capture with spawnSync',
      );
    }
    const argv = argvEarly ?? L.lowerChildArgsArg(argsNode, loc);
    if (plain) {
      return g.wrap({ kind: "libCall", fn: "cp.spawn", args: [cmd, argv], type: CHILD_T, loc });
    }
    return g.wrap({
      kind: "libCall",
      fn: "cp.spawnOpts",
      args: [cmd, argv, numLit(inMode), numLit(outMode), numLit(errMode), outFd, errFd, detached, hasEnv, envPairs, cwd],
      type: CHILD_T,
      loc,
    });
  }
