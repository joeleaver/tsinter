// The dyn ('unknown') fences: JSON.parse results support store/pass/cast,
// String()/template conversion, typeof/unit narrowing, truthiness (corpus
// 1539), keyed reads and 'in' (corpus 1544), strict equality against
// scalars AND other dyn values (whole-dyn ===), and logical operators
// (ToBoolean over the dyn kind), and `throw` (the dyn node rides the
// exception cell by reference) — those compile now and pin nothing; what
// remains outside is rejected specifically, pointing at the checked cast.
const u = JSON.parse("[1,2]");
console.log(JSON.parse("1") === JSON.parse("1"));
const both = JSON.parse("1") && JSON.parse("2");
console.log(`value: ${JSON.parse("3")}`);
switch (JSON.parse("5")) {
  case 5:
    break;
}
// JSON-safe typed values convert INTO 'unknown' slots now (dynFrom, a deep
// copy — differential corpus), and FUNCTIONS box as the checked-dynamic tree's callable
// kind (the checked-dynamic function boundary — corpus 1650-1654, so no
// fence for them here); what keeps the SC1101 fence is a type with no
// dyn representation (Maps, classes, bytes).
const typedIntoUnknown: unknown = new Map<string, number>();
function wantsUnknown(x: unknown): void {}
wantsUnknown(new Map<string, number>());
const stringifyClosure = JSON.stringify((x: number) => x + 1);
// (A cast to a program class takes the class exit now — the instance a
// view holds, or a stop by name at the cast: SEMANTICS.md S115's class
// amendment. A Map has neither a JSON form nor a view to unwrap.)
const intoMap = JSON.parse("{}") as Map<string, number>;
// (casts of unknown to ADAPTABLE function types compile now — the kind
// check throws at runtime on non-function values; dyncheck.test.ts.
// Function-LOCAL dyn values captured by nested closures compile too —
// an untraced obj-box — so localCapture below diagnoses nothing.)
function localCapture(): () => number {
  const local = JSON.parse("1");
  return () => local as number;
}
class Holder {
  data: unknown = JSON.parse("{}");
}
const anything: any = 5; // checker-`any` bindings ride the checked-dynamic tree now — no fence
const dynArray: unknown[] = []; // unknown[] IS the dyn array now — no fence (corpus 2585)
const parseRef = JSON.parse;
// (Undefined-armed unions stringify in both directions now: the cast
// `u as string | undefined` matches the checked-dynamic tree's first-class
// undefined, and `JSON.stringify` of `string | undefined` answers the
// undefined value for the undefined arm, S119 — wasm-union-value-gaps.test.ts.)
// What stays fenced is an arm with no JSON form beside undefined: narrowing
// past undefined would not help, so the wording names the type.
function mkMaybeFn(): (() => number) | undefined {
  return undefined;
}
const stringifyFnOrUndef = JSON.stringify(mkMaybeFn());
// And a union whose only other arm is null: the undefined arm alone
// blocks it (no narrowing helper to a unit arm), and the wording says so.
function mkNullOrUndef(): null | undefined {
  return undefined;
}
const stringifyNullOrUndef = JSON.stringify(mkNullOrUndef());

// Reached: unreached bodies never lower, so their rejections only exist
// when something on the entry path uses them.
localCapture();

// Reached: collection defers its diagnostics until a reference makes
// them relevant; these references are what makes them count.
new Holder();
