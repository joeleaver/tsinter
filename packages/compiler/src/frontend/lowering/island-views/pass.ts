/* The island-view post-pass over the finished function list: marshals of
 * typed composites become views, and unproven composite exits refuse. */
import type { Lowerer } from "../lowerer.js";
import { isJsSourceFileName } from "../../shared.js";
import { npmStaticPackageOfPath } from "../../npm-static.js";
import { fencedValue } from "../class-views.js";
import { DYN, JSVAL, type IrExpr, type IrFunction, type IrStmt, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { finishedFnCtx } from "../fn-ctx.js";
import { s115Diag, exitRefusal } from "./exits.js";
import { isTypedComposite, fmtS } from "./shared.js";
import { liftForwarded } from "./forwarded.js";
import { viewOf } from "./view-of.js";
import { recordFieldArm } from "./field-arm.js";
import { viewResultFactory } from "./wrappers.js";

/* ── the post-pass ───────────────────────────────────────────────────── */

/** Over the finished function list: every remaining marshal of a typed
 * composite becomes its view, and every composite exit the lowering did
 * not prove fresh is refused (SC1090 at the exit's location). Runs to a
 * fixpoint — view factories lowered here may need factories of their
 * own. */
export function islandViewPass(L: Lowerer, functions: IrFunction[]): void {
  if (!L.dynamic) return;
  const done = new Set<IrFunction>();
  const reported = new Set<string>();
  const seenNodes = new WeakSet<object>();
  let curFn = "";
  const rewrite = (node: Record<string, unknown>): Record<string, unknown> => {
    walk(node);
    const k = node["kind"];
    if (k === "jsMarshal") {
      const value = node["value"] as IrExpr;
      // A tagged template's strings array (frozen in JS) in a JavaScript
      // source: the checked-dynamic copy main made, which S125 (c) judges
      // (a write through it refuses by name; sloppy-mode Node would ignore
      // it silently, strict Node would throw) — never a writable view (U1b).
      if (value.kind === "templateStrings" && L.sharedDynamic && isJsSourceFileName(value.loc.file)) {
        return { ...node, value: { kind: "dynFrom", value, type: DYN, loc: value.loc } };
      }
      const forwarded = liftForwarded(L, value, node["loc"] as SrcLoc);
      // (its operands' own crossings are marshals of their own)
      if (forwarded !== null) return rewrite(forwarded as unknown as Record<string, unknown>);
      if (value.type.kind === "array" || value.type.kind === "record") {
        return viewOf(L, value, node["loc"] as SrcLoc) as unknown as Record<string, unknown>;
      }
      if (value.type.kind === "union" && isTypedComposite(L, value.type)) {
        const helper = L.unionToJsvalHelper(value.type.unionId, node["loc"] as SrcLoc);
        return { kind: "call", callee: helper, args: [value], type: JSVAL, loc: node["loc"] };
      }
      // A host function whose typed-composite parameter would take a copy
      // of each island argument refuses; one whose result the lowering did
      // not prove fresh hands the island that result's VIEW (a wrapper).
      if (value.type.kind === "func" && !L.checkedHostMarshals.has(node)) {
        const ft = value.type;
        const loc = node["loc"] as SrcLoc;
        if (ft.params.some((p) => isTypedComposite(L, p)) ||
            (ft.rest === true && isTypedComposite(L, ft.ret))) {
          // A viewed record's function field: the next arm round puts the
          // field's composite parameters on the dynamic arm (field-arm.ts);
          // this pass's refusal stands where nothing could be armed.
          recordFieldArm(L, value, ft);
          L.pushDiag(s115Diag(loc,
            `a function crossing into dynamic code with a typed '${fmtS(L, ft)}' signature: its typed-composite parameters would receive COPIES of the dynamic arguments (SEMANTICS.md S115) — type them 'any' so they share the caller's values, or copy explicitly inside the function with [...x] / { ...x }`));
        } else if (isTypedComposite(L, ft.ret) && !L.checkedHostMarshals.has(node)) {
          const shallow = L.shallowHostMarshals.has(node);
          return { kind: "call", callee: viewResultFactory(L, ft, loc, shallow), args: [value], type: JSVAL, loc } as unknown as Record<string, unknown>;
        }
      }
    }
    if (k === "jsExit" && !node["fresh"] && isTypedComposite(L, node["type"] as IrType)) {
      const loc = node["loc"] as SrcLoc;
      const key = `${loc.file}:${loc.start}`;
      // A compiled npm package's own JavaScript (SEMANTICS.md S133): the
      // refusal stops the program where the exit RUNS, never the build.
      // So does a class view's set() (class-views.ts): it exists for every
      // viewed class, and only a dynamic STORE into a composite-typed field
      // (`view.items = [...]`) is the copy S115 refuses — the view of a
      // class with a `number[]` field must not stop the build.
      if (npmStaticPackageOfPath(loc.file) !== null || /^%cview\.\d+\.set$/.test(curFn)) {
        const diag = s115Diag(loc, exitRefusal(L, node["type"] as IrType));
        if (!reported.has(key)) L.runtimeFences.record("pass", diag);
        reported.add(key);
        return fencedValue(L, node as unknown as IrExpr, diag.code, `${diag.message} [${diag.code} at ${loc.file}]`, loc) as unknown as Record<string, unknown>;
      }
      if (!reported.has(key)) {
        reported.add(key);
        L.pushDiag(s115Diag(loc, exitRefusal(L, node["type"] as IrType)));
      }
    }
    return node;
  };
  const walk = (node: Record<string, unknown>): void => {
    if (seenNodes.has(node)) return;
    seenNodes.add(node);
    for (const key of Object.keys(node)) {
      if (key === "type" || key === "loc") continue;
      const v = node[key];
      if (Array.isArray(v)) {
        for (let i = 0; i < v.length; i++) {
          const item = v[i];
          if (item !== null && typeof item === "object") {
            if (typeof (item as { kind?: unknown }).kind === "string") v[i] = rewrite(item as Record<string, unknown>);
            else walk(item as Record<string, unknown>);
          }
        }
      } else if (v !== null && typeof v === "object") {
        if (typeof (v as { kind?: unknown }).kind === "string") node[key] = rewrite(v as Record<string, unknown>);
        else walk(v as Record<string, unknown>);
      }
    }
  };
  for (;;) {
    const before = L.liftedFns.length;
    for (const fn of [...functions, ...L.liftedFns]) {
      if (done.has(fn)) continue;
      done.add(fn);
      curFn = fn.name;
      // A view may hold a part in a hidden local (view-of.ts
      // objLitInKeyOrder), which must be one of this function's.
      L.fnStack.push(finishedFnCtx(fn));
      try {
        fn.body = fn.body.map((s) => rewrite(s as unknown as Record<string, unknown>) as unknown as IrStmt);
      } finally {
        L.fnStack.pop();
      }
    }
    if (L.liftedFns.length === before) break;
  }
}
