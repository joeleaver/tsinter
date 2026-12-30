/* The last member-read forms and the member refusal (lowerExprInner,
 * exprs/expr-inner.ts, dispatches here). */
import * as ts from "../../ts7/adapter.js";
import { blockedBindingUseDiag } from "../../../diagnostics/registry/type-rules.js";
import type { Lowerer } from "../lowerer.js";
import {
  DYN,
  F64,
  IrExpr,
  STRING,
  SrcLoc,
  UNDEFINED_T,
  canBoxFuncIntoDyn,
} from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { stdlibGlobalNameOf } from "../surfaces/provenance.js";
import { PoisonError, nodeThrowExpr } from "../lower-errors.js";
import { neverTaintedJsType } from "../binding-types.js";
import { esFuncNameOf } from "../fn-names.js";
import { ambientUndefReadType, ambientUndefVarRootOf, contextualUndefReadType, nsUndefRead } from "../namespaces/ambient-reads.js";
import { nullishGenericBindingUnitOf } from "../calls/nullish-bindings.js";
import { requireBuiltinTokenUse } from "./builtin-tokens.js";
import { abstractPropertyDeclOf } from "./dispatch.js";
import { checkedDynKeyGet } from "./keyed-reads.js";
import { chainPending } from "./optional-chain.js";
import { probeLower } from "./probes.js";
import { undefRecvGuard } from "./undef-guards.js";
import { mayHoldSlotUndef } from "./undef-values.js";
import { inPlaceOf } from "./carried-tests.js";

/** A name, `this`, or properties read from one: no cast. */
function isPlainPath(e: ts.Expression): boolean {
  while (ts.isPropertyAccessExpression(e)) e = e.expression;
  return ts.isIdentifier(e) || e.kind === ts.SyntaxKind.ThisKeyword;
}

/** The member reads left once the field-read chain declines: `globalThis.x`,
 * unmapped JS receivers, function own properties, IteratorResult members,
 * ambient and nullish roots, the lib and npm fences, then the receiver lowered
 * to name what is missing. Never falls through: a member nothing lowers is
 * refused by name. */
