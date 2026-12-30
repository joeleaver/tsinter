/* Regex and string methods, and localeCompare. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, DYN, F64, IrExpr, IrType, STRING, arrayOf, isUnitType, typeEquals } from "../../../ir/nodes.js";
import { STR_METHODS } from "../surfaces/methods.js";
import { bindOnce } from "../exprs/operands.js";
import { heldFirst } from "../exprs/operand-hold.js";
import {
  undefTextSubject,
  boolToNumber,
  isGlobalUndefined,
  isUndefExpr,
  mayHoldSlotUndef,
  undefinedAsAbsent,
  undefinedAsText,
} from "../exprs/undef-values.js";
import { lowerMemberRecv } from "../exprs/undef-guards.js";
import { presentRecv } from "../exprs/present.js";
import { isRequireMainFilename } from "../exprs/module-reads.js";
import { lowerReplaceCall } from "../regex/replace.js";
import { locOf } from "../../program.js";
import { own } from "../own.js";
import { withMatchExtras } from "../regex/match-extras.js";

/** Regex method calls, both directions: `re.test(s)` on a regex receiver,
   * and `s.replace(re, tpl)` / `s.replaceAll(re, tpl)` / `s.split(re)` on a
   * string receiver whose FIRST ARGUMENT is a regex (the string-pattern
   * overloads keep their island lowering — the argument's mapped type is
   * what routes here, before lowerIslandMethodCall can claim the name).
   * Null when neither shape matches. */
  export function lowerRegexMethodCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,
    dynReceiver?: () => IrExpr,): IrExpr | null {
    // chainBlocked, not a raw token test: an optional-chain re-dispatch
    // (`rawName?.match(re)` — the receiver reads back chain-narrowed)
    // rides the same lowering as the plain spelling.
    if (L.chainBlocked(access, call)) return null;
    // A validated dyn receiver (lowerStringMethodCall's story) is a STRING
    // by construction — the symbol gate doesn't apply to `any` receivers.
    if (dynReceiver === undefined && !L.isStdlibMember(access)) return null;
    const name = access.name.text;
    const receiverKind = dynReceiver ? "string" : L.mapTypeOf(L.typeOf(access.expression))?.kind;
    const lowerReceiver = (): IrExpr => (dynReceiver ? dynReceiver() : lowerMemberRecv(L, access));
    const loc = locOf(call);
    if (receiverKind === "regex" && name === "test") {
      // RegExp.prototype.test — stateful on a global or sticky regex
      // (board #301: lastIndex is modelled on every lane).
      const receiver = presentRecv(L, access, lowerMemberRecv(L, access));
      // GH #104 (SEMANTICS.md S119): the subject's ToString — a slot
      // holding undefined is searched as the text "undefined".
      const args = call.arguments.map((a) => L.lowerExpr(a));
      // GH #252: a dynamic subject (an `any` holding undefined, null, a
      // number…) is ToString'd as Node does — the bare dyn ToString — never
      // handed over as a string slot (whose undefined the matcher read as a
      // null string: an unnamed trap).
      if (args.length === 1 && (args[0]!.type.kind === "jsval" || args[0]!.type.kind === "dyn")) {
        const a0 = args[0]!;
        const d: IrExpr = a0.type.kind === "jsval" ? { kind: "dynFromJsval", value: a0, type: DYN, loc: a0.loc } : a0;
        args[0] = { kind: "toString", operand: d, type: STRING, loc: a0.loc };
      }
      if (args.length !== 1) return { kind: "regexIntrinsic", method: "test", receiver, args, type: BOOL, loc };
      return undefTextSubject(L, receiver, args[0]!, loc, (r, s) => ({ kind: "regexIntrinsic", method: "test", receiver: r, args: [s], type: BOOL, loc }));
    }
    // `re.exec(s)`: RegExpBuiltinExec's honest `string[] | null` row
    // ([whole, ...captures]; a nonparticipating capture is Node's
    // undefined on the WasmGC lanes, "" on c/llvm — S064), reading
    // and writing lastIndex on a global or sticky regex (board #301). A
    // result bound to a local keeps its `.index`/`.input` in hidden
    // companions (regex/exec-companion.ts execCompanionFor).
    if (receiverKind === "regex" && name === "exec") {
      if (call.arguments.length !== 1) return null; // exec takes exactly the subject
      const companion = L.execCompanionFor(call);
      const re = presentRecv(L, access, lowerMemberRecv(L, access));
      const subject = L.lowerExprExpecting(call.arguments[0]!, STRING);
      const resultT: IrType = { kind: "union", unionId: L.unions.intern([arrayOf(STRING), { kind: "nullT" }]) };
      if (companion) {
        return undefTextSubject(L, re, subject, loc, (r, s) => withMatchExtras(L, { kind: "regexIntrinsic", method: "execInto", receiver: r, args: [companion.subject(s), companion.pos()], type: resultT, loc }));
      }
      return undefTextSubject(L, re, subject, loc, (r, s) => withMatchExtras(L, { kind: "regexIntrinsic", method: "exec", receiver: r, args: [s], type: resultT, loc }));
    }
    // `s.match(re)` for non-g/y regexes: Node's exec-shaped result reduced
    // to the honest slice — the `string[] | null` union holding
    // [whole match, ...captures] or the null arm. The g-flag match returns
    // EVERY match (a different shape) and /y is stateful — both fence at
    // compile time on literal arguments (values reaching the runtime with
    // those flags abort, the test() stance). `.index`/`.input` reads on
    // the result fence per member (array-typed value); `.groups` reads
    // desugar at their access sites when the regex is statically known
    // (lowerMatchGroupsRead).
    // `s.match(re)` also claims a NULLABLE string receiver (string + unit
    // arms — `process.versions.openssl.match(...)`, the Dict<string>
    // member the node suite's crypto helper reads): the checked
    // extraction narrows to the string arm and a unit value throws the
    // catchable TypeError at the read, where Node's own member read
    // throws — tsc only admits the spelling in JS sources.
    const nullableStringRecv =
      receiverKind === "union" &&
      name === "match" &&
      (() => {
        const t = L.mapTypeOf(L.typeOf(access.expression));
        if (t?.kind !== "union") return false;
        const arms = L.unions.get(t.unionId)?.arms ?? [];
        return arms.some((a) => a.kind === "string") && arms.every((a) => a.kind === "string" || isUnitType(a));
      })();
    if ((receiverKind === "string" || nullableStringRecv) && name === "match") {
      const arg0 = call.arguments[0];
      if (!arg0 || L.mapTypeOf(L.typeOf(arg0))?.kind !== "regex") return null; // string-pattern match: the SC2020 fence
      if (call.arguments.length !== 1) return null;
      // Board #301: a g/y regex is stateful now on every lane — the g
      // form answers every whole match (the same `string[] | null`
      // shape), /y reads and writes lastIndex.
      const companion = L.execCompanionFor(call);
      const receiver = nullableStringRecv ? L.lowerExprExpecting(access.expression, STRING) : lowerReceiver();
      const re = L.lowerExpr(arg0);
      // RegExpMatchArray | null maps to the string[] | null union by
      // itself; intern it directly when the checker's spelling doesn't —
      // or when it maps to something WIDER (an optional-chain call node
      // types `s?.match(re)` with the chain's `| undefined`; the intrinsic
      // itself answers string[] | null, and the chain wrapper widens).
      const exactT: IrType = { kind: "union", unionId: L.unions.intern([arrayOf(STRING), { kind: "nullT" }]) };
      const mapped = L.mapTypeOf(L.typeOf(call));
      const resultT: IrType = mapped && typeEquals(mapped, exactT) ? mapped : exactT;
      if (companion) {
        return withMatchExtras(L, { kind: "regexIntrinsic", method: "matchInto", receiver: companion.subject(receiver), args: [re, companion.pos()], type: resultT, loc });
      }
      return withMatchExtras(L, { kind: "regexIntrinsic", method: "match", receiver, args: [re], type: resultT, loc });
    }
    // `s.matchAll(re)` — the every-match iterator drained EAGERLY into a
    // string[][] (one honest match slice per row — match's rule). Lazy vs
    // eager is unobservable here: strings are immutable, and the spec
    // clones the regex at the call, so nothing can perturb the drain. The
    // eager array IS what the two lowered consumers see anyway (the
    // immediate [...spread] and the for-of walk); a stored iterator's
    // .next() fences as an array member like any other. Non-global
    // regexes throw Node's exact TypeError at runtime, catchably
    // (replaceAll's stance).
    if (receiverKind === "string" && name === "matchAll") {
      const arg0 = call.arguments[0];
      if (!arg0 || L.mapTypeOf(L.typeOf(arg0))?.kind !== "regex") return null; // string-pattern form: the SC2020 fence
      if (call.arguments.length !== 1) return null;
      const receiver = lowerReceiver();
      const re = L.lowerExpr(arg0);
      return withMatchExtras(L, {
        kind: "regexIntrinsic",
        method: "matchAll",
        receiver,
        args: [re],
        type: arrayOf(arrayOf(STRING)),
        loc,
      });
    }
    // `s.search(re)` — the first match's UTF-16 index, or -1. No g/y fence
    // (unlike test/match): Symbol.search neither reads nor writes lastIndex
    // — a fresh exec from position 0, so /g is irrelevant and /y anchors at
    // 0, exactly Node. Never throws.
    if (receiverKind === "string" && name === "search") {
      const arg0 = call.arguments[0];
      if (!arg0 || L.mapTypeOf(L.typeOf(arg0))?.kind !== "regex") return null; // string-pattern form: the SC2020 fence
      if (call.arguments.length !== 1) return null;
      const receiver = lowerReceiver();
      const re = L.lowerExpr(arg0);
      return { kind: "regexIntrinsic", method: "search", receiver, args: [re], type: F64, loc };
    }
    if (
      receiverKind === "string" &&
      (name === "replace" || name === "replaceAll" || name === "split")
    ) {
      // Board #301: function replacers (either pattern kind) and the
      // string-pattern template forms — regex/replace.ts.
      if (name !== "split" && dynReceiver === undefined) {
        const r = lowerReplaceCall(L, call, access, lowerReceiver);
        if (r !== null) return r;
      }
      const arg0 = call.arguments[0];
      if (!arg0 || L.mapTypeOf(L.typeOf(arg0))?.kind !== "regex") return null;
      if (name === "split" && call.arguments.length === 2) {
        // split(re, limit): the RAW limit — the runtime applies ToUint32,
        // and V8's split path depends on the raw value (a non-negative Smi
        // stays on its fast path); an undefined limit is the no-limit form.
        const receiver = lowerReceiver();
        const re = L.lowerExpr(arg0);
        const limNode = call.arguments[1]!;
        const lim = L.lowerExpr(limNode);
        if (lim.kind === "unitLit" && lim.unit === "undefined") {
          return { kind: "regexIntrinsic", method: "split", receiver, args: [re], type: arrayOf(STRING), loc };
        }
        if (lim.type.kind !== "f64") L.unsupported("SC1120", limNode, "'.split()' with a non-number limit");
        return { kind: "regexIntrinsic", method: "splitLimit", receiver, args: [re, lim], type: arrayOf(STRING), loc };
      }
      if (name === "split" && call.arguments.length !== 1) {
        L.unsupported("SC1120", call, "'.split()' with this many arguments");
      }
      const receiver = lowerReceiver();
      // GH #104 (SEMANTICS.md S119): a replacement holding undefined is
      // the text "undefined" (ToString).
      const args = call.arguments.map((a, i) => (i === 1 ? undefinedAsText(L.lowerExpr(a), loc) : L.lowerExpr(a)));
      if (name !== "split" && args[1]?.type.kind !== "string") {
        L.unsupported(
          "SC1120",
          call.arguments[1] ?? call,
          "a replacement value of this type (pass a string template or a function)",
        );
      }
      return {
        kind: "regexIntrinsic",
        method: name,
        receiver,
        args,
        type: name === "split" ? arrayOf(STRING) : STRING,
        loc,
      };
    }
    return null;
  }

