/* The provenance predicates: which world declared a symbol (the standard
 * library, @types/node), the lib fence's member chokepoint
 * (stdlibMemberFence), and the stdlib-global recognizers
 * (stdlibGlobalNameOf, isStdlibGlobal, stdlibGlobalAliasDecl, ...). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { RUNTIME_ERROR_CLASSES } from "../../../ir/nodes.js";
import { isNodeTypesPath, requireSpecOf } from "../../program.js";
import { everyLocalRef } from "../exprs/builtin-tokens.js";

/** The MEMBER chokepoint of the lib fence: called from the property-read
   * and method-call fallbacks after every lowering has passed. When the
   * accessed member is stdlib-declared, the use is standard-library surface
   * with no lowering — report SC2020 naming `<container>.<member>` (the
   * receiver's global name when it IS a stdlib global like Math or Promise,
   * its widened type text otherwise). Returns silently for non-stdlib
   * members so the caller's generic rejection applies. */
  export function stdlibMemberFence(L: Lowerer, access: ts.PropertyAccessExpression): void {
    const sym = L.checker.getSymbolAtLocation(access.name);
    if (!sym || !L.isStdlibSymbol(sym)) return;
    const member = access.name.text;
    const recv = access.expression;
    // A CHECKED-DYNAMIC receiver whose checker type is a concrete stdlib
    // class mapped to dyn (the http Agent handle): its members dispatch
    // at runtime through the dyn/handle machinery — the keyed-read claim
    // below this fence answers, member-or-refusal ladder, so no compile
    // fence belongs here.
    if (L.mapTypeOf(L.typeOf(recv))?.kind === "dyn") return;
    // Promise.allSettled's result records (types.ts maps the two lib
    // interfaces to data records): their keys read as record fields.
    if (
      (member === "status" || member === "value" || member === "reason") &&
      L.checker.declarationsOf(sym).some((d) => {
        const owner = d.parent;
        return owner !== undefined && ts.isInterfaceDeclaration(owner) &&
          (owner.name.text === "PromiseFulfilledResult" || owner.name.text === "PromiseRejectedResult");
      })
    ) {
      return;
    }
    // Name the container the way the source reads: the global's name when
    // the receiver IS a stdlib global (Math, process), the dotted path for
    // a member of one (process.stdout — its TYPE text would be the useless
    // 'WriteStream & { fd: 1; }'), the receiver's widened type text
    // otherwise.
    const globalPathOf = (e: ts.Expression): string | null => {
      if (ts.isIdentifier(e) && L.isStdlibSymbol(L.checker.getSymbolAtLocation(e))) {
        return e.text;
      }
      if (ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.expression)) {
        const base = globalPathOf(e.expression);
        if (base !== null) return `${base}.${e.name.text}`;
      }
      return null;
    };
    const container =
      globalPathOf(recv) ??
      L.checker.typeToString(L.checker.getBaseTypeOfLiteralType(L.typeOf(recv)));
    let hint: string | undefined;
    const recvIr = L.mapTypeOf(L.typeOf(recv));
    if (recvIr?.kind === "promise" && (member === "then" || member === "catch" || member === "finally")) {
      hint =
        "'await' is the supported way to chain (p.then(f) with one fulfillment handler, p.catch " +
        "with an INLINE handler, and p.finally(cb) compile) — try { await p } catch (e) is the general form";
    } else if (recvIr?.kind === "f64" && member === "toString") {
      hint = "radix-free conversion is a template literal away: `${x}`; toString(radix) runs under --dynamic";
    } else if (container === "Math" && (member === "min" || member === "max")) {
      hint =
        `Math.${member} lowers with any number of plain arguments or ONE number[] spread — ` +
        `mixed spread/positional lists don't: spread a single array (Math.${member}(...xs))`;
    } else if (
      (member === "index" || member === "input") &&
      recvIr !== null && recvIr !== undefined && L.isMatchSliceType(recvIr) &&
      (container === "RegExpExecArray" || container === "RegExpMatchArray")
    ) {
      hint =
        `'.${member}' reads Node's value on a variable assigned ONLY from direct re.exec(s) / ` +
        `s.match(re) calls (or null) and read in the function that assigns it — ` +
        `while ((m = re.exec(s)) !== null) { ... m.${member} ... }` +
        (member === "index" ? ", and on the const binding of a for-of over s.matchAll(re)" : "") +
        `; here ${L.companionRejectionReason(recv, member)}`;
    } else if (
      recvIr !== null && recvIr !== undefined && L.isMatchSliceType(recvIr) &&
      member === "groups" &&
      (container === "RegExpExecArray" || container === "RegExpMatchArray")
    ) {
      hint =
        "'.groups' lowers when the match's regex is STATICALLY known — a regex literal, or a " +
        "const initialized with one (the group-name table is built at compile time) — and the " +
        "result is a variable assigned only from direct exec/match calls over that one pattern, " +
        `read in the function that assigns it; here ${L.companionRejectionReason(recv, member)}`;
    } else if (recvIr?.kind === "array" && member === "flat") {
      hint =
        "flat has no lowering (flatMap does) — flatten into an accumulator instead: " +
        "for (const x of xs) for (const y of x) out.push(y)";
    } else if (
      recvIr?.kind === "object" &&
      RUNTIME_ERROR_CLASSES.has(recvIr.className) &&
      member === "stack"
    ) {
      hint =
        "stack traces are not captured (frames would need runtime bookkeeping); " +
        "name, message, and toString() are available";
    } else if (container === "process.stdin" || (container === "process" && member === "stdin")) {
      hint =
        "isTTY, destroy(), on/once of the data/end/error events, and " +
        "`for await (const chunk of process.stdin)` are the supported stdin surface " +
        '(or read everything at once: readFileSync(0, "utf8") from node:fs)';
    } else if (
      (container === "process" && (member === "stdout" || member === "stderr")) ||
      container === "process.stdout" ||
      container === "process.stderr"
    ) {
      // @types/node territory: the fallback declarations don't have these
      // members at all (a type error), so this fence only fires with the
      // project's real Node types adopted.
      hint =
        "console.log is the supported way to write a line to stdout; " +
        "the stdout/stderr stream objects have no lowering";
    } else if (container === "console") {
      hint =
        "console.log/info/debug (stdout) and console.error/warn (stderr) are the supported " +
        "console surface (arguments render with Node's console semantics: strings verbatim, " +
        "everything else through the static util.inspect)";
    } else if (member === "prototype") {
      hint =
        "prototype objects are not values here (method lookup is static) — call the method on an instance instead";
    } else if (
      recvIr?.kind === "func" &&
      (member === "call" || member === "apply" || member === "bind")
    ) {
      hint =
        "call the function directly — plain and arrow functions here never read `this`, so " +
        "f.call(thisArg, ...args) is f(...args), and bind's partial application is an arrow: (...rest) => f(a, ...rest)";
    } else if (
      recvIr?.kind === "string" &&
      (member === "match" || member === "matchAll" || member === "search")
    ) {
      hint =
        "the regex-LITERAL argument forms lower (s.match(/re/)); a string pattern constructs " +
        "a RegExp at runtime, which has no lowering";
    } else if (container === "ArrayBuffer" || container.startsWith("ArrayBuffer<")) {
      hint =
        "resize/transfer/maxByteLength need the buffer to exist as a runtime value, and no " +
        "free-standing ArrayBuffer value does — typed arrays own fixed-length storage " +
        "(new Uint8Array(n)); allocate a new view and copy instead";
    } else if (container === "SharedArrayBuffer" || container.startsWith("SharedArrayBuffer<")) {
      hint =
        "no shared-memory threads exist in a compiled program — Uint8Array is the byte storage " +
        "(a fixed-length allocation: grow has nothing to share it with)";
    } else if (
      container === "Intl" || container.startsWith("Intl.") ||
      ["NumberFormat", "DateTimeFormat", "DurationFormat", "PluralRules", "Collator", "Locale",
        "RelativeTimeFormat", "ListFormat", "Segmenter", "DisplayNames"].includes(container) ||
      member === "toLocaleString" || member === "toLocaleDateString" ||
      member === "toLocaleTimeString" || member === "toLocaleLowerCase" ||
      member === "toLocaleUpperCase"
    ) {
      hint =
        "locale- and ICU-backed behavior lives outside the static runtime (no locale data " +
        "beyond localeCompare's root collation) — what lowers: a.localeCompare(b), the composed " +
        'new Intl.NumberFormat("en-US").format(x) and x.toLocaleString("en-US") with default ' +
        "options; format with template literals, toFixed, and toString otherwise";
    } else if (container === "Object" && member === "assign") {
      hint =
        "spread instead: { ...a, ...b } builds the merged record; what lowers: the empty-target " +
        "literal-source shape (Object.assign({}, { ... }) IS the source literal) and merges INTO " +
        "an index-signature record whose value slot every source value enters — " +
        "other aliased targets are real mutation, and a function target (Object.assign(fn, { prop })) " +
        "is a function-with-properties value the model cannot represent: bind the property separately";
    }
    L.noLowering(`${container}.${member}`, access, hint, sym);
  }

