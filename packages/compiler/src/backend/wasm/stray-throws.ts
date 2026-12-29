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
 * its end. Who throws it, and who could read it, isn't asked. */
import { RUNTIME_ERROR_CLASSES, type IrModule, type IrType } from "../../ir/nodes.js";
import { libCallWhere } from "./assembler/reach/core.js";
import type { WModule } from "./smb/wir.js";

type Rec = Record<string, unknown>;

/** Gives a stream hooks of the program's: with it, or later (`r._read = …`,
 * also to one from Readable.from, which has none by itself). */
const GIVES_HOOKS = /^((readable|writable|duplex|transform|passthrough)\.(new|init)|stream\.set[A-Z])/;

/** Has the module the island engine? */
export const runsEngine = (mod: WModule): boolean => libCallWhere(mod, (fn) => fn === "island.eval");

/** Can a hook of one of the program's streams throw a value that is no Error?
 * `undefined` and `null` are such values too. `engine`: does the module
 * have the island engine? */
export function throwsStrays(mod: IrModule, engine: boolean): boolean {
  const bases = new Map((mod.classes ?? []).map((c) => [c.name, c.base]));
  const isError = (t: IrType): boolean => {
    if (t.kind !== "object") return false;
    for (let name: string | undefined = t.className; name !== undefined; name = bases.get(name)) {
      if (RUNTIME_ERROR_CLASSES.has(name)) return true;
    }
    return false;
  };
  let streams = false;
  let strays = engine;
  const thrown = (value: unknown): void => { strays ||= !isError((value as Rec)["type"] as IrType); };
  const walk = (v: unknown): void => {
    if (v === null || typeof v !== "object" || (streams && strays)) return;
    if (Array.isArray(v)) {
      for (const x of v) walk(x);
      return;
    }
    const rec = v as Rec;
    // `throws`: the type doesn't show that the value is an Error, or that the
    // statement is never reached (lowering writes such throws itself).
    if (rec["kind"] === "throw") {
      if (rec["throws"] === undefined) thrown(rec["value"]);
    }
    else if (rec["kind"] === "genResume" && rec["mode"] === "throw") thrown(rec["arg"]);
    else if (rec["kind"] === "libCall") streams ||= GIVES_HOOKS.test(rec["fn"] as string);
    for (const [key, x] of Object.entries(rec)) if (key !== "type" && key !== "loc") walk(x);
  };
  walk(mod.functions);
  return streams && strays;
}
