/* Destructuring declarations: the entry (lowerDestructuringDecl) and the
 * stdlib-global token destructure. */
import { guardPatternKey } from "./pattern-key.js";
import * as ts from "../../ts7/adapter.js";
import { lowerArraySource } from "../isarray-narrowing.js";
import { type Lowerer } from "../lowerer.js";
import { PoisonError } from "../lower-errors.js";
import { BOOL, DYN, IrExpr, IrGlobal, IrStmt, JSVAL, STRING, isUnitType } from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { stdlibGlobalNameOf } from "../surfaces/provenance.js";
import { asDynOperand } from "../exprs/unary.js";
import { mayHoldSlotUndef } from "../exprs/undef-values.js";
import { builtinTokenUseOk } from "../exprs/builtin-tokens.js";
import { isMatchSliceType, lowerGroupsProjection, matchResultNamedGroupsOf } from "../exprs/regex-groups.js";
import { requiresDynamicDiag } from "../../../diagnostics/registry/dynamic.js";
import { checkerStringSource, staticStringPattern, patternKeyNameOf } from "./destructure-common.js";
import { presentPattern } from "../exprs/present.js";
import { isThere } from "../exprs/surely-there.js";
import { destructureNullishMessage, undefDestrCheck } from "./destructure-nullish.js";
import { isVarDeclared } from "./hoisting.js";
import { enginePatternSpec } from "./jsval-patterns.js";