/** `s.slice(1, 4)` and friends → strIntrinsic. Null when this isn't an
   * ambient string method call (caller keeps its generic rejection). Missing
   * optional arguments are omitted from `args` — the backend fills the
   * documented defaults; the IR never encodes them (Infinity isn't
   * JSON-safe). tsc has already checked arity and argument types against
   * ambient/scriptc.d.ts. */
  export function lowerStringMethodCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,
    dynReceiver?: () => IrExpr,): IrExpr | null {
    if (L.chainBlocked(access, call)) return null;
    if (dynReceiver === undefined && access.name.text === "localeCompare") return lowerLocaleCompareCall(L, call, access);
    if (dynReceiver === undefined && access.name.text === "at" && call.arguments.length === 1 &&
        L.mapTypeOf(L.typeOf(access.expression))?.kind === "string" && L.isStdlibMember(access)) {
      // `s.at(i)` on the WasmGC lanes (Unit U, S119): the relative index
      // reads through charAt, out of range is `undefined`; NaN is charAt's
      // own 0.
      const loc = locOf(call);
      const idx = L.lowerExpr(call.arguments[0]!);
      if (idx.type.kind === "f64") {
        return heldFirst(L, lowerMemberRecv(L, access), [idx], "%string", loc, (recv) =>
          bindOnce(L, { kind: "libCall", fn: "math.trunc", args: [idx], type: F64, loc }, loc, (t) => {
            const len: IrExpr = { kind: "strIntrinsic", method: "length", receiver: recv, args: [], type: F64, loc };
            const k: IrExpr = {
              kind: "ternary",
              cond: { kind: "bin", op: "<", left: t, right: { kind: "numLit", value: 0, type: F64, loc }, type: BOOL, loc },
              then: { kind: "bin", op: "+", left: len, right: t, type: F64, loc },
              else_: t,
              type: F64,
              loc,
            };
            return { kind: "strIntrinsic", method: "charAt", receiver: recv, args: [k], undefOob: "at", type: STRING, loc };
          }),
        );
      }
    }
    const entry = own(STR_METHODS, access.name.text);
    if (!entry) return null;
    // A validated dyn receiver (`pkg.name.replace(...)` on a JSON.parse
    // value) arrives pre-extracted through `dynReceiver`; its checker type
    // is `any`, so the type/symbol gates don't apply — the dyn value's
    // methods can only BE the string intrinsics.
    if (dynReceiver === undefined) {
      const receiverIr = L.mapTypeOf(L.typeOf(access.expression));
      // `require.main?.filename.startsWith(...)`: the checker types the
      // receiver `string | undefined` (the chain's short-circuit arm), but
      // the entry-module fold lowers it to a compile-time STRING — the
      // suite harness's skip() shape. Everything else keeps the strict
      // string gate.
      if (receiverIr?.kind !== "string" && !isRequireMainFilename(L, access.expression)) return null;
      if (!L.isStdlibMember(access)) return null;
    }
    // The lib declares optional parameters beyond the lowered forms
    // (includes/startsWith/endsWith take a position); fence the unlowered
    // arities instead of passing arguments the runtime doesn't take.
    if (call.arguments.length < entry.minArgs || call.arguments.length > entry.maxArgs) {
      L.noLowering(
        `.${access.name.text} with ${call.arguments.length} argument${call.arguments.length === 1 ? "" : "s"} on strings`,
        call,
      );
    }
    const receiver = dynReceiver ? dynReceiver() : lowerMemberRecv(L, access);
    const args = call.arguments.map((a) => L.lowerExpr(a));
    if (entry.method === "repeat") {
      // JS's ToNumber of the count (a JavaScript source can pass anything).
      const a = args[0]!;
      const aloc = locOf(call);
      if (a.type.kind === "string") args[0] = { kind: "libCall", fn: "num.fromString", args: [undefinedAsText(a, aloc)], type: F64, loc: aloc };
      else if (a.type.kind === "bool") args[0] = boolToNumber(L, a, aloc);
      else if (a.type.kind === "dyn") args[0] = { kind: "libCall", fn: "dyn.toNumber", args: [a], type: F64, loc: aloc };
    }
    // split's separator must BE a string here (a regex argument was
    // claimed by lowerRegexMethodCall before this path) — the lib's
    // `string | RegExp` union has no lowering as a VALUE.
    if (entry.method === "split" && args[0]!.type.kind !== "string") {
      L.unsupported(
        "SC1090",
        call.arguments[0]!,
        `'.split()' on a '${L.fmt(args[0]!.type)}' separator (pass a string, or a regex literal)`,
      );
    }
    // padStart/padEnd with the fill omitted: Node pads with " " — the
    // same call with the default made explicit.
    if ((entry.method === "padStart" || entry.method === "padEnd") && args.length === 1) {
      args.push({ kind: "strLit", value: " ", type: STRING, loc: locOf(call) });
    }
    // Unit U (SEMANTICS.md S119): an argument holding its slot's
    // undefined — an optional one is ABSENT (slice/substring's end runs
    // to the end, the pad fill is " "), a search string is ToString'd
    // ("undefined"), and split(undefined) answers [s].
    const sloc = locOf(call);
    const m = entry.method;
    args.forEach((a, i) => {
      if (i === 1 && (m === "slice" || m === "substring")) {
        args[i] = undefinedAsAbsent(L, a, { kind: "numLit", value: Infinity, type: F64, loc: sloc });
      } else if (i === 1 && (m === "padStart" || m === "padEnd")) {
        args[i] = undefinedAsAbsent(L, a, { kind: "strLit", value: " ", type: STRING, loc: sloc });
      } else if (a.type.kind === "string" && m !== "split") {
        args[i] = undefinedAsText(a, sloc);
      }
    });
    if (m === "split" && mayHoldSlotUndef(args[0]!)) {
      const sep = args[0]!;
      return heldFirst(L, receiver, [sep], "%string", sloc, (recv) =>
        bindOnce(L, sep, sloc, (sp) => ({
          kind: "ternary",
          cond: isUndefExpr(sp, false, sloc),
          then: { kind: "arrayLit", elems: [recv], type: arrayOf(STRING), loc: sloc },
          else_: { kind: "strIntrinsic", method: "split", receiver: recv, args: [sp], type: entry.result, loc: sloc },
          type: entry.result,
          loc: sloc,
        })),
      );
    }
    return {
      kind: "strIntrinsic",
      method: entry.method,
      receiver,
      args,
      type: entry.result,
      loc: locOf(call),
    };
  }

