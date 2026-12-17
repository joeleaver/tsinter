// Where JavaScript would call an object's `then` and no PromiseLike slot
// holds it, and the uses of a PromiseLike outside the supported set: each is
// refused by name, never treated as a plain value.
class Query { rows = 0; then(done?: ((v: void) => void) | null): void { if (done) done(); } }
const inferred = { then(done: () => void): void { done(); } };
interface HasThen { n: number; then: (d: (x: number) => void) => void }
const declared: HasThen = { n: 1, then(d) { d(1); } };
const gate: PromiseLike<void> = { then(done, failed) { return Promise.resolve().then(done, failed); } };

async function awaits(maybe: Query | undefined) {
  await new Query();
  await inferred;
  await declared;
  await maybe;
}
async function returnsInstance() { return new Query(); }
const returnsObject = async () => inferred;
void Promise.resolve().then(() => inferred);
const typed = gate.then(() => 5);
const both = Promise.resolve(1).then((x) => x + 1, () => 0);
void new Promise<void>((resolve) => { resolve(gate); });
void Promise.resolve(gate);
void Promise.all([gate, gate]);
void new Promise<Query>((resolve) => { resolve(new Query()); });
void Promise.withResolvers<typeof inferred>();
const generic = async <T,>(x: T): Promise<void> => { await x; };
void generic(inferred);
const eitherWay = (n: number): number | PromiseLike<number> => n;
console.log(gate);
// One that may be undefined, not tested first.
const maybeNumber = async (u?: PromiseLike<number>) => { await u; };
// An object copied into a slot that shows no 'then', where a promise is
// resolved with that slot's values.
const waitsFor = async (x: { n: number }) => { await x; };
void waitsFor(declared);
// A class instance, though it says what it is.
class Ready implements PromiseLike<void> { then<A = void, B = never>(done?: ((v: void) => A | PromiseLike<A>) | null, failed?: ((e: unknown) => B | PromiseLike<B>) | null): PromiseLike<A | B> { return Promise.resolve().then(done, failed); } }
const awaitsReady = async () => { await new Ready(); };
void maybeNumber; void awaitsReady;
void awaits; void returnsInstance; void returnsObject; void typed; void both; void eitherWay;
