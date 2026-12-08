// A JavaScript class whose properties are its constructor's assignments:
// each one is a property only from its first assignment (SEMANTICS.md S156).
export class Pt {
  constructor(x, early) {
    if (early) Object.preventExtensions(this);
    this.x = x;
    this.y = x + 1;
    Object.freeze(this);
  }
}

export class Labeled extends Pt {
  label = "l";
}

// A property the constructor's init method may assign before the
// constructor's own assignment: a property from that first write.
export class Init {
  constructor(early) {
    this.init(early);
    Object.preventExtensions(this);
    this.q = "b";
  }
  init(early) {
    if (early) this.q = "a";
  }
}
