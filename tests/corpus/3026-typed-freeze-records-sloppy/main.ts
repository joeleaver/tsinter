// Integrity levels of typed records in sloppy code (SEMANTICS.md S156): a
// file with no module syntax runs as CommonJS, where a refused write is
// skipped silently (the assignment still answers its right-hand side), a
// refused delete included. Defines and Object.assign still throw.

interface Cfg { name: string; size: number; tag?: string }

const cfg: Cfg = { name: "a", size: 1, tag: "t" };
Object.freeze(cfg);
const r = (cfg.size = 5);
console.log("assign answers", r, "kept", cfg.size);
cfg.name = "b";
console.log("name", cfg.name);
cfg.size++;
console.log("inc", cfg.size);
delete cfg.tag;
console.log("delete kept", cfg.tag);

const sealed: Cfg = { name: "s", size: 2, tag: "u" };
Object.seal(sealed);
sealed.size = 20;
delete sealed.tag;
console.log("sealed write", sealed.size, "delete kept", sealed.tag);

const bag: Record<string, number> = { a: 1 };
Object.preventExtensions(bag);
bag["b"] = 2;
console.log("bag", bag["b"] !== undefined, bag["a"], Object.isExtensible(bag));
delete bag["a"];
console.log("bag delete", bag["a"] !== undefined);
console.log("bag after", Object.isFrozen(bag), Object.isSealed(bag));

try {
  Object.assign(cfg, { size: 9 });
  console.log("assign ok");
} catch (e) {
  console.log("assign", e instanceof TypeError, (e as Error).message);
}

function bump(c: Cfg): number {
  c.size = c.size + 1;
  return c.size;
}
console.log("bump", bump(cfg), bump({ name: "n", size: 1 }));