/** Destructuring declarations, desugared as sugar over indexed/field
   * reads: the initializer evaluates ONCE into a hidden temp, then each
   * bound name declares (or assigns its pre-registered module global) from
   * a read of that temp — `const [a, b] = arr` reads indices 0 and 1,
   * `const { x, y: z } = rec` reads the fields, nested patterns recurse
   * through their own temps. Sources are arrays and records; array reads
   * inherit the array divergence (a pattern longer than the array traps
   * where JS binds undefined). Defaults, rest elements, and computed keys
   * are fenced — each would need machinery beyond a read (an undefined
   * test, surplus packing, dynamic lookup). */
  export function lowerDestructuringDecl(L: Lowerer, decl: ts.VariableDeclaration, isLet: boolean): IrStmt[] {
    const loc = locOf(decl);
    if (!decl.initializer) {
      // tsc already rejects this (TS1182); defensive.
      L.unsupported("SC1031", decl);
    }
    // A STDLIB-GLOBAL source in a JavaScript file (`const { subtle } =
    // globalThis.crypto`, `const { Console } = console` — the suite's
    // webcrypto/console prologues): each element binds a member IDENTITY
    // TOKEN, the identifier chokepoint's rule one member deep — see
    // stdlibGlobalTokenDestructure. Checked before the initializer
    // lowers: the whole-global spelling would answer the global's own
    // token (a string), and the pattern would meet the string fences
    // below blaming the token's carrier type instead of the global.
    {
      const tokenBound = stdlibGlobalTokenDestructure(L, decl, isLet);
      if (tokenBound !== null) return tokenBound;
    }
    let init = lowerArraySource(L, decl.initializer);
    // A TS `any`-origin source whose lowered value is NOT a destructurable
    // shape (`var { x } = <any>0` — the cast erases to the f64; a dyn
    // value — the checked-dynamic tree has no destructure): JS reads the properties off
    // whatever the value is (a number answers undefined) — engine
    // semantics, the dynamic-family fence. Record and array sources fall
    // through to their lowerings, island handles to theirs (--dynamic
    // owns this construct), and JS files keep their per-site runtime
    // fences unchanged.
    if (
      L.anyOrigin(decl.initializer) &&
      !isJsSourceFile(decl.getSourceFile()) &&
      init.type.kind !== "record" && init.type.kind !== "array" && init.type.kind !== "jsval"
    ) {
      L.anyOpFence("destructuring", decl);
    }
    // An IR-string source the CHECKER does not type as a string is a
    // builtin identity token that leaked through a JS local (`const c =
    // globalThis.crypto; const { x } = c` — the local adopted the token's
    // carrier type): the value is a token, not a string — the string
    // lowerings below would read the CARRIER (its length, its code
    // points), numbers and characters Node never sees. The fence names
    // the checker's own type instead of the carrier.
    if (
      init.type.kind === "string" &&
      isJsSourceFile(decl.getSourceFile()) &&
      !checkerStringSource(L, decl.initializer)
    ) {
      L.unsupported(
        "SC1031",
        decl.name,
        ts.isArrayBindingPattern(decl.name)
          ? `array destructuring of non-array values (the source is '${L.checker.typeToString(L.typeOf(decl.initializer))}'-typed)`
          : `object destructuring of non-record values (the source is '${L.checker.typeToString(L.typeOf(decl.initializer))}'-typed)`,
      );
    }
    // PRIMITIVE and unit sources (`let { toString } = 1`, `const [c] =
    // "xy"`, `var [] = null`): JS destructures any value by reading
    // through its wrapper object — prototype members included — or throws
    // its TypeError on null/undefined; both live in the engine. When the
    // pattern has an engine form, --dynamic marshals the value in and
    // runs the REAL pattern (lowerJsvalBindingPattern); a static build
    // reports the dynamic-family choice instead of the dead-end type
    // recitation. STRING sources whose pattern the static path claims
    // whole (staticStringPattern — code-point positions, `length`
    // bindings) skip the gate in STATIC builds: lowerBindingPattern's
    // string branches are exact there, and the diagnostic would report a
    // dynamic-engine dependency the program does not have. --dynamic
    // keeps the engine route for every string pattern — the engine binds
    // undefined past the last code point where the static chars array
    // inherits the array divergence's trap.
    if (
      (init.type.kind === "f64" || init.type.kind === "bool" || init.type.kind === "string" || isUnitType(init.type)) &&
      !isJsSourceFile(decl.getSourceFile()) &&
      !(!L.dynamic && init.type.kind === "string" &&
        staticStringPattern(L, decl.name as ts.ArrayBindingPattern | ts.ObjectBindingPattern)) &&
      enginePatternSpec(L, decl.name as ts.ArrayBindingPattern | ts.ObjectBindingPattern) !== null
    ) {
      if (!L.dynamic) {
        L.pushDiag(requiresDynamicDiag(
          `destructuring '${L.fmt(init.type)}' values (the engine reads through JS's wrapper coercion)`,
          locOf(decl),
        ));
        throw new PoisonError();
      }
      init = L.coerceToExpected(init, JSVAL);
    }
    const out: IrStmt[] = [];
    // JS: a union source with exactly ONE destructurable arm beside unit
    // arms (`nameAndArgs.match(re)` — `RegExpMatchArray | null`, the
    // always-matches idiom) destructures through a VALIDATED narrow: the
    // unit arms throw at runtime exactly where Node's TypeError would
    // (the message is the fence's — a unit value here is the failure
    // path either way). TypeScript keeps the fence: narrowing first is
    // the annotated fix.
    if (isJsSourceFile(decl.getSourceFile()) && init.type.kind === "union") {
      const def = L.unions.get(init.type.unionId);
      const dataArms = (def?.arms ?? []).filter((a) => !isUnitType(a));
      const arm = dataArms[0];
      if (
        def !== undefined && dataArms.length === 1 && arm !== undefined &&
        def.arms.every((a) => a === arm || isUnitType(a)) &&
        (arm.kind === "array" || arm.kind === "record")
      ) {
        const tag = def.arms.indexOf(arm);
        const utmp = L.declareHiddenLocal("%destrU", init.type);
        out.push({ kind: "varDecl", localId: utmp.id, init, loc });
        const uref: IrExpr = { kind: "varRef", localId: utmp.id, type: init.type, loc };
        // GH #86 review: Node throws a TypeError here — V8's own text, for
        // the patterns and source expressions whose rendering is known
        // (destructureNullishMessage), catchable; any other shape keeps the
        // fence (its text would not be Node's).
        const unionId = init.type.unionId;
        for (const unit of ["undefined", "null"] as const) {
          const unitTag = def.arms.findIndex((a) => a.kind === (unit === "undefined" ? "undefinedT" : "nullT"));
          if (unitTag < 0) continue;
          const msg = destructureNullishMessage(decl, unit);
          if (msg === null) continue;
          out.push({
            kind: "if",
            cond: { kind: "unionIsTag", unionId, tag: unitTag, negated: false, value: uref, type: BOOL, loc },
            then: [{
              kind: "throw",
              value: {
                kind: "libCall",
                fn: "error.new",
                args: [{ kind: "strLit", value: msg, type: STRING, loc }],
                type: { kind: "object", className: "%TypeError" },
                loc,
              },
              loc,
            }],
            else_: null,
            loc,
          });
        }
        out.push({
          kind: "if",
          cond: { kind: "unionIsTag", unionId, tag, negated: true, value: uref, type: BOOL, loc },
          then: [{
            kind: "runtimeFence",
            code: "SC1031",
            message: `destructuring a null/undefined value (Node throws TypeError here)`,
            loc,
          }],
          else_: null,
          loc,
        });
        init = { kind: "unionNarrow", unionId: init.type.unionId, tag, value: uref, type: arm, loc };
      }
    }
    // GH #86 review: a checked-dynamic source holding undefined or null —
    // Node's own destructuring TypeError (V8's text, where the pattern and
    // source shapes render), before any member read could throw the
    // member-read text instead; an object pattern whose text is not known
    // here stops by name instead (S017).
    if (isJsSourceFile(decl.getSourceFile()) && isUnitType(init.type) && ts.isObjectBindingPattern(decl.name)) {
      init = L.coerceToExpected(init, DYN); // `const { a } = undefined`
    }
    // The one-world lanes: an island source is the same \$dyn value (and
    // TypeScript `any`/`unknown` sources take V8's text too).
    const islandSrc = L.sharedDynamic && init.type.kind === "jsval";
    if ((isJsSourceFile(decl.getSourceFile()) && init.type.kind === "dyn") || islandSrc) {
      const msgU = destructureNullishMessage(decl, "undefined");
      const msgN = destructureNullishMessage(decl, "null");
      // An object pattern whose text is not known here stops by name on a
      // nullish source: the member reads would throw another text.
      if ((msgU !== null && msgN !== null) || ts.isObjectBindingPattern(decl.name)) {
        const dtmp = L.declareHiddenLocal("%destrD", init.type);
        out.push({ kind: "varDecl", localId: dtmp.id, init, loc });
        const dref: IrExpr = { kind: "varRef", localId: dtmp.id, type: init.type, loc };
        for (const [test, msg] of [["undefined", msgU], ["null", msgN]] as const) {
          out.push({
            kind: "if",
            cond: { kind: "dynTest", test, value: asDynOperand(dref), type: BOOL, loc },
            then: [msg === null ? {
              kind: "runtimeFence",
              code: "SC1031",
              message: `destructuring a dynamic value holding ${test} (Node throws a catchable TypeError naming the source, which this tier does not spell here — SEMANTICS.md S017)`,
              loc,
            } : {
              kind: "throw",
              value: {
                kind: "libCall",
                fn: "error.new",
                args: [{ kind: "strLit", value: msg, type: STRING, loc }],
                type: { kind: "object", className: "%TypeError" },
                loc,
              },
              loc,
            }],
            else_: null,
            loc,
          });
        }
        init = dref;
      }
    }
    // `const { groups } = re.exec(s)!` / `const { groups: { year } } = m`
    // — every pattern element binds `groups` off a MATCH SLICE whose
    // regex is statically known: the slice has no record shape of its
    // own, so the groups projection (lowerGroupsProjection — the same
    // record `m.groups` reads produce) wraps one level in a synthesized
    // `{ groups: ... }` record and the ordinary record destructure below
    // serves the pattern — aliases and nested patterns included. Only
    // named-group regexes take the wrap: a group-less regex destructures
    // `groups: undefined` in Node (a nested pattern then throws), which
    // the fence reports honestly instead.
    if (
      ts.isObjectBindingPattern(decl.name) &&
      decl.name.elements.length > 0 &&
      isMatchSliceType(L, init.type) &&
      decl.name.elements.every((el) => {
        if (el.dotDotDotToken !== undefined || el.name === undefined) return false;
        const prop = el.propertyName;
        if (prop === undefined) return ts.isIdentifier(el.name) && el.name.text === "groups";
        return (ts.isIdentifier(prop) || ts.isStringLiteral(prop)) && prop.text === "groups";
      })
    ) {
      const groups = matchResultNamedGroupsOf(L, decl.initializer!);
      if (groups !== null && groups.length > 0) {
        const proj = lowerGroupsProjection(L, init, groups, loc);
        const outerShape = L.shapes.intern(
          [{ name: "groups", type: proj.type }],
          false,
          undefined,
          ["groups"],
        );
        init = {
          kind: "recordLit",
          fields: [{ name: "groups", value: proj }],
          type: { kind: "record", shapeId: outerShape },
          loc,
        };
      }
    }
    if (ts.isObjectBindingPattern(decl.name)) init = presentPattern(L, init, destructureNullishMessage(decl, "undefined"));
    const tmp = L.declareHiddenLocal("%destr", init.type);
    out.push({ kind: "varDecl", localId: tmp.id, init, loc });
    // Unit U (SEMANTICS.md S119): a record, class or union slot holding undefined
    // throws V8's destructuring text; a source V8's text does not spell
    // here meets a named fence, never the member read's text.
    if (ts.isObjectBindingPattern(decl.name) && (init.type.kind === "record" || init.type.kind === "object" || init.type.kind === "union") && mayHoldSlotUndef(init)) {
      out.push(undefDestrCheck({ kind: "varRef", localId: tmp.id, type: init.type, loc }, destructureNullishMessage(decl, "undefined"), loc));
    }
    // V8's destructuring TypeError spells STATIC sources: an identifier
    // source reads "<name> is not iterable", an identifier-callee call
    // "<name> is not a function or its return value is not iterable";
    // everything else (property reads, method calls, parameters) gets the
    // runtime kind wording — exactly V8's CallPrinter behavior. Only the
    // DYN pattern arm consumes this.
    const src = decl.initializer!;
    const there = isThere(init) || !mayHoldSlotUndef(init);
    const dynSpell = ts.isIdentifier(src)
      ? `${src.text} is not iterable`
      : ts.isCallExpression(src) && ts.isIdentifier(src.expression)
        ? `${src.expression.text} is not a function or its return value is not iterable`
        : undefined;
    L.lowerBindingPattern(
      decl.name as ts.ArrayBindingPattern | ts.ObjectBindingPattern,
      () => ({ kind: "varRef", localId: tmp.id, ...(there ? { known: true as const } : {}), type: init.type, loc }),
      init.type,
      isLet,
      out,
      dynSpell,
    );
    return out;
  }

