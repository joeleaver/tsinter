/* Which values surely are not missing, judged over the whole program: a
 * typed array, DataView, ArrayBuffer, URL or URLSearchParams that comes in
 * by a parameter, a result, a capture, a module variable or a class field is
 * there where everything the program gives it is (SEMANTICS.md S119, GH
 * #1199). So is one in a field of a record that only the program's own
 * literals make (records.ts). Such a value is read in loops, so a test that can be left out is.
 *
 * All of them are taken to be there at first, and one that is given a value
 * that may be missing is taken out until none is left to take. A module
 * variable or a field is one only where it is written before anything can
 * read it. */
import type { IrClassDef, IrExpr, IrFunction, IrLibFn, IrModule, IrType } from "../../../ir/nodes.js";
import { isPresent, presentLocals, recordKey, type Across } from "./proof.js";
import { ownRecords } from "./records.js";

type Node = Record<string, unknown> & { kind?: string };

/** The kinds judged this way. */
export const JUDGED_ACROSS: ReadonlySet<IrType["kind"]> = new Set(["bytes", "arraybuffer", "url", "searchParams", "generator"]);
const judged = (type: IrType | undefined): boolean => type !== undefined && JUDGED_ACROSS.has(type.kind);

export interface ModuleProof {
  /** isPresent for the expressions of `fn`. */
  of(fn: IrFunction): (e: IrExpr) => boolean;
  /** Is the local of `fn` written once, where it is declared or given? */
  once(fn: IrFunction, id: string): boolean;
  /** Does the field read (`fieldGet`, `recordGet`) hold a value from the
   * first one written to it on? */
  kept(read: Node): boolean;
  /** Does the function surely answer a value? */
  answers(name: string): boolean;
  /** Does a read past an array's end answer undefined? */
  missReads: boolean;
}

/** More rounds than any program was seen to need; what is not settled then
 * is taken to be missing. */
const ROUNDS = 40;

/** The library functions whose listener gets the chunks the runtime reads
 * from outside, and nothing else: each is a Buffer it just made, and the
 * program can't get the listener back. (Not a stream's of the program's own,
 * nor `emit("data", x)`: those hand on what the program gave them.) */
const HANDS_CHUNKS: ReadonlySet<unknown> = new Set<IrLibFn>(["stdin.onData", "stream.onData", "net.sockOnData", "http.reqOnData"]);

const eachNode = (n: unknown, f: (node: Node) => void): void => {
  if (n === null || typeof n !== "object") return;
  if (Array.isArray(n)) return n.forEach((x) => eachNode(x, f));
  f(n as Node);
  for (const key of Object.keys(n)) if (key !== "type" && key !== "loc") eachNode((n as Node)[key], f);
};

/** A call of one answers its generator, whatever its body returns. */
const isGenerator = (fn: IrFunction): boolean => (fn as { generator?: unknown }).generator !== undefined;

const at = (fn: string, id: string): string => `${fn}\0${id}`;

