/* child_process `execFile` (promisified) and the runtime readers of the
 * spawn/exec option objects, including an `env` record's pairs. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import { conditionalSpreadOf } from "../exprs/object-literal-members.js";
import { execFileAsyncValueCall } from "../child-options/exec-file-async.js";
import { execNormLiteral } from "../child-options/exec-file-norm.js";
import { isUtf8Spelling, lowerOptionsValue } from "../child-options/shared.js";
import { registerHttpClientFnBinding } from "../server/client-fn.js";
import { BOOL, F64, IrExpr, IrStmt, IrType, SPAWNRES_T, STRING, SrcLoc, arrayOf } from "../../../ir/nodes.js";
import { optionMember } from "./args.js";
import { OptionGuards, hasSpread, literalMembersProven, utf8Accepted } from "./child-option-guards.js";
import { execSyncReaderTakes } from "../child-options/exec-sync.js";
import { literalArgOf } from "../exprs/literal-arg.js";

/** `const execFileAsync = promisify(execFile)` — the ONE lowered
   * util.promisify shape. Returns true (and registers the declared symbol
   * so call sites lower and value uses fence) when `init` is a promisify
   * call over a child_process.execFile import binding; a promisify call
   * over anything else fences HERE with the supported-target hint (the
   * declaration is where the target is visible). False for non-promisify
   * initializers, so the ordinary declaration paths apply. */
  export function isPromisifyCall(L: Lowerer, init: ts.Expression): ts.CallExpression | null {
    let e: ts.Expression = init;
    while (ts.isParenthesizedExpression(e)) e = e.expression;
    if (!ts.isCallExpression(e) || e.questionDotToken) return null;
    if (!ts.isIdentifier(e.expression)) return null;
    const bi = L.builtinImportOf(e.expression);
    if (!bi || bi.module !== "util" || bi.member !== "promisify") return null;
    return e;
  }

  export function promisifiedExecFileDecl(L: Lowerer, nameNode: ts.Node, init: ts.Expression | undefined): boolean {
    if (!init) return false;
    // The OTHER special const-binding form this decl hook serves: the
    // `const requestFn = tls ? https.request : http.request` client
    // ternary (server/client-fn.ts's registry) — calls through it lower as
    // the runtime-secure http client.
    if (registerHttpClientFnBinding(L, nameNode, init)) return true;
    const e = isPromisifyCall(L, init);
    if (!e) return false;
    const argNode = e.arguments.length === 1 ? e.arguments[0]! : null;
    const target = argNode && ts.isIdentifier(argNode) ? L.builtinImportOf(argNode) : null;
    if (!target || target.module !== "child_process" || target.member !== "execFile") {
      L.noLowering(
        "util.promisify of this target",
        argNode ?? e,
        "child_process.execFile is the one promisifiable target: const execFileAsync = promisify(execFile)",
      );
    }
    const symbol = L.checker.getSymbolAtLocation(nameNode);
    if (symbol) L.promisifiedExecFile.add(symbol);
    return true;
  }