/** True iff the accessed member is declared by the standard library —
   * the same technique as isConsoleLog: trust declarations, not names. */
  export function isStdlibMember(L: Lowerer, access: ts.PropertyAccessExpression): boolean {
    const direct = L.checker.getSymbolAtLocation(access.name);
    if (direct) return L.isStdlibSymbol(direct);
    // An IMPLICIT-ANY instance body (the checker sees an `any` receiver —
    // no member symbol resolves) or an ALIASED-TYPEOF narrow (the checker
    // sees the un-narrowed union — `val.length` on String|Number has no
    // property symbol): typeOf answers the bound/narrowed type — resolve
    // the member from it, the same provenance answer the checker would
    // give on a typed receiver (`path.startsWith` with path bound string
    // IS String.prototype.startsWith).
    if (L.implicitParamTypes !== null || L.aliasNarrowTypes.size > 0) {
      const viaType = L.checker.getPropertyOfType(L.typeOf(access.expression), access.name.text);
      return L.isStdlibSymbol(viaType ?? undefined);
    }
    return false;
  }

/** The provenance check the CHILD receiver lowerings use: a stdlib
   * member, OR a member the user's own child-shaped interface declares
   * (the NgrokChildProcess idiom — mapType's duck rule admits an
   * interface only when EVERY member names the lowered ChildProcess
   * surface, so accepting its members here cannot widen the surface;
   * the receiver-kind gate already proved the type maps to child). */
  export function isChildSurfaceMember(L: Lowerer, access: ts.PropertyAccessExpression): boolean {
    if (isStdlibMember(L, access)) return true;
    const sym = L.checker.getSymbolAtLocation(access.name);
    const decl = sym ? L.checker.declarationsOf(sym)[0] : undefined;
    const iface = decl?.parent;
    if (!decl || !iface || !ts.isInterfaceDeclaration(iface)) return false;
    if (L.isStdlibFile(decl.getSourceFile())) return false;
    return L.mapTypeOf(L.checker.getTypeAtLocation(iface.name))?.kind === "child";
  }