export function lowerMemberLastResort(L: Lowerer, expr: ts.PropertyAccessExpression, loc: SrcLoc): IrExpr {
  // `globalThis.<name>` that no earlier lowering claimed
  // (globalThis.crypto, globalThis.SubtleCrypto, globalThis.localStorage
  // — the harness's capability-conditional knownGlobals adds): the
  // PROPERTY spelling of the identifier chokepoint's JS rule — a stdlib
  // global taken as a VALUE in a JavaScript source is the same opaque
  // IDENTITY TOKEN the bare spelling answers (`globalThis.crypto` IS
  // `crypto` — one global, one token, or identity flows through Sets
  // and === would disagree between the two spellings). TypeScript
  // sources keep the SC2020 member fence below, like the bare form.
  if (
    !expr.questionDotToken &&
    stdlibGlobalNameOf(L, expr.expression) === "globalThis" &&
    isJsSourceFile(expr.getSourceFile())
  ) {
    const canonical = stdlibGlobalNameOf(L, expr);
    if (canonical !== null) {
      requireBuiltinTokenUse(L, expr, canonical);
      return { kind: "strLit", value: `[builtin ${canonical}]`, type: STRING, loc };
    }
  }
  // A JS receiver whose CHECKER type has no mapping (`mustCallChecks
  // .length` where the binding is an evolving any[] living as a
  // checked-dynamic global): the stdlib member fence below would blame
  // the unmappable checker type (`any[].length`), but the VALUE is a
  // dyn node — lower the receiver first and read through the dyn keyed
  // read (ARR answers length; everything else JS's own-property
  // answer). Mapped receivers keep the fence-first order: their
  // members' gaps are real surface gaps ([1,2].entries), not
  // representation artifacts. `.length` on a receiver whose checker
  // ARRAY type lowers to the checked-dynamic representation —
  // `unknown[]`, the collapsed `(string | object)[]`, and the `any[]`
  // an Array.isArray guard narrows a collapsed union to — is the checked-dynamic tree
  // array's OWN length (a keyed read the ARR kind answers exactly),
  // never an `Array.prototype` surface gap; both source languages.
  // Prototype-method VALUE reads (`ps.map` unparenthesized) keep the
  // fence-first order: a stored-member undefined would mis-answer
  // them, and calls dispatch through the dyn method machinery
  // instead.
  if (
    (isJsSourceFile(expr.getSourceFile()) &&
      (L.mapTypeOf(L.typeOf(expr.expression)) === null ||
        // One world (U1b): the island type is the unmapped JS value's
        // type now (the `arguments` object, an any-typed member).
        (L.sharedDynamic && L.mapTypeOf(L.typeOf(expr.expression))?.kind === "jsval") ||
        // A never-tainted receiver type maps (never rides as f64) but
        // its VALUE lowered checked-dynamic — same dyn read.
        neverTaintedJsType(L, expr.expression, L.typeOf(expr.expression)))) ||
    (expr.name.text === "length" &&
      (L.checkerAnyArray(expr.expression) ||
        (L.checker.isArrayType(L.typeOf(expr.expression)) &&
          L.mapTypeOf(L.typeOf(expr.expression))?.kind === "dyn")))
  ) {
    const recv = L.lowerExpr(expr.expression);
    if (recv.type.kind === "dyn") {
      const key: IrExpr = { kind: "strLit", value: expr.name.text, type: STRING, loc: locOf(expr.name) };
      const opt = chainPending(L, expr.expression);
      return L.maybeNarrow(
        checkedDynKeyGet(L, { kind: "dynKeyGet", key, ...(opt ? { optional: true as const } : {}), value: recv, type: DYN, loc }),
        expr,
      );
    }
  }
  // `f.name` / `f.length` / own properties on a FUNCTION-typed JS
  // value (the mustCall wrapper's function-instance members): read
  // through the dyn box — the closure's own-property table answers
  // first (defineProperties writes land there), then the box's
  // best-effort static name and the declared arity; anything else is
  // the own-property answer, undefined. Function.prototype METHOD
  // names stay fenced (a stored-member undefined would mis-answer
  // `f.call` as a value). JS files only; TS keeps the fence.
  if (
    !["apply", "bind", "call", "toString", "constructor", "prototype", "caller", "arguments"].includes(expr.name.text) &&
    isJsSourceFile(expr.getSourceFile())
  ) {
    const probed = probeLower(L, expr.expression);
    if (
      probed?.type.kind === "func" &&
      canBoxFuncIntoDyn(probed.type, (id) => L.shapes.get(id), (id) => L.unions.get(id))
    ) {
      const fnName = esFuncNameOf(L, expr.expression);
      const boxed: IrExpr = {
        kind: "dynFrom",
        value: probed,
        type: DYN,
        ...(fnName !== null ? { fnName } : {}),
        loc,
      };
      const key: IrExpr = { kind: "strLit", value: expr.name.text, type: STRING, loc: locOf(expr.name) };
      return L.maybeNarrow(checkedDynKeyGet(L, { kind: "dynKeyGet", key, value: boxed, type: DYN, loc }), expr);
    }
  }
  // A NARROWED IteratorResult receiver (`if (!r.done) r.value` — the
  // checker narrows to IteratorYieldResult/IteratorReturnResult, whose
  // own type cannot map: the shared record shape needs BOTH channels):
  // the receiver's LOWERED record still carries the field, so the read
  // is an ordinary recordGet — maybeNarrow then bridges the union slot
  // to the checker's narrowed arm, exactly like a union field read.
  if (expr.name.text === "done" || expr.name.text === "value") {
    const recvSym = L.typeOf(expr.expression).getSymbol();
    if (
      (recvSym?.name === "IteratorYieldResult" || recvSym?.name === "IteratorReturnResult") &&
      L.checker.declarationsOf(recvSym).some(
        (d) => ts.isInterfaceDeclaration(d) && L.isStdlibFile(d.getSourceFile()),
      )
    ) {
      const recv = L.lowerExpr(expr.expression);
      if (recv.type.kind === "record") {
        const shape = L.shapes.get(recv.type.shapeId);
        const field = shape?.fields.find((f) => f.name === expr.name.text);
        if (field) {
          return L.maybeNarrow(
            { kind: "recordGet", obj: recv, shapeId: recv.type.shapeId, field: field.name, type: field.type, loc },
            expr,
          );
        }
      }
    }
  }
  // A chain rooted at an initializer-less ambient `declare const/var`
  // whose declared type has NO mapping (mappable roots compose through
  // the bare-read undefRead and never reach here): Node throws the
  // catchable ReferenceError at the ROOT read before any member
  // matters, so the whole access lowers to that throw — typed by the
  // use site, or by the context it flows into (the throw never
  // returns, so the dummy is never observed).
  {
    const ambientRoot = ambientUndefVarRootOf(L, expr);
    if (ambientRoot !== null) {
      const t = ambientUndefReadType(L, expr) ?? contextualUndefReadType(L, expr);
      if (t) return nsUndefRead(L, ambientRoot.text, expr, t);
    }
  }
  // A member read through a NULLISH generic binding (`const i: I<A &
  // B> = null as any; const _i: I<A> = i.something` — the receiver
  // provably holds null/undefined forever): the read throws Node's
  // exact TypeError at the access.
  if (ts.isIdentifier(expr.expression) && expr.questionDotToken === undefined) {
    const unit = nullishGenericBindingUnitOf(L, L.resolveValueSymbol(expr.expression));
    if (unit !== null) {
      const t = ambientUndefReadType(L, expr) ?? contextualUndefReadType(L, expr) ?? F64;
      return nodeThrowExpr(
        1,
        "",
        `Cannot read properties of ${unit} (reading '${expr.name.text}')`,
        t,
        loc,
      );
    }
  }
  // The lib fence's PROPERTY chokepoint: a stdlib-declared member that
  // no earlier lowering claimed ([1,2].entries, Math.SQRT2, Promise.all,
  // re.exec as a value, ...) reports SC2020 here.
  L.stdlibMemberFence(expr);
  // The npm chokepoint: a member on a package-typed receiver in a
  // static build — attributed to the package, like every other site.
  L.npmMemberFence(expr);
  // A property read rooted at a BLOCKED binding: the declaration
  // carries the real diagnostic — the SC2004 cascade, not a generic
  // "property access" rejection.
  {
    let root: ts.Expression = expr.expression;
    while (ts.isPropertyAccessExpression(root)) root = root.expression;
    if (ts.isIdentifier(root) && L.isBlockedBinding(L.resolveValueSymbol(root))) {
      L.pushDiag(blockedBindingUseDiag(root.text, loc));
      throw new PoisonError();
    }
  }
  // Nothing claimed the member. Lower the RECEIVER before rejecting:
  // when the receiver itself is the blocker (`(await import(x)).y` —
  // the dynamic import is the unsupported part), ITS diagnostic is the
  // honest one, not a generic recitation about the outer dot. A
  // receiver that lowers cleanly means the MEMBER is the gap — name
  // the property and the receiver's type instead of "property access".
  const recvLowered = L.lowerExpr(expr.expression);
  // A dyn receiver — JSON.parse's `any`, or `unknown` the checker
  // narrowed to `object` — reads through the dyn keyed read: member
  // or undefined (JS's own-property answer), throwing JS's TypeError
  // on undefined/null receivers unless an earlier `?.` guards the
  // chain. Scalar-narrowed occurrences bridge via maybeNarrow's
  // validated dynCheck as usual.
  // (S133 (k): on the one-world lanes a jsval receiver — the result of
  // a call through a declared interface over a dynamic implementation,
  // `schema.safeParse(v).success` — is that same dynamic value.)
  if (recvLowered.type.kind === "dyn" || (L.sharedDynamic && recvLowered.type.kind === "jsval")) {
    const recvDyn: IrExpr = recvLowered.type.kind === "dyn" ? recvLowered : { kind: "dynFromJsval", value: recvLowered, type: DYN, loc };
    const key: IrExpr = { kind: "strLit", value: expr.name.text, type: STRING, loc: locOf(expr.name) };
    const opt = chainPending(L, expr.expression);
    return L.maybeNarrow(
      checkedDynKeyGet(L, { kind: "dynKeyGet", key, ...(opt ? { optional: true as const } : {}), value: recvDyn, type: DYN, loc }),
      expr,
    );
  }
  // `t?.size` where an earlier test left one record of a union and
  // undefined (GH #1182): the chain binds the whole union, so the read
  // narrows it to that record, checked as `t.size` is (S122). JavaScript
  // sources keep the refusal below, a stop at run time: see
  // tupleNumberIndices.
  if (recvLowered.kind === "chainRecv" && recvLowered.type.kind === "union" && isPlainPath(expr.expression) && !isJsSourceFile(expr.getSourceFile())) {
    const arm = L.maybeNarrow(recvLowered, expr.expression);
    const shape = arm.type.kind === "record" ? L.shapes.get(arm.type.shapeId) : undefined;
    const field = shape?.tuple === true ? undefined : shape?.fields.find((f) => f.name === expr.name.text);
    if (shape !== undefined && field !== undefined) {
      return L.maybeNarrow({ kind: "recordGet", obj: arm, shapeId: shape.id, field: field.name, type: field.type, loc }, expr);
    }
  }
  // The lowered receiver is a RECORD the checker spelled wider —
  // `s.match(re).groups.key` in a JS file: the checker says
  // `{ [key: string]: string } | undefined`, but the groups
  // projection already answered the record arm (its null trap
  // included). Declared fields read directly; an index-signature
  // shape serves undeclared keys through the overflow read, exactly
  // the dot-access rule on checker-spelled hybrids.
  if (recvLowered.type.kind === "record") {
    const recvShape = L.shapes.get(recvLowered.type.shapeId);
    const field = recvShape?.fields.find((f) => f.name === expr.name.text);
    if (field) {
      return L.maybeNarrow(
        { kind: "recordGet", obj: recvLowered, shapeId: recvLowered.type.shapeId, field: field.name, type: field.type, loc },
        expr,
      );
    }
    if (recvShape?.indexValue !== undefined && !recvShape.tuple) {
      return L.maybeNarrow(
        {
          kind: "recordKeyGet",
          obj: recvLowered,
          shapeId: recvLowered.type.shapeId,
          key: { kind: "strLit", value: expr.name.text, type: STRING, loc: locOf(expr.name) },
          overflowOnly: true,
          written: true,
          type: recvShape.indexValue,
          loc,
        },
        expr,
      );
    }
    // A key the shape does not declare, in a JavaScript source (a
    // TypeScript source cannot spell it): a record value has exactly
    // its type's shape (SEMANTICS.md S128), so the key is absent and
    // the read answers undefined, as in Node — commander's
    // `!!config.mandatory` on its `_optionEx({}, ...)` instance. A
    // receiver slot holding undefined throws Node's "Cannot read
    // properties of undefined" TypeError first.
    if (
      recvShape !== undefined && recvShape.indexValue === undefined && !recvShape.tuple &&
      isJsSourceFile(expr.getSourceFile())
    ) {
      // (fb73ae21 review) the fold asks the record which keys it has: a
      // KEY observation of its type (S125 (b)), so a width copy into
      // this type — which would drop the key the original carries
      // (fast-string-truncated-width's `truncationOptions.limit` on a
      // `{}`-inferred parameter) — refuses by name instead of reading
      // undefined.
      L.keyObservedTypes.push(recvLowered.type);
      const undef: IrExpr = { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc };
      if (recvLowered.kind === "varRef" && !mayHoldSlotUndef(recvLowered)) return inPlaceOf(recvLowered, undef);
      const checked = undefRecvGuard(L, recvLowered, expr.name.text, loc);
      return { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: checked, loc }], result: undef, type: UNDEFINED_T, loc };
    }
  }
  // The lowered receiver is a STRING the checker spelled `any` (a
  // per-call-site instance of a JavaScript function with untyped
  // parameters: `for (const char of s)` over a string-instanced `s`):
  // its `length` is the string's.
  if (recvLowered.type.kind === "string" && expr.name.text === "length" && !expr.questionDotToken) {
    return { kind: "strIntrinsic", method: "length", receiver: recvLowered, args: [], type: F64, loc } as IrExpr;
  }
  // An ABSTRACT property through an abstract-typed receiver: the
  // declaration is erased at runtime — Node defines no field for it,
  // each concrete subclass declares its OWN (at its own layout
  // position), so no shared base slot exists to read. Abstract
  // ACCESSORS are the supported spelling: they declare a vtable slot.
  if (recvLowered.type.kind === "object" && abstractPropertyDeclOf(L, expr)) {
    L.unsupported(
      "SC1090",
      expr,
      `reading the abstract property '${expr.name.text}' through a '${L.checker.typeToString(L.typeOf(expr.expression))}'-typed receiver (abstract property declarations are erased at runtime, so no shared slot exists — type the receiver as the concrete class, or declare an abstract getter instead)`,
    );
  }
  L.unsupported(
    "SC1090",
    expr,
    `reading '${expr.name.text}' from a value of type '${L.checker.typeToString(L.typeOf(expr.expression))}'`,
  );
}
