// Integrity levels during construction (SEMANTICS.md S156): a field is a
// property only from its define, so after a base constructor froze, sealed
// or prevented extensions of `this`, a write to a subclass's field before
// that field's define adds a property (and throws), the define itself
// throws, a half-built instance keeps only the fields defined so far, and
// the queries answer from those.
export {};

const err = (label: string, f: () => void): void => {
  try {
    f();
    console.log(label, "ok");
  } catch (e) {
    console.log(label, e instanceof TypeError, (e as Error).message);
  }
};

// The window: code the base constructor runs after the seal, before the
// subclass's field definitions.
let sealedLeak: SealBase | null = null;
class SealBase {
  tag = "base";
  constructor() {
    Object.seal(this);
    sealedLeak = this;
    this.touch();
  }
  touch(): void {}
}
class SealSub extends SealBase {
  label = "sub";
  touch(): void {
    err("seal window own", () => { this.label = "early"; });
    err("seal window base", () => { this.tag = "changed"; });
    console.log("seal window reads", this.tag, this.label);
  }
}
err("seal construct", () => { new SealSub(); });
const sl = sealedLeak!;
if (sl instanceof SealSub) {
  console.log("seal leak", sl.tag, sl.label, Object.isSealed(sl), Object.isFrozen(sl), Object.isExtensible(sl));
  err("seal leak write own", () => { sl.label = "late"; });
  err("seal leak write base", () => { sl.tag = "late"; });
  console.log("seal leak after", sl.tag, sl.label);
}

// preventExtensions: the same, and a leaked instance with no field defined
// is sealed and frozen too.
let peLeak: PeBase | null = null;
class PeBase {
  constructor() {
    Object.preventExtensions(this);
    peLeak = this;
    this.touch();
  }
  touch(): void {}
}
class PeSub extends PeBase {
  name = "n";
  touch(): void {
    err("pe window", () => { this.name = "early"; });
  }
}
err("pe construct", () => { new PeSub(); });
const pl = peLeak!;
if (pl instanceof PeSub) {
  console.log("pe leak", pl.name, Object.isExtensible(pl), Object.isSealed(pl), Object.isFrozen(pl));
  err("pe leak write", () => { pl.name = "late"; });
}

// freeze: an absent field is an add, a present one is read-only.
let frozenLeak: FrozenBase | null = null;
class FrozenBase {
  kind = "k";
  constructor() {
    Object.freeze(this);
    frozenLeak = this;
  }
}
class FrozenSub extends FrozenBase {
  extra = "e";
}
err("freeze construct", () => { new FrozenSub(); });
const fl = frozenLeak!;
if (fl instanceof FrozenSub) {
  err("freeze leak absent", () => { fl.extra = "x"; });
  err("freeze leak present", () => { fl.kind = "x"; });
  console.log("freeze leak", fl.kind, fl.extra, Object.isFrozen(fl));
}
// The base alone constructs, and its instances freeze as before.
const fb = new FrozenBase();
err("freeze base write", () => { fb.kind = "y"; });

// Caught inside the window: construction goes on and fails at the define.
class CatchBase {
  log: string[] = [];
  constructor() {
    Object.preventExtensions(this);
    this.fill();
  }
  fill(): void {}
}
class CatchSub extends CatchBase {
  item = "i";
  fill(): void {
    try {
      this.item = "early";
    } catch (e) {
      this.log.push((e as Error).message);
    }
    console.log("caught in window", this.log.join("|"), this.item);
  }
}
err("catch construct", () => { new CatchSub(); });

// Three levels: the middle class's fields are defined, the leaf's are not.
let midLeak: Top | null = null;
class Top {
  a = "a";
}
class Middle extends Top {
  b = "b";
  constructor() {
    super();
    Object.seal(this);
    midLeak = this;
    this.probe();
  }
  probe(): void {}
}
class Leaf extends Middle {
  c = "c";
  probe(): void {
    err("three a", () => { this.a = "A"; });
    err("three b", () => { this.b = "B"; });
    err("three c", () => { this.c = "C"; });
    console.log("three reads", this.a, this.b, this.c);
  }
}
err("three construct", () => { new Leaf(); });
const ml = midLeak!;
if (ml instanceof Leaf) console.log("three leak", ml.a, ml.b, ml.c, Object.isSealed(ml), Object.isFrozen(ml));
const m = new Middle();
console.log("middle", m.a, m.b, Object.isSealed(m), Object.isFrozen(m));

// A freeze inside a field initializer: the earlier fields are properties,
// the later ones are not.
let initLeak: InInit | null = null;
class InInit {
  first = "1";
  second = ((): string => {
    Object.seal(this);
    initLeak = this;
    err("init window first", () => { this.first = "one"; });
    err("init window third", () => { this.third = "three"; });
    return "2";
  })();
  third = "3";
}
err("init construct", () => { new InInit(); });
const il = initLeak!;
console.log("init leak", il.first, il.second, il.third, Object.isSealed(il), Object.isFrozen(il));

// A `declare`d field is a property only from its first assignment.
class Declared {
  declare d: string;
  constructor(early: boolean) {
    if (early) Object.preventExtensions(this);
    this.d = "d";
    Object.freeze(this);
  }
}
err("declare early", () => { new Declared(true); });
const dl = new Declared(false);
err("declare frozen", () => { dl.d = "x"; });
console.log("declare", dl.d, Object.isFrozen(dl));