export function proveModule(mod: IrModule): ModuleProof {
  let found = false;
  for (const fn of mod.functions) eachNode(fn.body, (n) => (found ||= judged(n["type"] as IrType | undefined)));
  if (!found) {
    const alone = new Map<IrFunction, (e: IrExpr) => boolean>();
    // (once.ts asks for tuples and records too)
    let written: ReadonlySet<string> | null = null;
    return {
      of(fn) {
        let ask = alone.get(fn);
        if (ask === undefined) {
          let locals: ReadonlySet<string> | null = null;
          alone.set(fn, (ask = (e) => isPresent(e, (locals ??= presentLocals(fn)))));
        }
        return ask;
      },
      once: (fn, id) => writtenOnce((written ??= writtenLocals(mod, new Map(mod.functions.map((f) => [f.name, f])))), fn, id),
      kept: () => false,
      answers: () => false,
      missReads: mod.undefSlots === true,
    };
  }
  const byName = new Map(mod.functions.map((fn) => [fn.name, fn]));
  const written = writtenLocals(mod, byName);
  const classes = new Map((mod.classes ?? []).map((c) => [c.name, c]));
  const across: Across = { given: new Set(), results: new Set(), globals: new Set(), fields: new Set(), kept: new Set(), fieldKey: (name, field) => fieldKey(classes, name, field) };
  const recordFields = start(mod, byName, classes, across);

  const shared = (fn: IrFunction): ReadonlySet<string> =>
    new Set(fn.locals.filter((l) => l.boxed === true && l.tdz !== true && judged(l.type) && !written.has(at(fn.name, l.id))).map((l) => l.id));
  const givenTo = (fn: IrFunction): ReadonlySet<string> =>
    new Set([...fn.params, ...(fn.captures ?? [])].map((p) => p.localId).filter((id) => across.given.has(at(fn.name, id))));
  const localsOf = (fn: IrFunction): ReadonlySet<string> =>
    presentLocals(fn, (e, locals) => isPresent(e, locals, across), { given: givenTo(fn), shared: shared(fn) });

  const methods = new Map<string, IrFunction[]>();
  for (const fn of mod.functions) {
    const cls = classOf(fn.name, classes);
    if (cls === null) continue;
    const method = fn.name.slice(cls.length + 2);
    methods.set(method, [...(methods.get(method) ?? []), fn]);
  }
  /** Takes out what `fn` gives a value that may be missing. */
  const settle = (fn: IrFunction): boolean => {
    let changed = false;
    const locals = localsOf(fn);
    const drop = (from: Set<string>, key: string): void => void (from.delete(key) && (changed = true));
    const dropField = (key: string): void => {
      drop(across.fields, key);
      drop(across.kept, key);
    };
    const ask = (value: unknown): boolean => value !== null && value !== undefined && isPresent(value as IrExpr, locals, across);
    const give = (to: IrFunction | undefined, args: readonly unknown[], from: number): void =>
      to?.params.forEach((p, i) => {
        if (i >= from && judged(p.type) && !ask(args[i - from])) drop(across.given, at(to.name, p.localId));
      });
    eachNode(fn.body, (n) => {
      switch (n.kind) {
        case "call":
          return give(byName.get(n["callee"] as string), n["args"] as unknown[], 0);
        case "virtualCall":
          for (const to of methods.get(n["method"] as string) ?? []) give(to, n["args"] as unknown[], 0);
          return;
        case "new":
          return give(byName.get(`%${n["className"] as string}.constructor`), n["args"] as unknown[], 1);
        case "closure": {
          const to = byName.get(n["fnName"] as string);
          (n["captures"] as string[]).forEach((id, i) => {
            const own = to?.captures?.[i];
            if (own !== undefined && judged(own.type) && !locals.has(id)) drop(across.given, at(to!.name, own.localId));
          });
          return;
        }
        case "return":
          if (!isGenerator(fn) && judged(fn.returnType) && !ask(n["value"])) drop(across.results, fn.name);
          return;
        case "assign":
        case "assignExpr":
          if (across.globals.has(n["localId"] as string) && !ask(n["value"])) drop(across.globals, n["localId"] as string);
          return;
        case "fieldSet": {
          const key = across.fieldKey(n["className"] as string, n["field"] as string);
          if (across.kept.has(key) && !ask(n["value"])) dropField(key);
          return;
        }
        case "recordSet": {
          const key = recordKey(n["shapeId"] as string, n["field"] as string);
          if (across.kept.has(key) && (n["delete"] === true || !ask(n["value"]))) dropField(key);
          return;
        }
        case "recordLit": {
          const id = (n["type"] as IrType & { kind: "record" }).shapeId;
          for (const field of recordFields.get(id) ?? []) {
            const given = (n["fields"] as { name: string; value: IrExpr; drop?: true; live?: true }[]).filter((f) => f.name === field && f.drop !== true);
            if (given.length === 0 || !given.every((f) => f.live !== true && ask(f.value))) drop(across.fields, recordKey(id, field));
          }
          return;
        }
      }
    });
    return changed;
  };
  let rounds = 0;
  for (let changed = true; changed; ) {
    changed = false;
    for (const fn of mod.functions) if (settle(fn)) changed = true;
    if (changed && ++rounds === ROUNDS) {
      for (const all of [across.given, across.results, across.globals, across.fields, across.kept]) (all as Set<string>).clear();
      break;
    }
  }

  const asked = new Map<string, ReadonlySet<string>>();
  return {
    of: (fn) => (e) => {
      let locals = asked.get(fn.name);
      if (locals === undefined) asked.set(fn.name, (locals = localsOf(fn)));
      return isPresent(e, locals, across);
    },
    once: (fn, id) => writtenOnce(written, fn, id),
    kept: (read) =>
      across.kept.has(read.kind === "fieldGet" ? across.fieldKey(read["className"] as string, read["field"] as string) : recordKey(read["shapeId"] as string, read["field"] as string)),
    answers: (name) => across.results.has(name),
    missReads: mod.undefSlots === true,
  };
}

const writtenOnce = (written: ReadonlySet<string>, fn: IrFunction, id: string): boolean =>
  !written.has(at(fn.name, id)) && (id === "this.0" || fn.locals.some((l) => l.id === id && l.tdz !== true));

/** The locals some statement assigns after their declaration, a captured one
 * wherever it is captured. */
