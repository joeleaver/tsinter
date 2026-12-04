// @exit: 1
// A re-export (`export { ek } from "./a.ts"`, in mid.ts) of an ambient-only
// export is Node's link-time SyntaxError too, even though main.ts imports
// only `ok`: nothing prints.
import { ok } from "./mid.ts";
console.log("main", ok);