/** The stdlib globals whose members destructure to MEMBER identity
   * tokens: the OPAQUE globals — no member of theirs has a lowered
   * surface, so a token binding trades the eager pattern fence for the
   * per-site token rules and loses nothing. Globals with REAL member
   * surfaces (Math.max, JSON.stringify, process.env, console.log) stay
   * OUT: their detached members are real functions in Node, which a
   * token is not, so those patterns keep an eager fence naming the
   * global. `console` is
   * the one split surface: its five CALL members fence by name, while
   * the rest (`Console` — the suite's constructor-identity probe) have
   * no surface to lose and bind tokens. */
  const TOKEN_OPAQUE_GLOBALS: ReadonlySet<string> = new Set(["crypto"]);

  const CONSOLE_CALL_MEMBERS: ReadonlySet<string> = new Set(["log", "info", "debug", "error", "warn"]);

/** The first reference to the binding `name` declares (in its own
   * file) that fails `ok`, or null. */
  function findLocalRef(L: Lowerer, name: ts.Identifier, ok: (ref: ts.Identifier) => boolean): ts.Identifier | null {
    const sym = L.checker.getSymbolAtLocation(name);
    if (!sym) return name;
    let bad: ts.Identifier | null = null;
    ts.walkPreorder(name.getSourceFile(), (n) => {
      if (bad !== null) return "stop";
      if (ts.isIdentifier(n) && n !== name && n.text === name.text) {
        const s = ts.isShorthandPropertyAssignment(n.parent) ? L.checker.getShorthandAssignmentValueSymbol(n.parent) : L.checker.getSymbolAtLocation(n);
        if (s === sym && !ok(n)) bad = n;
      }
      return undefined;
    });
    return bad;
  }

