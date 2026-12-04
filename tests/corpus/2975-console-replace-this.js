// SEMANTICS.md S155, from JavaScript: a console object with methods that
// use `this`, installed through `global` the way a library's logger shim
// does. Every console call reads the global first, then the member, then
// evaluates the arguments, and calls the member with the console as `this`.
'use strict';
const order = [];
const sink = {
  lines: [],
  tag: 'S',
  log(...args) {
    this.lines.push(this.tag + ':log ' + args.map(String).join('|'));
  },
  error(msg) {
    this.lines.push(this.tag + ':error ' + String(msg));
  },
};
const note = (what, v) => {
  order.push(what);
  return v;
};

console.log('builtin first');
global.console = sink;
console.log('a', 1, null, undefined);
console.error(new Error('boom').message);
console.log(note('arg1', 'x'), note('arg2', 'y'));

// A console whose member is read through a getter: the getter runs before
// the arguments.
const viaGetter = {};
Object.defineProperty(viaGetter, 'log', {
  get() {
    order.push('member');
    return (v) => sink.lines.push('getter ' + v);
  },
});
globalThis.console = viaGetter;
console.log(note('arg', 'z'));

globalThis.console = sink;
sink.tag = 'T';
console.log('retagged');
process.stdout.write(sink.lines.join('\n') + '\n');
process.stdout.write(order.join(',') + '\n');
process.stdout.write(String(globalThis.console === sink) + ' ' + String(global.console === sink) + '\n');