function writtenLocals(mod: IrModule, byName: ReadonlyMap<string, IrFunction>): ReadonlySet<string> {
  const written = new Set<string>();
  const pairs: [string, string][] = [];
  for (const fn of mod.functions) {
    eachNode(fn.body, (n) => {
      if (n.kind === "varDecl" || n.kind === "varRef") return;
      if (n.kind === "closure") {
        const to = byName.get(n["fnName"] as string);
        (n["captures"] as string[]).forEach((id, i) => {
          const own = to?.captures?.[i];
          if (own !== undefined) pairs.push([at(fn.name, id), at(to!.name, own.localId)]);
        });
        return;
      }
      // Any other node that names a local may write it.
      for (const [key, v] of Object.entries(n)) if (key !== "kind" && typeof v === "string") written.add(at(fn.name, v));
    });
  }
  for (let changed = true; changed; ) {
    changed = false;
    for (const [a, b] of pairs) {
      if (written.has(a) === written.has(b)) continue;
      written.add(a).add(b);
      changed = true;
    }
  }
  return written;
}

/** The class a function `%<class>.<member>` belongs to. (Its name may have dots.) */
function classOf(name: string, classes: ReadonlyMap<string, IrClassDef>): string | null {
  if (!name.startsWith("%")) return null;
  for (let dot = name.lastIndexOf("."); dot > 0; dot = name.lastIndexOf(".", dot - 1)) if (classes.has(name.slice(1, dot))) return name.slice(1, dot);
  return null;
}

/** A field, by the class that declares it. */
function fieldKey(classes: ReadonlyMap<string, IrClassDef>, name: string, field: string): string {
  let owner = name;
  for (let c = classes.get(name); c !== undefined; c = c.base === undefined || c.base === null ? undefined : classes.get(c.base)) {
    if (c.fields.some((f) => f.name === field)) owner = c.name;
  }
  return `${owner}\0${field}`;
}

/** Everything that may be there: what only the program itself gives, and
 * what is written before it can be read. Answers the judged fields of the
 * records, by shape. */
function start(mod: IrModule, byName: ReadonlyMap<string, IrFunction>, classes: ReadonlyMap<string, IrClassDef>, into: Across): ReadonlyMap<string, string[]> {
  // Functions reached by a value, or from outside the program.
  const values = new Set<string>();
  const classValues = new Set<string>();
  let dynamic = false;
  const { functions } = mod;
  const strings = (v: unknown): void => {
    if (typeof v === "string") values.add(v);
    else if (v !== null && typeof v === "object") Object.values(v).forEach(strings);
  };
  for (const [key, v] of Object.entries(mod)) if (key !== "functions" && key !== "classes") strings(v);
  values.delete(mod.entry);
  const listeners = new Set<Node>();
  for (const fn of functions) {
    eachNode(fn.body, (n) => {
      if (n.kind === "libCall" && HANDS_CHUNKS.has(n["fn"])) for (const arg of n["args"] as Node[]) if (arg.kind === "closure") listeners.add(arg);
      // A node that names a function may run it, with what it doesn't show.
      if (n.kind !== "call" && !listeners.has(n)) for (const v of Object.values(n)) if (typeof v === "string" && byName.has(v)) values.add(v);
      if (n.kind === "classRef") classValues.add(n["className"] as string);
      else if (n.kind === "dynFrom" || n.kind?.startsWith("js") === true) {
        const of = (n["value"] as { type?: IrType } | undefined)?.type?.kind;
        if (n.kind !== "jsonStringify" && of !== "f64" && of !== "string" && of !== "bool") dynamic = true;
      }
    });
  }
  const given = into.given as Set<string>;
  for (const fn of functions) {
    // A closure's captures come from the places that make it.
    for (const c of fn.captures ?? []) if (judged(c.type)) given.add(at(fn.name, c.localId));
    if (isGenerator(fn) ? fn.async !== true : judged(fn.returnType) && fn.async !== true) (into.results as Set<string>).add(fn.name);
    if (values.has(fn.name)) continue;
    const cls = classOf(fn.name, classes);
    if (cls !== null && (dynamic || classValues.size > 0)) continue;
    for (const p of fn.params) if (judged(p.type)) given.add(at(fn.name, p.localId));
  }
  startGlobals(mod, byName, classes, into.globals as Set<string>);
  const recordFields = new Map<string, string[]>();
  if (dynamic) return recordFields;
  for (const cls of classes.values()) startFields(cls, byName, classes, into);
  const own = ownRecords(mod, eachNode);
  for (const shape of mod.records ?? []) {
    const names = own.has(shape.id) ? shape.fields.filter((f) => judged(f.type)).map((f) => f.name) : [];
    if (names.length === 0) continue;
    recordFields.set(shape.id, names);
    for (const name of names) {
      into.fields.add(recordKey(shape.id, name));
      into.kept.add(recordKey(shape.id, name));
    }
  }
  return recordFields;
}

