/* The ESM facade embedded beside each CommonJS module. */

/* Node synthesizes named exports for CommonJS modules imported from ESM by
 * LEXING the CJS source at link time: `exports.x =` / `module.exports.x =`
 * assignments, `module.exports = {…}` object literals including esbuild's
 * dead `0 && (module.exports = {…})` annotation,
 * `Object.defineProperty(exports, "x", …)`, `module.exports = require(…)`
 * re-export forwarding, and the tsc/babel star-copy patterns. scriptc
 * holds every embedded CJS source at BUILD time, so the same detection
 * runs here through cjs-lexer/lex.ts — the compiler's probed port of merve,
 * Node v24.15.0's vendored lexer. The npm package cjs-module-lexer is NOT
 * that lexer anymore and disagrees with it (a phantom "get" export for
 * `{ get a() {…} }` tables, missed `k: require(…)` value reexports), so
 * the port is the single source of truth for program CJS files and
 * embedded npm modules alike. */

/** The ESM facade for an embedded CommonJS module, matching Node's interop
 * exactly (verified against Node 24): `default` IS module.exports;
 * "module.exports" is a named alias for it (Node ships that export name);
 * every lexed name binds the exports object's OWN property when one exists
 * at facade evaluation (getters read once — a snapshot, like Node's
 * loop over the lexed set) and stays undefined otherwise (a lexed-but-
 * never-assigned name is a live binding of undefined, not an error;
 * inherited properties do NOT leak through, hence the hasOwnProperty
 * guard). Export names that aren't identifiers ("dash-name") use string
 * ModuleExportNames — every name does, uniformly; the locals are e0, e1, …
 * temps. */
export function cjsEsmFacadeSource(key: string, names: readonly string[]): string {
  const uniq = [...new Set(names)].filter((n) => n !== "default" && n !== "module.exports");
  const parts = [
    `const m=globalThis.__scr_require(${JSON.stringify(key)});`,
    `export default m;`,
  ];
  if (uniq.length > 0) parts.push(`const H=Object.prototype.hasOwnProperty;`);
  const bound = uniq.map((n, i) => {
    const name = JSON.stringify(n);
    parts.push(`let e${i};if(H.call(m,${name}))e${i}=m[${name}];`);
    return `,e${i} as ${name}`;
  });
  parts.push(`export{m as "module.exports"${bound.join("")}};`);
  return parts.join("\n");
}
