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