/** A call THROUGH a promisified-execFile binding:
   * `execFileAsync(file, args?, options?)` → one call of the interned
   * %execFileAsync helper — an ASYNC IR function (throw-becomes-rejection
   * for free) that runs the exec core synchronously and returns
   * `{ stdout, stderr }`, exactly Node's promisified execFile behind an
   * already-settled promise (the fs/promises stance, divergence 23).
   * Options are the exec-sync slice minus stdio (the async form always
   * captures both streams, no echo): encoding must spell utf8, cwd/env/
   * timeout lower, maxBuffer/windowsHide are accepted no-ops, killSignal
   * only as its SIGTERM default. Rejections carry Node's async messages
   * ("Command failed: <cmd>\n<stderr>" — the trailing newline is Node's —
   * and "spawn <file> ENOENT" with .code); Node's numeric `.code` on a
   * Command-failed rejection (the exit status) is NOT carried —
   * SEMANTICS.md divergence 50's stance. */
  export function lowerExecFileAsyncCall(L: Lowerer, expr: ts.CallExpression, loc: SrcLoc): IrExpr {
    if (expr.arguments.length < 1 || expr.arguments.length > 3 || expr.arguments.some(ts.isSpreadElement)) {
      L.noLowering(
        "the promisified execFile with this argument shape",
        expr,
        "the supported form is execFileAsync(file, args?, options?)",
      );
    }
    const optsNode = expr.arguments[2];
    // A literal beside the conditional env spread (which the reader cannot
    // take) whose encoding or killSignal the text does not prove: checked
    // before the call (S162 item 8).
    const g = new OptionGuards(L, optsNode !== undefined && ts.isObjectLiteralExpression(optsNode) && hasSpread(optsNode) &&
      !literalMembersProven(L, optsNode, ["encoding", "killSignal"]));
    const cmd = g.hold(L.lowerExprExpecting(expr.arguments[0]!, STRING));
    const argv = g.hold(L.lowerChildArgsArg(expr.arguments[1], loc));

    const bool = (v: boolean): IrExpr => ({ kind: "boolLit", value: v, type: BOOL, loc });
    const num = (v: number): IrExpr => ({ kind: "numLit", value: v, type: F64, loc });
    const emptyStr: IrExpr = { kind: "strLit", value: "", type: STRING, loc };
    const helper = execFileAsyncHelper(L, loc);
    const envRecT: IrType = { kind: "record", shapeId: helper.envShapeId };
    const envRec = (has: boolean, pairs: IrExpr): IrExpr => ({
      kind: "recordLit",
      fields: [
        { name: "has", value: bool(has) },
        { name: "pairs", value: pairs },
      ],
      type: envRecT,
      loc,
    });
    const emptyPairs = (): IrExpr => ({ kind: "arrayLit", elems: [], type: arrayOf(STRING), loc });
    let cwd: IrExpr = emptyStr;
    let env: IrExpr = envRec(false, emptyPairs());
    let timeout: IrExpr = num(0);
    // The WasmGC lanes: an options VALUE (a typed record, a spread with
    // overrides, a literal using members the literal checks below do not
    // take) is read at run time (child-options/exec-file-norm.ts), and
    // every call settles through child-options/exec-file-async.ts's
    // helper, so the rejection carries
    // Node's properties either way (SEMANTICS.md S134).
    if (optsNode && execFileOptionsAtRuntime(L, optsNode)) {
      const opts = lowerOptionsValue(L, optsNode, "the promisified execFile");
      return execFileAsyncValueCall(L, expr, cmd, argv, opts, optsNode, loc);
    }
    if (optsNode) {
      if (!ts.isObjectLiteralExpression(optsNode)) {
        L.noLowering(
          "the promisified execFile with a non-literal options argument",
          optsNode,
          "pass the options inline so each member can be checked",
        );
      }
      for (const p of optsNode.properties) {
        // The conditional-spread idiom carrying `env` — the portless
        // opensslAsync shape: `...(c ? { env: { ...process.env, ...extra
        // } } : {})` (either orientation). The condition evaluates ONCE
        // and picks between the has-env record (whose pairs build lazily
        // in that arm — tsc's narrowing of the condition holds there) and
        // the inherit-parent default, exactly the spread's semantics.
        if (ts.isSpreadAssignment(p)) {
          const cs = conditionalSpreadOf(p.expression);
          if (cs !== null && cs !== "unsupported" && cs.props.length === 1 &&
              cs.props[0]!.name.text === "env" && ts.isPropertyAssignment(cs.props[0]!)) {
            const cond = L.lowerCondition(cs.cond);
            const carried = envRec(true, L.recordToEnvPairs((cs.props[0] as ts.PropertyAssignment).initializer));
            const absent = envRec(false, emptyPairs());
            env = g.hold({
              kind: "ternary",
              cond,
              then: cs.whenTrue ? carried : absent,
              else_: cs.whenTrue ? absent : carried,
              type: envRecT,
              loc,
            });
            continue;
          }
          L.noLowering(
            "the promisified execFile with this options spread",
            p,
            "the one supported spread is the conditional `...(c ? { env: ... } : {})` (either orientation) — write other members inline",
          );
        }
        const m = optionMember(p);
        if (!m) {
          L.noLowering(
            "the promisified execFile with this options shape",
            p,
            "spreads and computed keys have no lowering — write each member inline",
          );
        }
        switch (m.name) {
          case "encoding": {
            const t = L.typeOf(m.value);
            if (!t.isStringLiteralType() || !isUtf8Spelling(t.value)) {
              L.noLowering(
                "the promisified execFile with a non-utf8 encoding",
                m.value,
                'outputs are captured as utf8 — pass { encoding: "utf8" } (Node\'s own default here)',
              );
            }
            g.guard(m.value, utf8Accepted(t.value), "a promisified execFile encoding");
            break;
          }
          case "cwd":
            cwd = g.hold(L.lowerExprExpecting(m.value, STRING));
            break;
          case "env":
            env = g.hold(envRec(true, L.recordToEnvPairs(m.value)));
            break;
          case "timeout":
            timeout = g.hold(L.lowerExprExpecting(m.value, F64));
            break;
          case "maxBuffer":
            L.lowerExpr(m.value); // accepted, not enforced (divergence 50)
            break;
          case "windowsHide":
            L.lowerExpr(m.value); // Node no-op on POSIX
            break;
          case "killSignal": {
            const t = L.typeOf(m.value);
            if (!t.isStringLiteralType() || t.value !== "SIGTERM") {
              L.noLowering(
                "the promisified execFile with a non-default killSignal",
                m.value,
                "only the SIGTERM default is implemented for the timeout kill",
              );
            }
            g.guard(m.value, ["SIGTERM"], "a promisified execFile killSignal");
            break;
          }
          default:
            L.noLowering(
              `the promisified execFile option '${m.name}'`,
              p,
              "encoding, cwd, env, timeout, and maxBuffer are the supported options",
            );
        }
      }
    }
    return g.wrap(execFileAsyncValueCall(L, expr, cmd, argv, execNormLiteral(L, cwd, env, helper.envShapeId, timeout, loc), expr, loc));
  }

  /** The WasmGC lanes' choice for an execSync/execFileSync options
   * argument: the run-time path for a non-literal (the native lanes keep
   * lowerExecSyncRuntimeOptions's one interned record), a literal with
   * a spread other than the conditional `env` one the literal path
   * takes, or a spread-free literal whose stdio, encoding, killSignal or
   * (execFileSync) shell the text does not prove, where the reader takes
   * the literal as the literal path lowers it (execSyncReaderTakes; S162
   * item 8: the reader reads the value held; elsewhere the literal path
   * checks it). */
  export function execSyncOptionsAtRuntime(L: Lowerer, node: ts.Expression, call: ts.CallExpression, shell: boolean): boolean {
    if (!ts.isObjectLiteralExpression(node)) return true;
    if (!hasSpread(node) && !literalMembersProven(L, node, execSyncTypedMembers(shell)) && execSyncReaderTakes(L, call, node)) return true;
    return node.properties.some((p) => {
      if (!ts.isSpreadAssignment(p)) return false;
      const cs = conditionalSpreadOf(p.expression);
      return !(cs !== null && cs !== "unsupported" && cs.props.length === 1 &&
        cs.props[0]!.name.text === "env" && ts.isPropertyAssignment(cs.props[0]!));
    });
  }

  /** The options members whose literal type the exec literal path reads. */
  export const execSyncTypedMembers = (shell: boolean): string[] =>
    shell ? ["stdio", "encoding", "killSignal"] : ["stdio", "encoding", "killSignal", "shell"];

  /** The WasmGC lanes' choice for a spawn options argument: the run-time
   * path for a non-literal (whose type is not an args array — the
   * two-argument `spawn(cmd, args)`), a literal with a spread other
   * than the conditional `detached` one the literal path takes, or a
   * spread-free literal whose stdio the text does not prove and whose
   * slots the reader takes (it has no piped slot; S162 item 8). */
  export function spawnOptionsAtRuntime(L: Lowerer, node: ts.Expression): boolean {
    if (!ts.isObjectLiteralExpression(node)) {
      const t = L.mapTypeOf(L.typeOf(node));
      return t !== null && t.kind !== "array";
    }
    if (!hasSpread(node) && !literalMembersProven(L, node, ["stdio"]) && !pipedStdio(L, node)) return true;
    return node.properties.some((p) => {
      if (!ts.isSpreadAssignment(p)) return false;
      const cs = conditionalSpreadOf(p.expression);
      return !(cs !== null && cs !== "unsupported" && cs.props.length === 1 &&
        cs.props[0]!.name.text === "detached" && ts.isPropertyAssignment(cs.props[0]!));
    });
  }

  /** Does a spawn options literal's stdio name "pipe" in its type (the
   * whole stdio, or a slot)? The reader stops at a piped slot. */
  function pipedStdio(L: Lowerer, node: ts.ObjectLiteralExpression): boolean {
    const piped = (e: ts.Expression): boolean => literalArgOf(L, e).value === "pipe";
    return node.properties.some((p) => {
      const m = optionMember(p);
      if (m === null || m.name !== "stdio") return false;
      return ts.isArrayLiteralExpression(m.value) ? m.value.elements.some(piped) : piped(m.value);
    });
  }

  /** The WasmGC lanes' choice for a promisified execFile options argument:
   * the run-time path unless it is an object literal whose members the
   * literal checks take as they stand (utf8 encoding, cwd, env, timeout,
   * maxBuffer, windowsHide, the SIGTERM killSignal, and the conditional
   * env spread), and the text proves its encoding and killSignal (S162
   * item 8: the reader reads the value held; beside the conditional
   * spread, which the reader cannot take, the literal path checks it). */
  function execFileOptionsAtRuntime(L: Lowerer, node: ts.Expression): boolean {
    if (!ts.isObjectLiteralExpression(node)) return true;
    if (!hasSpread(node) && !literalMembersProven(L, node, ["encoding", "killSignal"])) return true;
    for (const p of node.properties) {
      if (ts.isSpreadAssignment(p)) {
        const cs = conditionalSpreadOf(p.expression);
        if (cs !== null && cs !== "unsupported" && cs.props.length === 1 &&
            cs.props[0]!.name.text === "env" && ts.isPropertyAssignment(cs.props[0]!)) continue;
        return true;
      }
      const m = optionMember(p);
      if (!m) return true;
      const lit = L.typeOf(m.value);
      switch (m.name) {
        case "cwd":
          if (L.mapTypeOf(lit)?.kind === "string") continue;
          return true;
        case "env":
        case "timeout":
        case "maxBuffer":
        case "windowsHide":
          continue;
        case "encoding":
          if (lit.isStringLiteralType() && isUtf8Spelling(lit.value)) continue;
          return true;
        case "killSignal":
          if (lit.isStringLiteralType() && lit.value === "SIGTERM") continue;
          return true;
        default:
          return true;
      }
    }
    return false;
  }

