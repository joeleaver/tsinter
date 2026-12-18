/* GH #683: the throws whose value nothing can read. A throw names a
 * lifter (frontend lowering/stmts/throw-value.ts) so that a catch reading
 * the caught value dynamically can see it; a throw whose every catcher
 * drops the value needs none, and keeps none. Which throws those are is
 * decided by the throw's own catchers alone, never by what other catches
 * in the program do: a program that reads one caught value dynamically
 * does not make every other thrown value visible (the width-copy pass
 * counts a built lifter as its type's escape, so an unneeded lifter would
 * stop an S125 rest the program cannot see).
 *
 * Where a throw lands is the innermost try around it that has a catch
 * clause. That catch DROPS the value when it has no binding, or uses the
 * binding only in a `caughtTest` (`typeof e === "string"`,
 * `e instanceof C`: the value's kind and class, nothing in it) and in
 * rethrows (`throw e`) that land where the value is dropped in turn. A
 * throw with no catching try in its function leaves the function: it is
 * dropped when every call of the function lands where it is. Any other
 * catch can see the value. This is the greatest such assignment (a least
 * fixpoint of "seen"), so recursion through dropped calls stays dropped.
 * A function's callers are known only when every use of it is a direct
 * call, or it is a closure bound by a `const` (a nested function
 * declaration) whose every use is a call of that binding: an async
 * function or generator turns a throw into a rejection or an iterator's
 * throw, and a function value that goes anywhere else, a class's member
 * (virtual dispatch, the runtime's own calls), or one `hidden` says is
 * called from outside the program has callers this walk cannot see. */

type Rec = Record<string, unknown>;

interface Fn { name: string; body: unknown; async?: true; generator?: unknown }

/** Where a throw, call or rethrow lands: dropped ("D"), seen ("S"), out
 * of function f ("F" + f), or in catch k whose binding is only tested
 * and rethrown ("C" + k). */
type Pos = string;

/** Does catch body `body` use binding `id` only as a caughtTest's value
 * or a rethrow's? (Any other mention — a read, a capture — can show the
 * value.) */
function testsOnly(body: unknown, id: string): boolean {
  const scan = (n: unknown): boolean => {
    if (typeof n === "string") return n !== id;
    if (n === null || typeof n !== "object") return true;
    if (Array.isArray(n)) return n.every(scan);
    const r = n as Rec;
    if (r["kind"] === "rethrow" && r["localId"] === id) return true;
    if (r["kind"] === "caughtTest") {
      const v = r["value"] as Rec;
      if (v["kind"] === "varRef" && v["localId"] === id) return true;
    }
    for (const [k, v] of Object.entries(r)) if (k !== "type" && k !== "loc" && !scan(v)) return false;
    return true;
  };
  return scan(body);
}

/** Is the node at the top of `stack` (a varRef) the callee of a call of
 * its value — directly, or through the undefined guard
 * (exprs/undef-guards.ts `%undef.iter.<n>`, which answers its argument)? */
function calledAt(stack: readonly [Rec, string][]): boolean {
  let i = stack.length - 1;
  const [up, key] = stack[i]!;
  if (up["kind"] === "call" && key === "args" && (up["callee"] as string).startsWith("%undef.iter.")) i--;
  const [caller, ckey] = stack[i] ?? [];
  return caller?.["kind"] === "callValue" && ckey === "callee";
}

/** The throw nodes naming a lifter that no reader can see, by identity.
 * `hidden(name)`: function `name` has callers outside the IR's calls. */
export function unseenThrows(fns: readonly Fn[], hidden: (name: string) => boolean): Set<object> {
  const names = new Set(fns.map((f) => f.name));
  // What makes each position seen: the positions its value goes on to.
  const onward = new Map<Pos, Pos[]>();
  const edge = (from: Pos, to: Pos): void => {
    let list = onward.get(from);
    if (list === undefined) onward.set(from, (list = []));
    list.push(to);
  };
  const throws: { node: Rec; at: Pos }[] = [];
  const escaping = new Set<string>();
  // A closure bound by a varDecl: the binding, and where it is called.
  const bound = new Map<string, string>();
  const valueCalls: { id: string; at: Pos }[] = [];
  const otherUses = new Set<string>();
  let catches = 0;
  for (const f of fns) {
    const binding = new Map<string, Pos>();
    const stack: [Rec, string][] = [];
    const walk = (n: unknown, at: Pos): void => {
      if (n === null || typeof n !== "object") return;
      if (Array.isArray(n)) {
        for (const x of n) walk(x, at);
        return;
      }
      const r = n as Rec;
      const kind = r["kind"];
      if (kind === "tryCatch") {
        const catchBody = r["catchBody"] as unknown[] | null;
        const id = r["catchLocalId"] as string | null;
        let inner = at;
        if (catchBody !== null) {
          inner = id === null ? "D" : testsOnly(catchBody, id) ? `C${catches++}` : "S";
          if (id !== null && inner !== "S") binding.set(id, inner);
        }
        walk(r["tryBody"], inner);
        walk(catchBody, at);
        walk(r["finallyBody"], at);
        return;
      }
      if (kind === "rethrow") {
        const from = binding.get(r["localId"] as string);
        if (from !== undefined) edge(from, at);
        return;
      }
      if (kind === "throw" && typeof r["lift"] === "string") throws.push({ node: r, at });
      if (kind === "varRef") {
        const id = r["localId"] as string;
        if (calledAt(stack)) valueCalls.push({ id, at });
        else otherUses.add(id);
        return;
      }
      const init = r["init"] as Rec | null | undefined;
      const binds = kind === "varDecl" && init?.["kind"] === "closure";
      if (binds) bound.set(r["localId"] as string, init["fnName"] as string);
      for (const [k, v] of Object.entries(r)) {
        if (k === "type" || k === "loc") continue;
        if (typeof v === "string") {
          if (kind === "call" && k === "callee") edge(`F${v}`, at);
          else if (binds && k === "localId") continue;
          else if (names.has(v)) {
            // (A bound closure's calls are its binding's: judged below.)
            const top = stack[stack.length - 1];
            if (!(kind === "closure" && k === "fnName" && top?.[0]["kind"] === "varDecl" && top[1] === "init")) escaping.add(v);
          } else otherUses.add(v);
          continue;
        }
        // (A closure's captures carry the binding, not a use of it.)
        if (kind === "closure" && k === "captures") continue;
        stack.push([r, k]);
        walk(v, at);
        stack.pop();
      }
    };
    walk(f.body, `F${f.name}`);
  }
  // A bound closure is called only where its binding is: a binding never
  // assigned or read any other way.
  for (const [id, fn] of bound) if (otherUses.has(id)) escaping.add(fn);
  for (const { id, at } of valueCalls) {
    const fn = bound.get(id);
    if (fn !== undefined && !escaping.has(fn)) edge(`F${fn}`, at);
  }
  const seen = new Set<Pos>(["S"]);
  for (const f of fns) {
    const known = f.async === undefined && f.generator === undefined && !escaping.has(f.name) && !hidden(f.name) && onward.has(`F${f.name}`);
    if (!known) seen.add(`F${f.name}`);
  }
  for (let changed = true; changed;) {
    changed = false;
    for (const [from, tos] of onward) {
      if (!seen.has(from) && tos.some((t) => seen.has(t))) {
        seen.add(from);
        changed = true;
      }
    }
  }
  const out = new Set<object>();
  for (const t of throws) if (!seen.has(t.at)) out.add(t.node);
  return out;
}