/** `a.localeCompare(b)` -> strIntrinsic "localeCompare": -1/0/1 by ICU's
   * root collation, what Node answers with no locale (SEMANTICS.md S120;
   * the WasmGC lanes collate every string, the c and llvm lanes ASCII).
   * The locales argument may be absent, `undefined`, or a literal whose
   * collation Node resolves to root's exactly (LOCALE_COMPARE_ROOT_LOCALES,
   * checked over every code point by test/wasm-collation.test.ts); the
   * options argument may be absent or `undefined`. Any other locale, a
   * locale known only at run time, and every options bag are refused by
   * name. Null when the receiver isn't a stdlib string (caller keeps its
   * generic rejection). */
  function lowerLocaleCompareCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    const receiverIr = L.mapTypeOf(L.typeOf(access.expression));
    if (receiverIr?.kind !== "string") return null;
    if (!L.isStdlibMember(access)) return null;
    const loc = locOf(call);
    const isUndefinedLiteral = (a: ts.Expression): boolean =>
      isGlobalUndefined(L, a) ||
      (a.kind === ts.SyntaxKind.VoidExpression && ts.isNumericLiteral((a as ts.VoidExpression).expression));
    const [, locales, options] = call.arguments;
    if (call.arguments.length === 0 || call.arguments.length > 3) {
      L.noLowering(`.localeCompare with ${call.arguments.length} arguments`, call, "pass the comparison string");
    }
    const spread = call.arguments.find((a) => ts.isSpreadElement(a));
    if (spread !== undefined) L.noLowering(".localeCompare with a spread argument", spread, "pass the arguments directly");
    let constRead: ts.Identifier | null = null;
    /* A string literal, or a `const` bound to one (folded). */
    const literalText = (e: ts.Expression): string | null => {
      if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return e.text;
      if (!ts.isIdentifier(e)) return null;
      const sym = L.checker.getSymbolAtLocation(e);
      const decls = sym ? L.checker.declarationsOf(sym) : [];
      const d = decls.length === 1 ? decls[0]! : null;
      if (d === null || !ts.isVariableDeclaration(d) || d.initializer === undefined || d.type !== undefined) return null;
      if (!ts.isVariableDeclarationList(d.parent) || (d.parent.flags & ts.NodeFlags.Const) === 0) return null;
      const init = d.initializer;
      if (!ts.isStringLiteral(init) && !ts.isNoSubstitutionTemplateLiteral(init)) return null;
      constRead = e; // still read at its turn: a read in the binding's TDZ throws as in Node
      return init.text;
    };
    /* The locale a tag names as Intl canonicalizes it ("EN-us" is "en-US"),
     * or null for a malformed tag (Node throws its RangeError there). */
    const canonical = (tag: string): string | null => {
      try {
        return Intl.getCanonicalLocales(tag)[0] ?? null;
      } catch {
        return null;
      }
    };
    if (locales !== undefined && !isUndefinedLiteral(locales)) {
      // [] is the default locale; [tag] is tag (ECMA-402 CanonicalizeLocaleList)
      let lit: string | null = null;
      let ok = false;
      if (ts.isArrayLiteralExpression(locales)) {
        if (locales.elements.length === 0) ok = true;
        else if (locales.elements.length === 1) lit = literalText(locales.elements[0]!);
      } else lit = literalText(locales);
      if (lit !== null) {
        const c = canonical(lit);
        ok = c !== null && LOCALE_COMPARE_ROOT_LOCALES.has(c);
      }
      if (!ok) {
        L.noLowering(
          lit === null
            ? ".localeCompare with a locales argument other than a string literal, a const bound to one, or a list of at most one of those"
            : `.localeCompare with locale '${lit}'`,
          locales,
          "only ICU's root collation is built in — localeCompare(other), or a locale whose collation is root's (" +
            [...LOCALE_COMPARE_ROOT_LOCALES].map((l) => `'${l}'`).join(", ") +
            "); other locales tailor the order (SEMANTICS.md S120)",
        );
      }
    }
    // `{ sensitivity: "base" }` (a literal bag with exactly that member, the
    // locales argument given): ICU's primary strength over the same root
    // collation (paperclip's catalog sort), on the WasmGC lanes.
    let primary = false;
    if (
      options !== undefined && L.sharedDynamic && locales !== undefined && !isUndefinedLiteral(locales) &&
      ts.isObjectLiteralExpression(options) && options.properties.length === 1
    ) {
      const p = options.properties[0]!;
      primary = ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) &&
        p.name.text === "sensitivity" && ts.isStringLiteral(p.initializer) && p.initializer.text === "base";
    }
    if (options !== undefined && !isUndefinedLiteral(options) && !primary) {
      L.noLowering(
        ".localeCompare with an options argument",
        options,
        "only the default collation is built in (tertiary strength, punctuation and case significant, no numeric or caseFirst ordering) — SEMANTICS.md S120",
      );
    }
    const receiver = lowerMemberRecv(L, access);
    let arg = L.lowerExpr(call.arguments[0]!);
    if (arg.type.kind !== "string") L.badType(call.arguments[0]!, L.typeOf(call.arguments[0]!));
    // Unit U (SEMANTICS.md S119): an argument holding its slot's undefined
    // is ToString'd, as Node does ("undefined").
    arg = undefinedAsText(arg, loc);
    if (constRead === null) return { kind: "strIntrinsic", method: primary ? "localeCompareBase" : "localeCompare", receiver, args: [arg], type: F64, loc };
    // a folded const locale: receiver, argument, then the const's own read,
    // in Node's order
    const r = L.declareHiddenLocal("%lcRecv", receiver.type);
    const a = L.declareHiddenLocal("%lcArg", arg.type);
    return {
      kind: "seqExpr",
      stmts: [
        { kind: "varDecl", localId: r.id, init: receiver, loc },
        { kind: "varDecl", localId: a.id, init: arg, loc },
        { kind: "exprStmt", expr: L.lowerExpr(constRead), loc },
      ],
      result: {
        kind: "strIntrinsic",
        method: primary ? "localeCompareBase" : "localeCompare",
        receiver: { kind: "varRef", localId: r.id, type: receiver.type, loc },
        args: [{ kind: "varRef", localId: a.id, type: arg.type, loc }],
        type: F64,
        loc,
      },
      type: F64,
      loc,
    };
  }

/** Locales whose collation Node v24.18.1's ICU resolves to the root
 * collation's exactly — verified over every code point and a million
 * strings against Intl.Collator by test/wasm-collation.test.ts. */
export const LOCALE_COMPARE_ROOT_LOCALES: ReadonlySet<string> = new Set(["en", "en-US"]);
