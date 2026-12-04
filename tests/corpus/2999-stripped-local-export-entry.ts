// @exit: 1
// The entry module itself exports erased bindings by a local export (an
// interface, then a renamed ambient const): V8 refuses the entry when it
// parses it, at the first one ("SyntaxError: Export 'Shape' is not defined
// in module"); nothing prints.
interface Shape {
  w: number;
}
declare const k: number;
console.log("runs");
export { Shape, k as renamed };