/** The interned `%execFileAsync` helper behind promisified-execFile
   * calls: an ASYNC IR function (params: cmd, argv, cwd, hasEnv, envPairs,
   * timeoutMs) whose body runs the may-throw cp.execCapture libCall — the
   * async machinery turns a throw into the rejection, Node's promisified
   * behavior — and returns the `{ stdout, stderr }` record built from the
   * capture. One helper per program (the shape is fixed). */
  export function execFileAsyncHelper(L: Lowerer, loc: SrcLoc): { name: string; shapeId: string; envShapeId: string } {
    const shapeId = L.shapes.intern([
      { name: "stderr", type: STRING },
      { name: "stdout", type: STRING },
    ]);
    // The env choice travels as ONE {has, pairs} record so a conditional
    // env spread's condition evaluates exactly once at the call site (has
    // and pairs both derive from it).
    const envShapeId = L.shapes.intern([
      { name: "has", type: BOOL },
      { name: "pairs", type: arrayOf(STRING) },
    ]);
    const key = "execFileAsync";
    const existing = L.widthHelpers.get(key);
    if (existing) return { name: existing, shapeId, envShapeId };
    const name = `%execFileAsync.${L.widthHelpers.size}`;
    L.widthHelpers.set(key, name);
    const recT: IrType = { kind: "record", shapeId };
    const envRecT: IrType = { kind: "record", shapeId: envShapeId };
    const strArrT = arrayOf(STRING);
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const body: IrStmt[] = [
      {
        kind: "varDecl",
        localId: "r.0",
        init: {
          kind: "libCall",
          fn: "cp.execCapture",
          args: [
            ref("cmd.0", STRING),
            ref("argv.0", strArrT),
            ref("cwd.0", STRING),
            { kind: "recordGet", obj: ref("env.0", envRecT), shapeId: envShapeId, field: "has", type: BOOL, loc },
            { kind: "recordGet", obj: ref("env.0", envRecT), shapeId: envShapeId, field: "pairs", type: strArrT, loc },
            ref("timeout.0", F64),
          ],
          type: SPAWNRES_T,
          loc,
        },
        loc,
      },
      {
        kind: "return",
        value: {
          kind: "recordLit",
          fields: [
            { name: "stderr", value: { kind: "libCall", fn: "spawnRes.stderr", args: [ref("r.0", SPAWNRES_T)], type: STRING, loc } },
            { name: "stdout", value: { kind: "libCall", fn: "spawnRes.stdout", args: [ref("r.0", SPAWNRES_T)], type: STRING, loc } },
          ],
          type: recT,
          loc,
        },
        loc,
      },
    ];
    L.liftedFns.push({
      name,
      params: [
        { localId: "cmd.0", name: "cmd", type: STRING },
        { localId: "argv.0", name: "argv", type: strArrT },
        { localId: "cwd.0", name: "cwd", type: STRING },
        { localId: "env.0", name: "env", type: envRecT },
        { localId: "timeout.0", name: "timeout", type: F64 },
      ],
      returnType: recT,
      async: true,
      locals: [
        { id: "cmd.0", name: "cmd", type: STRING, mutable: false },
        { id: "argv.0", name: "argv", type: strArrT, mutable: false },
        { id: "cwd.0", name: "cwd", type: STRING, mutable: false },
        { id: "env.0", name: "env", type: envRecT, mutable: false },
        { id: "timeout.0", name: "timeout", type: F64, mutable: false },
        { id: "r.0", name: "r", type: SPAWNRES_T, mutable: false },
      ],
      body,
      loc,
    });
    return { name, shapeId, envShapeId };
  }

/** An `env` option object → the [k, v, ...] pairs array cp.execSync
   * consumes. The value must be a record (an index-signature ProcessEnv
   * snapshot — `{ ...process.env, X: y }` — or a plain string-map): its
   * string-typed fields and, for index-signature shapes, overflow entries
   * flatten in JS own-key order, undefined-armed values SKIPPED (Node
   * drops undefined env entries). Reuses the interned overflow-keys/read
   * machinery. */
  export function recordToEnvPairs(L: Lowerer, node: ts.Expression): IrExpr {
    const v = L.lowerExpr(node);
    if (v.type.kind !== "record") {
      L.noLowering(
        `an env option of '${L.fmt(v.type)}' values`,
        node,
        "pass a string-keyed object (spread process.env or build a Record<string, string>)",
      );
    }
    const helper = L.envToPairsHelper(v.type.shapeId, locOf(node));
    if (helper === null) {
      L.noLowering(
        `an env option of '${L.fmt(v.type)}' values`,
        node,
        "env fields must be strings (or string | undefined)",
      );
    }
    return { kind: "call", callee: helper, args: [v], type: arrayOf(STRING), loc: locOf(node) };
  }
