// @exit: 1
// A named import without `type` of an export that is only a type: Node
// keeps the import (it strips only what is marked type-only), and a.ts's
// record has no `Shape`, so linking fails with "The requested module
// './a.ts' does not provide an export named 'Shape'"; nothing prints.
import { Shape, area } from "./a.ts";
const s: Shape = { w: 2, h: 3 };
console.log(area(s));
