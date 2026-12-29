/* %main: the entry file's %init call (each init runs its own dependencies first). */
import type { Lowerer } from "../lowerer.js";
import { IrExpr, IrFunction, IrStmt, STRING, SrcLoc, VOID } from "../../../ir/nodes.js";
import { INSTANTIATION_WRITES } from "../module-tdz-guards.js";
import { ENTRY_NAME } from "../lower-api.js";
import { dynUndefinedExpr } from "../binding-types.js";

/** %main is just the entry's %init call: Node's whole module evaluation
   * order lives in the init functions themselves — each file's hoisted
   * import header runs its dependencies first (depth-first postorder by
   * nesting), CommonJS require statements call dependency inits inline in
   * their bodies, and the run-once guards turn every revisit (diamonds,
   * re-imports, re-requires) into a cache hit. */
  export function buildMain(L: Lowerer): IrFunction {
    const loc: SrcLoc = { file: L.entry.fileName, start: 0, end: 0 };
    const entryInit = L.initNameOf.get(L.entry);
    const isAsync = L.asyncInitFiles.has(L.entry);
    const initCall: IrExpr | null =
      entryInit !== undefined
        ? {
            kind: "call",
            callee: entryInit,
            args: [],
            type: isAsync ? { kind: "promise", inner: VOID } : VOID,
            loc,
          }
        : null;
    // Module-scope `var` hoisting: undefined-armed var globals hold the
    // interned undefined from INSTANTIATION — before any module evaluates
    // (checked-dynamic var globals hold the dyn undefined the same way).
    // Assigning them at their own module's entry instead would erase a
    // write that code of an import cycle made before the module ran (Node
    // keeps it: a `var` with no initializer stores nothing when it runs).
    const varInits: IrStmt[] = [];
    for (const gs of L.varGlobalEntryInits.values()) {
      for (const g of gs) {
        const wrapped = g.type.kind === "dyn" ? dynUndefinedExpr(loc) : L.unassignedGlobalInit(g.type, loc);
        if (wrapped) {
          const init: IrStmt = { kind: "assign", localId: g.id, value: wrapped, loc };
          // GH #256: not a source write — the TDZ pass leaves it unguarded
          INSTANTIATION_WRITES.add(init);
          varInits.push(init);
        }
      }
    }
    const body: IrStmt[] =
      initCall !== null
        ? [...varInits, {
            kind: "exprStmt",
            expr: isAsync
              ? { kind: "awaitExpr", value: initCall, type: VOID, loc }
              : initCall,
            loc,
          }]
        : [];
    // Node's startup refusal (a resolution the graph carries that Node
    // rejects — preflight's Node-order resolution walk — or the module-
    // LINK SyntaxError of a named import of a CommonJS export its lexer
    // cannot detect — cjsNamedImportLinkCheck): the graph is refused
    // before ANY module evaluates, so %main opens with exactly that throw
    // (message and error class both Node's) and the entry init below it
    // never runs. The init still lowers — the program must otherwise
    // compile, exactly like Node parses every module before its
    // fetch/instantiate phases refuse the graph.
    if (L.startupCrash !== null) {
      const crashLoc: SrcLoc = L.startupCrash.loc;
      body.unshift({
        kind: "throw",
        value: {
          kind: "libCall",
          fn: "error.new",
          args: [{ kind: "strLit", value: L.startupCrash.message, type: STRING, loc: crashLoc }],
          type: { kind: "object", className: L.startupCrash.className },
          loc: crashLoc,
        },
        loc: crashLoc,
      });
    }
    return {
      name: ENTRY_NAME,
      params: [],
      returnType: VOID,
      locals: [],
      body,
      ...(isAsync ? { async: true as const } : {}),
      loc,
    };
  }
