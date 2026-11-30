// U8 e5c: the e5 loop calling the 4 prototype methods instead of reading them (U8e)
function P(i) { this.a = i; this.b = i * 2; this.c = i + 1; this.d = i % 7; }
P.prototype.f = function () { return 1; };
P.prototype.g = function () { return 2; };
P.prototype.h = function () { return 3; };
P.prototype.k = function () { return 4; };
const xs = [];
for (let i = 0; i < 1000; i++) xs.push(new P(i));
const n = xs.length;
let s = 0;
for (let r = 0; r < 5000; r++) for (let i = 0; i < n; i++) { const p = xs[i]; s += p.f() + p.g() + p.h() + p.k(); }
console.log(s);
