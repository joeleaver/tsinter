// Integrity levels during construction of a JavaScript class (SEMANTICS.md
// S156): a constructor-assigned property is absent until its assignment,
// so on a non-extensible instance that assignment adds a property, and a
// subclass's field define after the freeze throws. A property an init
// method assigns first is a property from that write.
import { Init, Labeled, Pt } from "./pt.js";

const err = (label: string, f: () => void): void => {
  try {
    f();
    console.log(label, "ok");
  } catch (e) {
    console.log(label, e instanceof TypeError, (e as Error).message);
  }
};

err("js early", () => { new Pt(1, true); });
const p = new Pt(2, false);
err("js frozen", () => { p.x = 5; });
console.log("js", Object.isFrozen(p), p.x, p.y);
err("js subclass", () => { new Labeled(3, false); });
const i = new Init(true);
console.log("js init", i.q, Object.isSealed(i), Object.isExtensible(i));
err("js init late", () => { new Init(false); });