/** True iff some declaration of the symbol lives in the standard library
   * (shipped ambient or default lib — the provenance half of every
   * supported-surface check). `some`, not `[0]`: divergence overrides merge
   * with lib interfaces, so a member can carry declarations from both. A
   * user's own declaration is in neither, so shadowing never matches. */
  export function isStdlibSymbol(L: Lowerer, symbol: ts.Symbol | undefined): boolean {
    if (!symbol) return false;
    const decls = L.checker.declarationsOf(symbol);
    // A script-scope USER function or variable of a global's name merges
    // with the lib declaration but replaces its VALUE (`function
    // structuredClone(x) {...}` is what a call reaches): not the stdlib's.
    // Ambient declarations (`declare function parseInt(...)`, a bodiless
    // overload, `declare const`) only describe the global and keep it.
    if (decls.some((d) =>
      ((ts.isFunctionDeclaration(d) && d.body !== undefined) || (ts.isVariableDeclaration(d) && d.initializer !== undefined)) &&
      !d.getSourceFile().isDeclarationFile && !L.isStdlibFile(d.getSourceFile()))) {
      return false;
    }
    return decls.some((d) => L.isStdlibFile(d.getSourceFile()));
  }

/** The canonical stdlib-global name `expr` denotes, or null. Three
   * spellings reach the same global (Node's own aliasing):
   *   - the bare identifier (`process`), name + provenance checked;
   *   - the `global` identifier — Node's alias of globalThis — and
   *     `globalThis` itself both canonicalize to "globalThis";
   *   - a property read off globalThis (`globalThis.process`,
   *     `global.process`) — `declare var` globals ARE properties of
   *     `typeof globalThis`, same symbol either way;
   *   - a local alias binding (`const process = globalThis.process`, the
   *     tamper-guard prologue) registered in stdlibGlobalAliases. */
  export function stdlibGlobalNameOf(L: Lowerer, expr: ts.Expression): string | null {
    if (ts.isParenthesizedExpression(expr)) return stdlibGlobalNameOf(L, expr.expression);
    if (ts.isIdentifier(expr)) {
      // `globalThis` itself: a reserved intrinsic — tsc rejects user
      // bindings of the name, and its special symbol carries no ordinary
      // declarations for the provenance check to see.
      if (expr.text === "globalThis") return "globalThis";
      const symbol = L.checker.getSymbolAtLocation(expr);
      if (!symbol) return null;
      const alias = L.stdlibGlobalAliases.get(symbol);
      if (alias !== undefined) return alias;
      // An IMPORTED binding of a builtin module's re-exported global
      // (`import { Buffer } from "node:buffer"` — Node's module spelling
      // of the same object) resolves through the alias to the fallback
      // file's own export, so provenance and name check out exactly like
      // the bare-global spelling. A user module re-exporting its own
      // `Buffer` resolves to a user-file declaration and still misses.
      const resolved = symbol.flags & ts.SymbolFlags.Alias ? L.checker.getAliasedSymbol(symbol) : symbol;
      if (!L.isStdlibSymbol(resolved)) return null;
      return resolved.name === "global" ? "globalThis" : resolved.name;
    }
    if (ts.isPropertyAccessExpression(expr) && !expr.questionDotToken) {
      if (stdlibGlobalNameOf(L, expr.expression) !== "globalThis") return null;
      const symbol = L.checker.getSymbolAtLocation(expr.name);
      if (!symbol || !L.isStdlibSymbol(symbol)) return null;
      return symbol.name === "global" ? "globalThis" : symbol.name;
    }
    return null;
  }

