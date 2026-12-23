// GH #961: Array.prototype's join and slice called on other values, as older
// packages write it.
"use strict";

var slice = Array.prototype.slice;
var join = [].join;

function partial() {
  var fn = arguments[0];
  var bound = slice.call(arguments, 1);
  return function () {
    return fn.apply(null, bound.concat([].slice.call(arguments)));
  };
}

function toList(value) {
  try {
    return [].slice.call(value);
  } catch (err) {
    return [err.name + ": " + err.message];
  }
}

function hex(bytes) {
  return [].join.call(bytes, ":");
}

function push(list, v) {
  list[list.length] = v;
  list.length += 1;
  return list;
}

console.log(partial(function (a, b, c) { return a + b + c; }, "x", "y")("z"));
console.log(toList("héllo"), toList({ 0: "a", 2: "c", length: 3 }), toList(null), toList(7));
console.log(hex(new Uint8Array([1, 254])), hex(Buffer.from("ok")), Array.prototype.join.apply([1, [2, 3]], ["|"]));

var stack = push(push({ length: 0 }, 1), "two");
push(stack, [3, null, [4]]);
console.log(join.call(stack, ", "), slice.call(stack, 0, -1));

var ring = [1, 2];
ring.push(ring);
console.log(join.call(ring, "-"));