/** The module variables assigned at the top of their module's own code, with
 * nothing before that could run a function that reads them. */
function startGlobals(mod: IrModule, byName: ReadonlyMap<string, IrFunction>, classes: ReadonlyMap<string, IrClassDef>, into: Set<string>): void {
  const globals = new Set((mod.globals ?? []).filter((g) => judged(g.type)).map((g) => g.id));
  if (globals.size === 0) return;
  const members = new Map<string, string[]>();
  for (const name of byName.keys()) {
    const cls = classOf(name, classes);
    if (cls !== null) members.set(cls, [...(members.get(cls) ?? []), name]);
  }
  /** What the code run so far may have read, itself or in a function it names. */
  const read = new Set<string>();
  const reached = new Set<string>();
  const run = (n: unknown): void =>
    eachNode(n, (node) => {
      for (const [key, v] of Object.entries(node)) {
        if (typeof v !== "string" || key === "kind") continue;
        if (globals.has(v) && node.kind !== "assign") read.add(v);
        for (const name of byName.has(v) ? [v] : (members.get(v) ?? [])) {
          if (reached.has(name)) continue;
          reached.add(name);
          run(byName.get(name)!.body);
        }
      }
    });
  const statements = (list: readonly unknown[], depth: number): void => {
    for (const s of list as Node[]) {
      const call = s.kind === "exprStmt" ? (s["expr"] as Node) : null;
      const init = call?.kind === "call" && (call["callee"] as string).startsWith("%init") && (call["args"] as unknown[]).length === 0 ? byName.get(call["callee"] as string) : undefined;
      if (init !== undefined && init.async !== true && depth < 2 && !reached.has(init.name)) {
        reached.add(init.name);
        statements(init.body, depth + 1);
      } else if (s.kind === "assign") {
        run(s["value"]);
        const id = s["localId"] as string;
        if (globals.has(id) && !read.has(id)) into.add(id);
      } else {
        run(s);
      }
    }
  };
  statements(byName.get(mod.entry)?.body ?? [], 0);
}

/** The fields of `cls` its constructor sets before its instance can be seen. */
function startFields(cls: IrClassDef, byName: ReadonlyMap<string, IrFunction>, classes: ReadonlyMap<string, IrClassDef>, into: Across): void {
  const own = cls.fields.filter((f) => judged(f.type) && into.fieldKey(cls.name, f.name) === `${cls.name}\0${f.name}`).map((f) => f.name);
  if (own.length === 0) return;
  for (const name of own) into.kept.add(`${cls.name}\0${name}`);
  const ctor = byName.get(`%${cls.name}.constructor`);
  if (ctor === undefined) return;
  const left = new Set(own);
  for (const s of ctor.body as unknown as Node[]) {
    if (!quiet(s, left, byName, classes, 0)) return;
    if (s.kind === "fieldSet" && (s["obj"] as Node)["localId"] === "this.0" && left.delete(s["field"] as string)) {
      (into.fields as Set<string>).add(`${cls.name}\0${s["field"] as string}`);
    }
  }
}

/** Does the statement keep `this` to itself, end no function early, and read
 * none of `unset`? A `super()` does where the base's constructor does. */
function quiet(s: unknown, unset: ReadonlySet<string>, byName: ReadonlyMap<string, IrFunction>, classes: ReadonlyMap<string, IrClassDef>, depth: number): boolean {
  let ok = true;
  const visit = (n: unknown): void => {
    if (!ok || n === null || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(visit);
    const node = n as Node;
    if (node.kind === "varRef" && node["localId"] === "this.0") return void (ok = false);
    if (node.kind === "return" || (node.kind === "closure" && (node["captures"] as string[]).includes("this.0"))) return void (ok = false);
    const args = node["args"] as Node[] | undefined;
    if (node.kind === "call" && args?.[0]?.["localId"] === "this.0" && classes.has((node["callee"] as string).slice(1, -".constructor".length))) {
      const base = byName.get(node["callee"] as string);
      if (base === undefined || depth > 20 || !base.body.every((b) => quiet(b, unset, byName, classes, depth + 1))) return void (ok = false);
      return args.slice(1).forEach(visit);
    }
    const onThis = (node.kind === "fieldGet" || node.kind === "fieldSet" || node.kind === "fieldIncDec") && (node["obj"] as Node)["localId"] === "this.0";
    if (onThis && node.kind !== "fieldSet" && unset.has(node["field"] as string)) return void (ok = false);
    for (const key of Object.keys(node)) if (key !== "type" && key !== "loc" && !(onThis && key === "obj")) visit(node[key]);
  };
  visit(s);
  return ok;
}
