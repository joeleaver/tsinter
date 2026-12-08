/* Unit L1's comment repoints (tools/split/l1-lower-exprs.mjs): [file,
 * exact text, replacement]. Each text must occur exactly once. A comment
 * that named lower-exprs.ts names the module now holding the code it
 * means: `exprs/<module>.ts` from frontend/lowering, `lowering/exprs/…`
 * from anywhere else. Where it cited a name or line that had already
 * gone stale (jsonDocCopyFence, lines 3331-3338, "S125-J notes"), the
 * replacement names what is there now. */
const BACKEND = "packages/compiler/src/backend";
const LOWERING = "packages/compiler/src/frontend/lowering";
const TEST = "packages/compiler/test";

export const REPOINTS = [
  [`${BACKEND}/float-fold.ts`, "numLit with no other marker (lower-exprs.ts), so", "numLit with no other marker (lowering/exprs/expr-inner.ts), so"],
  [`${BACKEND}/wasm/assembler/expr/dyn-fields.ts`, "// lower-exprs.ts's own gate)", "// lowering/exprs/field-target.ts's own gate)"],
  [`${BACKEND}/wasm/assembler/expr/libcall/errors-regex.ts`, "construct this libCall — lower-exprs.ts, lower-", "construct this libCall — lowering/exprs/expr-inner.ts, lower-"],
  [`${BACKEND}/wasm/dyn.ts`, "constant lower-exprs.ts's `dyn.this` comment", "constant lowering/exprs/expr-inner.ts's `dyn.this` comment"],
  [`${BACKEND}/wasm/assembler/expr/jsop/values.ts`, "(SC1090, lower-exprs.ts/lower-island.ts's own", "(SC1090, lowering/exprs/expr-inner.ts and lower-island.ts's own"],
  [`${BACKEND}/wasm/statemachine.ts`, "construction sites in lower-exprs.ts (classifySuspension's", "construction sites in lowering/exprs/expr-inner.ts (classifySuspension's"],
  ["packages/compiler/src/ir/class-unions.ts", "lower-exprs.ts pureReemittable)", "lowering/exprs/operands.ts pureReemittable)"],
  ["packages/compiler/src/ir/nodes/types.ts", "lower-exprs.ts:3331-3338, so", "lowering/exprs/expr-inner.ts, so"],
  ["packages/compiler/src/frontend/types.ts", "coercion closure (lower-exprs mints", "coercion closure (lowering/exprs/dispatch.ts mints"],
  [`${LOWERING}/tuple-length.ts`, "(lower-exprs.ts' S125-J notes)", "(S125 amendment (J))"],
  [`${LOWERING}/narrowing-checked.ts`, "(lower-exprs.ts pureReemittable)", "(exprs/operands.ts pureReemittable)"],
  [`${LOWERING}/lower-test.ts`, "one entry in lower-exprs' property chain", "one entry in exprs/expr-inner.ts's property chain"],
  [`${LOWERING}/lower-builtins.ts`, "lower-exprs intrinsic-property fallback", "exprs/intrinsic-property.ts fallback"],
  [`${LOWERING}/width-fresh-callee.ts`, "(lower-exprs.ts undefIterGuard)", "(exprs/undef-guards.ts undefIterGuard)"],
  [`${LOWERING}/lowerer.ts`, "member reads call the getter (lower-exprs).", "member reads call the getter (exprs/module-reads.ts)."],
  [`${LOWERING}/lowerer.ts`, "(lower-exprs.ts jsonDocCopyFence)", "(exprs/as-expression.ts jsonDocCopyDrops)"],
  [`${LOWERING}/lowerer.ts`, "value in value position (lower-exprs.ts", "value in value position (exprs/assign-capture.ts"],
  [`${LOWERING}/lowerer.ts`, "held probe of this very node (lower-exprs.ts", "held probe of this very node (exprs/probes.ts"],
  [`${LOWERING}/lower-server.ts`, "(lower-exprs' fences stand)", "(exprs/instanceof.ts's fences stand)"],
  [`${LOWERING}/dyn-array-make.ts`, "elisions are in lower-exprs.ts's dynArrLit build.)", "elisions are in exprs/array-literal.ts's dynArrLit build.)"],
  [`${LOWERING}/dyn-array-make.ts`, "(lower-exprs.ts's dyn literal)", "(exprs/array-literal.ts's dyn literal)"],
  [`${LOWERING}/dyn-array-make.ts`, "builds as a dynamic array (lower-exprs.ts's", "builds as a dynamic array (exprs/array-literal.ts's"],
  [`${LOWERING}/record-order.ts`, "(lower-exprs.ts withLiteralOrder)", "(exprs/object-literal-members.ts withLiteralOrder)"],
  [`${LOWERING}/dyn-arm-exits.ts`, "(lower-exprs.ts lowerAsExpression's", "(exprs/as-expression.ts lowerAsExpression's"],
  [`${LOWERING}/dyn-key-write.ts`, "(lower-exprs.ts lowerElementWrite)", "(exprs/element-write.ts lowerElementWrite)"],
  [`${LOWERING}/lower-api.ts`, "no fold drops one (lower-exprs.ts,", "no fold drops one (exprs/operands.ts,"],
  [`${LOWERING}/lower-modules.ts`, "at the access (lower-exprs), and the", "at the access (exprs/expr-inner.ts), and the"],
  [`${LOWERING}/lower-modules.ts`, "(lower-exprs/lower-calls claim them)", "(exprs/expr-inner.ts and lower-calls claim them)"],
  [`${LOWERING}/lower-calls.ts`, "getProp lowering in lower-exprs.ts)", "getProp lowering in exprs/expr-inner.ts)"],
  [`${LOWERING}/lower-calls.ts`, "(lower-exprs.ts heldProbes)", "(exprs/probes.ts heldProbes)"],
  [
    `${LOWERING}/lower-class-unions.ts`,
    "class; lower-exprs.ts\n * foldKeepingOperand, pureReemittable)",
    "class; exprs/comparisons.ts\n * foldKeepingOperand, exprs/operands.ts pureReemittable)",
  ],
  [`${LOWERING}/classes/new.ts`, "the JS token stance in lower-exprs)", "the JS token stance in exprs/builtin-tokens.ts)"],
  [`${LOWERING}/lower-enums.ts`, "(lower-exprs' identifier chokepoint)", "(exprs/expr-inner.ts's identifier chokepoint)"],
  [`${LOWERING}/lower-namespaces.ts`, " * (lower-exprs) — so runtime", " * (exprs/expr-inner.ts) — so runtime"],
  [`${LOWERING}/stmts/expr-statement-helpers.ts`, "(lower-exprs.ts lowerAnyIncDec)", "(exprs/unary.ts lowerAnyIncDec)"],
  [`${TEST}/wasm-u8a-loop.test.ts`, "(lower-exprs.ts islandElementRead)", "(lowering/exprs/element-access.ts islandElementRead)"],
  [`${TEST}/wasm-undefread.test.ts`, "frontend sites (lower-exprs.ts,", "frontend sites (lowering/exprs/expr-inner.ts,"],
  [`${TEST}/wasm-probe-chain.test.ts`, "(lower-exprs.ts heldProbes)", "(lowering/exprs/probes.ts heldProbes)"],
  [`${TEST}/wasm-emitter.test.ts`, "AMBIENT receiver (lower-exprs.ts's", "AMBIENT receiver (lowering/exprs/expr-inner.ts's"],
  [`${TEST}/wasm-emitter.test.ts`, "  // lower-exprs.ts) that does not admit", "  // lowering/exprs/to-string.ts) that does not admit"],
  ["tests/harness/wasm-differential.test.ts", "  // lower-exprs.ts and corpus 2470)", "  // lowering/exprs/element-write.ts and corpus 2470)"],
  ["SEMANTICS.md", "(a bare `numLit`, `lower-exprs.ts`)", "(a bare `numLit`, `lowering/exprs/expr-inner.ts`)"],
  ["SEMANTICS.md", "no further marker (`lower-exprs.ts`)", "no further marker (`lowering/exprs/expr-inner.ts`)"],
];