/** `const { subtle } = globalThis.crypto`, `const { Console } = console`,
   * `const { crypto } = globalThis` — an object pattern over a STDLIB
   * GLOBAL in a JavaScript file (the suite's webcrypto/console
   * prologues): the identifier chokepoint's identity-token rule, one
   * member deep. The global taken as a value is an opaque token, and a
   * member taken off an OPAQUE global is the same kind of value — one
   * global, one member, one interned string — so plain elements bind
   * MEMBER tokens (`[builtin crypto.subtle]`), and identity flows agree
   * across destructures of the same member. A member of GLOBALTHIS that
   * is itself a canonical global (`const { crypto } = globalThis` —
   * `declare var` globals are properties of `typeof globalThis`,
   * stdlib-provenance-checked so user script globals stay out) binds the
   * global's OWN token, byte-equal to the bare and property spellings'
   * answers, AND registers in stdlibGlobalAliases — the destructured
   * twin of stdlibGlobalAliasDecl — so receiver-position uses resolve
   * through every surface exactly like the bare global (`const { Math }
   * = globalThis; Math.max(...)` is Math.max). A token is a string
   * carrier, not the object, so every USE of a token binding must be an
   * identity use (builtinTokenUseOk — comparisons, truthiness, Set
   * membership; an alias binding's member accesses route through the
   * global's surfaces instead); any other use refuses by name at the
   * destructure (GH #74), never reading the carrier.
   *
   * Everything this rule does NOT claim over a stdlib-global source
   * fences HERE, naming the global — never the token's carrier string
   * type: rest (the member set is not statically enumerable), defaults
   * (member presence is not statically testable), nested patterns,
   * computed keys, members of the SURFACED globals (detached members
   * lose their receiver-keyed lowerings), and `var`/TDZ-predeclared/
   * pre-registered bindings whose slots no token can inhabit. Null only
   * when the source is not a stdlib global at all, or in TypeScript
   * files (the identifier chokepoint fences the global there first). */
  function stdlibGlobalTokenDestructure(L: Lowerer, decl: ts.VariableDeclaration, isLet: boolean): IrStmt[] | null {
    if (decl.initializer === undefined || !isJsSourceFile(decl.getSourceFile())) return null;
    const globalName = stdlibGlobalNameOf(L, decl.initializer);
    if (globalName === null) return null;
    if (!ts.isObjectBindingPattern(decl.name)) {
      L.unsupported(
        "SC1031",
        decl.name,
        `array destructuring of the builtin global '${globalName}' (builtin globals are not iterable)`,
      );
    }
    if (isVarDeclared(decl)) {
      L.unsupported("SC1031", decl.name, `var-declared patterns over the builtin global '${globalName}'`);
    }
    const srcT = L.typeOf(decl.initializer);
    const guards: IrStmt[] = [];
    const binds: { name: ts.Identifier; token: string; alias: string | null; g: IrGlobal | undefined }[] = [];
    for (const el of decl.name.elements) {
      if (el.name === undefined) continue;
      if (el.dotDotDotToken) {
        L.unsupported("SC1031", el, `rest bindings over the builtin global '${globalName}' (the member set is not statically enumerable)`);
      }
      if (el.initializer !== undefined) {
        L.unsupported("SC1031", el, `binding defaults over the builtin global '${globalName}' (member presence is not statically testable)`);
      }
      if (!ts.isIdentifier(el.name)) {
        L.unsupported("SC1031", el, `nested patterns over the builtin global '${globalName}'`);
      }
      const prop = el.propertyName ?? el.name;
      const propName = ts.isIdentifier(prop) || ts.isComputedPropertyName(prop) || ts.isStringLiteralLike(prop) || ts.isNumericLiteral(prop)
        ? patternKeyNameOf(L, prop as ts.PropertyName)
        : null;
      if (propName === null) {
        L.unsupported("SC1031", el, "destructuring with computed keys that do not fold to one property name");
      }
      guardPatternKey(L, prop, propName, guards);
      let token: string;
      let alias: string | null = null;
      if (globalName === "globalThis") {
        // The member must BE a stdlib global (user script vars are
        // properties of `typeof globalThis` too — their values are real
        // and this rule has none to give).
        const member = L.checker.getPropertyOfType(srcT, propName);
        if (member === undefined || !L.isStdlibSymbol(member)) {
          L.unsupported("SC1031", el, `destructuring the non-builtin member '${propName}' of 'globalThis'`);
        }
        const canonical = member.name === "global" ? "globalThis" : member.name;
        token = `[builtin ${canonical}]`;
        alias = canonical;
      } else if (globalName === "console" && !CONSOLE_CALL_MEMBERS.has(propName)) {
        token = `[builtin console.${propName}]`;
      } else if (TOKEN_OPAQUE_GLOBALS.has(globalName)) {
        token = `[builtin ${globalName}.${propName}]`;
      } else {
        L.unsupported(
          "SC1031",
          el,
          `destructuring the member '${propName}' of the builtin global '${globalName}' (a detached member loses its receiver-keyed lowering — call it through the global)`,
        );
      }
      const symbol = L.checker.getSymbolAtLocation(el.name);
      if (!symbol || L.tdzPredeclared.has(symbol)) {
        L.unsupported("SC1031", el, `bindings with predeclared slots over the builtin global '${globalName}'`);
      }
      // The binding holds the TOKEN: every use must be an identity use
      // (builtinTokenUseOk — GH #74); an alias binding's member accesses
      // route through the global's own surfaces and never read it.
      {
        const bound = el.name;
        const isAlias = alias !== null;
        const bad = findLocalRef(L, bound, (r) => {
          if (builtinTokenUseOk(L, r, 1)) return true;
          if (!isAlias) return false;
          let o: ts.Node = r;
          while (o.parent !== undefined && ts.isParenthesizedExpression(o.parent)) o = o.parent;
          const rp = o.parent;
          return rp !== undefined && (ts.isPropertyAccessExpression(rp) || ts.isElementAccessExpression(rp)) && rp.expression === o;
        });
        if (bad !== null) {
          L.unsupported(
            "SC1090",
            bad,
            `the builtin '${alias ?? `${globalName}.${propName}`}' used as a value through the binding '${bound.text}' (it has no runtime object here — comparisons with another builtin, truthiness and builtin-only Set membership tests lower; read and call its members directly)`,
          );
        }
      }
      const g = L.globalsBySymbol.get(symbol);
      if (g !== undefined && g.type.kind !== "string" && g.type.kind !== "dyn" && g.type.kind !== "jsval") {
        L.unsupported("SC1031", el, `bindings with '${L.fmt(g.type)}' storage over the builtin global '${globalName}'`);
      }
      binds.push({ name: el.name, token, alias, g });
    }
    const out: IrStmt[] = guards;
    for (const b of binds) {
      const loc = locOf(b.name);
      const token: IrExpr = { kind: "strLit", value: b.token, type: STRING, loc };
      if (b.alias !== null) {
        const symbol = L.checker.getSymbolAtLocation(b.name);
        if (symbol) L.stdlibGlobalAliases.set(symbol, b.alias);
      }
      if (b.g !== undefined) {
        out.push({ kind: "assign", localId: b.g.id, value: L.coerceInto(b.name, token, b.g.type), loc });
      } else {
        const local = L.declareLocal(b.name, b.name.text, STRING, isLet);
        out.push({ kind: "varDecl", localId: local.id, init: token, loc });
      }
    }
    return out;
  }
