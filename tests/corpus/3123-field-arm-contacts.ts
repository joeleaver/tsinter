// The field-level dynamic arm (SEMANTICS.md S115's field-arm amendment):
// Playweft's contact sides. A record whose closure members take a typed
// object parameter is stored onto an array's extras table (Object.assign)
// and read back by reference; typed and dynamic callers share the argument.
interface PwField { readonly comp: number; readonly name: string; count: number }
interface PwContactSide { addOnce(f: PwField, amount: number): void; despawn(): void }
type Pair = readonly [number, number];
interface Contacts extends ReadonlyArray<Pair> { readonly first: PwContactSide; readonly second: PwContactSide }

let lastSeen: unknown = null;
const scope: boolean[] = [true, true, false];
const need = <H extends { name: string }>(h: H | null | undefined, verb: string, who = "objects"): H => {
  if (!h) throw new TypeError(who + "." + verb + " needs a field");
  return h;
};
const refuseWrite = (f: PwField, verb: string, who: string): void => {
  console.log("[refused]", who + "." + verb, f.name);
};

const contactSide = (pairs: readonly Pair[], which: 0 | 1, who: string): PwContactSide => {
  let adds = 0;
  const tally = (f: PwField, n: number): number => { adds++; f.count += n; return adds; };
  return {
    addOnce(f, amount) {
      need(f, "addOnce", who);
      if (!scope[f.comp]) return refuseWrite(f, "addOnce", who);
      lastSeen = f;
      for (const p of pairs) console.log(who, "add", f.name, p[which] + amount, tally(f, amount));
    },
    despawn() {
      console.log(who, "despawn", pairs.map((p) => p[which]).join(","));
    },
  };
};

const list = new Array<Pair>(2);
list[0] = [1, 2];
list[1] = [3, 4];
const sides: Contacts = Object.assign(list, {
  first: contactSide(list, 0, "contacts.first"),
  second: contactSide(list, 1, "contacts.second"),
});

const hp: PwField = { comp: 1, name: "hp", count: 0 };
sides.first.addOnce(hp, 5);
console.log(hp.count, lastSeen === hp, sides.first === sides.first);

const guest: any = sides;
guest.second.addOnce(hp, 1);
console.log(hp.count, lastSeen === hp);
const own = { comp: 0, name: "mine", count: 100 };
guest.first.addOnce(own, 2);
console.log(own.count, lastSeen === own);
guest.first.addOnce({ comp: 2, name: "locked", count: 0 }, 1);
try { guest.first.addOnce(null, 1); } catch (e) { console.log(String(e)); }
sides.second.despawn();
console.log(Object.keys(sides).join(","), typeof guest.first.addOnce, guest.first.addOnce.name, guest.first.addOnce.length);
console.log(sides);
