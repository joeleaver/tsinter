import tseslint from "typescript-eslint";

/* The 5.9.3 parser islands: the ONLY files that may import typescript5
 * (the alias pinning the old compiler). Everything else lives in the
 * 7.0.2 world — the two worlds' enums are renumbered and their nodes are
 * not interchangeable, so a stray cross-import is a correctness bug, not
 * a style problem. */
const TS5_ISLANDS = [
  "packages/compiler/src/frontend/npm/module-specifiers.ts",
  "packages/compiler/src/frontend/cjs-lexer.ts",
  "packages/compiler/src/frontend/lowering/lower-comptime.ts",
  "packages/compiler/src/frontend/ts7/world-check.ts",
  // The provenance prescan parses files BEFORE any program world exists
  // (the bare-import walk that decides what to fetch) — a parser island
  // exactly like npm/module-specifiers.ts's specifier scan.
  "packages/compiler/src/frontend/provenance.ts",
  // The bundler-emitted-CJS export rewrite runs inside the fs shadow,
  // BEFORE the 7.0.2 program reads the file — a text→text parser island
  // beside cjs-lexer.ts (only strings cross its boundary).
  "packages/compiler/src/frontend/npm-static-rewrite.ts",
  "packages/compiler/src/frontend/npm-static-rewrite/cjs-shapes.ts",
  "packages/compiler/src/frontend/npm-static-rewrite/to-esm-interop.ts",
  // Dev-runner resolution (SEMANTICS.md S130): tsconfig JSONC read with
  // the same 5.9.3 reader the oracle's loader uses (strings only), and the
  // source-graph scan that runs BEFORE the 7.0.2 program exists (the
  // checker's exact "paths" come out of it).
  "packages/compiler/src/frontend/dev-resolve.ts",
  "packages/compiler/src/frontend/dev-graph.ts",
];

const ts5Fence = {
  group: ["typescript5", "typescript5/*"],
  // The message names every island from the list itself, so it can't go stale.
  message: `typescript5 (the 5.9.3 island alias) is only for the parser islands (${TS5_ISLANDS.map((f) => f.replace("packages/compiler/src/frontend/", "")).join(", ")}) — everything else is the 7.0.2 world; the worlds never mix`,
};
/* The source world (frontend/world/, docs/design/location-independent-bytes.md
 * §4.1) is the frontend's only way to the file system: a read anywhere else
 * would bypass the compile's world and its names. */
const fsFence = {
  group: ["fs", "fs/*", "node:fs", "node:fs/*"],
  message: "frontend code reads files through its compile's source world (frontend/world/source-world.ts: currentWorld()), never node:fs directly",
};
const frontendFence = {
  group: ["**/frontend/*", "**/frontend/**"],
  message: "backend must not import frontend — the IR is the only interface",
};
const backendFence = {
  group: ["**/backend/*", "**/backend/**"],
  message: "frontend must not import backend — the IR is the only interface",
};

/* NOTE: no-restricted-imports does not MERGE across matching config
 * blocks — the last matching block replaces the whole rule config. Every
 * block below therefore carries its complete pattern set. */
export default tseslint.config(
  ...tseslint.configs.recommended,
  {
    // The IR is the only interface between frontend and backend.
    files: ["packages/compiler/src/backend/**"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [frontendFence, ts5Fence] }],
    },
  },
  {
    files: ["packages/compiler/src/frontend/**"],
    ignores: TS5_ISLANDS,
    rules: {
      "no-restricted-imports": ["error", { patterns: [backendFence, ts5Fence, fsFence] }],
    },
  },
  {
    files: TS5_ISLANDS,
    rules: {
      "no-restricted-imports": ["error", { patterns: [backendFence, fsFence] }],
    },
  },
  {
    files: ["packages/compiler/src/frontend/world/**"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [backendFence, ts5Fence] }],
    },
  },
  {
    // Everything in the compiler outside frontend/backend (ir, diagnostics,
    // index) is 7.0.2-world too.
    files: ["packages/compiler/src/**"],
    ignores: ["packages/compiler/src/frontend/**", "packages/compiler/src/backend/**"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [ts5Fence] }],
    },
  },
);
