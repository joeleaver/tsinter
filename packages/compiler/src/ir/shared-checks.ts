/* Which modules are built without the shared checks of their runtime calls
 * (GH #1051, SEMANTICS.md S175).
 *
 * Node gives whatever a stream's `_read`, `_final` or `_destroy` threw to the
 * stream's 'error' listeners, and the call that ran the hook ends normally. A
 * stream's error slot here holds an Error only, so a value that is none stays
 * pending after that call. Checked there, it would end a function that runs on
 * in Node. So a program that makes a stream and throws such a value anywhere,
 * or runs code in the engine (whose throws nothing here can type), is built as
 * before the shared checks: the function runs on, and the value is raised at
 * its end. Who throws it, and who could read it, isn't asked.
 *
 * Such a program gets no check for a missing Map, Set, bigint or symbol either
 * (GH #1199, S119), whose errors callers would have to know of. The lowering
 * decides that for all of them (IrModule.uncheckedMissing). */
import { RUNTIME_ERROR_CLASSES, type IrModule, type IrType } from "./nodes.js";

type Rec = Record<string, unknown>;

/** Are the checks written in the one shared place (backend/wasm/assembler/
 * errors/runtime-calls.ts)? On for every family together: with one call left
 * unchecked, a check after another call would raise its exception there. Only
 * a test turns them off for every module. */
export const SHARED_CHECKS: { on: boolean } = { on: true };

/** Is `mod` built with the shared checks? `engine`: has it the island engine?
 * The emitter asks for the engine its reachable code uses. The lowering
 * (`runsEngine`) takes any use, so a module it lowers for the checks always
 * has them. */
export function hasSharedChecks(mod: IrModule, engine: () => boolean): boolean {
  return SHARED_CHECKS.on && !throwsStrays(mod, engine);
}

/** Does any function of `mod` run code in the island engine? */
export function runsEngine(mod: IrModule): boolean {
  let found = false;
  visitNodes(mod.functions, (rec) => (found ||= rec["kind"] === "libCall" && rec["fn"] === "island.eval"));
  return found;
}

/** Shows `see` every node in `v`, until it answers true. */
function visitNodes(v: unknown, see: (rec: Rec) => boolean): boolean {
  if (v === null || typeof v !== "object") return false;
  if (Array.isArray(v)) return v.some((x) => visitNodes(x, see));
  if (see(v as Rec)) return true;
  return Object.entries(v).some(([key, x]) => key !== "type" && key !== "loc" && visitNodes(x, see));
}

/** Gives a stream hooks of the program's: with it, or later (`r._read = …`,
 * also to one from Readable.from, which has none by itself). */
const GIVES_HOOKS = /^((readable|writable|duplex|transform|passthrough)\.(new|init)|stream\.set[A-Z])/;

/** Can a hook of one of the program's streams throw a value that is no Error?
 * `undefined` and `null` are such values too. */
function throwsStrays(mod: IrModule, engine: () => boolean): boolean {
  const bases = new Map((mod.classes ?? []).map((c) => [c.name, c.base]));
  const isError = (t: IrType): boolean => {
    if (t.kind !== "object") return false;
    for (let name: string | undefined = t.className; name !== undefined; name = bases.get(name)) {
      if (RUNTIME_ERROR_CLASSES.has(name)) return true;
    }
    return false;
  };
  let streams = false;
  let strays = false;
  const thrown = (value: unknown): void => { strays ||= !isError((value as Rec)["type"] as IrType); };
  visitNodes(mod.functions, (rec) => {
    // `throws`: the type doesn't show that the value is an Error, or that the
    // statement is never reached (lowering writes such throws itself).
    if (rec["kind"] === "throw") {
      if (rec["throws"] === undefined) thrown(rec["value"]);
    }
    else if (rec["kind"] === "genResume" && rec["mode"] === "throw") thrown(rec["arg"]);
    else if (rec["kind"] === "libCall") streams ||= GIVES_HOOKS.test(rec["fn"] as string);
    return streams && strays;
  });
  return streams && (strays || engine());
}