/** True iff `expr` denotes THE standard-library global `name` — name AND
   * provenance, because neither alone suffices: several globals share
   * member names (Math.log must never lower as console.log), and a user
   * binding shadowing a global's name has a different, non-stdlib symbol.
   * All of stdlibGlobalNameOf's spellings answer (globalThis.process is
   * process; `const process = globalThis.process` aliases through). */
  export function isStdlibGlobal(L: Lowerer, expr: ts.Expression, name: string): boolean {
    return stdlibGlobalNameOf(L, expr) === name;
  }

/** The member name of a `<global>.<member>` access whose receiver is THE
   * standard-library global `name` (console, JSON, process, Math). Null for
   * anything else, so property-lowering chains keep trying other
   * receivers. */
  export function stdlibGlobalMember(L: Lowerer, access: ts.PropertyAccessExpression, name: string): string | null {
    if (access.questionDotToken) return null;
    return L.isStdlibGlobal(access.expression, name) ? access.name.text : null;
  }

/** `const process = globalThis.process` (and any `const x = <stdlib
   * global>` snapshot — the suite harness's tamper-guard prologue): the
   * binding is pure alias plumbing. Nothing in a compiled program can
   * reassign a stdlib global, so the snapshot IS the global: the symbol
   * registers in stdlibGlobalAliases (every receiver check resolves
   * through it — see stdlibGlobalNameOf) and the declaration emits
   * nothing. Only the globals with lowered member surfaces alias this
   * way; aliasing, say, `Math` would change nothing (its members lower
   * by receiver too). Returns true when recognized. */
  export function stdlibGlobalAliasDecl(L: Lowerer, nameNode: ts.Node, init: ts.Expression | undefined): boolean {
    if (!init || !ts.isIdentifier(nameNode)) return false;
    // `const process = require('node:process')`: Node's process MODULE is
    // the global process object (module.exports === globalThis.process),
    // so the binding aliases the global exactly like `const process =
    // globalThis.process`. Preflight admits exactly this shape
    // (processModuleAliasRequire7); commander's lib/command.js opens with
    // it.
    // `process || {}` / `globalThis ?? {}` (picocolors opens with `let p =
    // process || {}`): the global is an object, always truthy and never
    // nullish, so the right side never evaluates and the value IS the
    // global.
    let source = init;
    while (ts.isParenthesizedExpression(source)) source = source.expression;
    if (
      ts.isBinaryExpression(source) &&
      (source.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
        source.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
    ) {
      let left = source.left;
      while (ts.isParenthesizedExpression(left)) left = left.expression;
      const leftName = stdlibGlobalNameOf(L, left);
      if (leftName === "process" || leftName === "globalThis") source = left;
    }
    const requireSpec = requireSpecOf(source);
    const name =
      requireSpec === "process" || requireSpec === "node:process"
        ? "process"
        : stdlibGlobalNameOf(L, source);
    if (name === null) return false;
    // Only alias OBJECT-shaped globals whose members lower by receiver
    // identity (process, console, globalThis itself, and perf_hooks'
    // performance — the mockable-clock idiom snapshots it). Function-valued
    // globals (setTimeout) taken as values are a different story — the
    // ordinary value paths (and their fences) apply.
    if (name !== "process" && name !== "console" && name !== "globalThis" && name !== "performance") return false;
    const symbol = L.checker.getSymbolAtLocation(nameNode);
    if (!symbol) return false;
    L.stdlibGlobalAliases.set(symbol, name);
    return true;
  }

/** A `let`/`var` binding the program never writes after its
   * initializer (no assignment, compound assignment, ++/--, or for-in/of
   * target names it): its value is its initializer's for its whole life,
   * so a stdlib-global snapshot through it is alias plumbing like a
   * const's. */
  export function bindingNeverWritten(L: Pick<Lowerer, "checker">, nameNode: ts.Node): boolean {
    if (!ts.isIdentifier(nameNode)) return false;
    return everyLocalRef(L, nameNode, (ref) => {
      let n: ts.Node = ref;
      while (ts.isParenthesizedExpression(n.parent)) n = n.parent;
      const p = n.parent;
      if (ts.isBinaryExpression(p) && p.left === n && p.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && p.operatorToken.kind <= ts.SyntaxKind.LastAssignment) return false;
      if ((ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p)) &&
        (p.operator === ts.SyntaxKind.PlusPlusToken || p.operator === ts.SyntaxKind.MinusMinusToken)) return false;
      if ((ts.isForOfStatement(p) || ts.isForInStatement(p)) && p.initializer === n) return false;
      if (ts.isShorthandPropertyAssignment(p) || ts.isArrayLiteralExpression(p)) {
        // a destructuring-assignment target (`({ p } = o)`, `[p] = a`)
        let up: ts.Node = p;
        while (ts.isObjectLiteralExpression(up.parent) || ts.isArrayLiteralExpression(up.parent) || ts.isPropertyAssignment(up.parent) || ts.isShorthandPropertyAssignment(up.parent)) up = up.parent;
        const b = up.parent;
        if (ts.isBinaryExpression(b) && b.left === up && b.operatorToken.kind === ts.SyntaxKind.EqualsToken) return false;
      }
      return true;
    });
  }

/** True iff the symbol is declared ONLY by the adopted @types/node
   * surface (no es-lib or shipped-ambient declaration merges in) — chooses
   * the SC2020 fence's wording: "typed by @types/node", not "standard
   * library". */
  export function nodeTypesOnlySymbol(L: Lowerer, sym: ts.Symbol | null | undefined): boolean {
    const decls = sym ? L.checker.declarationsOf(sym) : undefined;
    if (!decls || decls.length === 0) return false;
    let viaNode = false;
    for (const d of decls) {
      const sf = d.getSourceFile();
      if (sf.isDeclarationFile && isNodeTypesPath(sf.fileName)) viaNode = true;
      else if (L.isStdlibFile(sf)) return false;
    }
    return viaNode;
  }
