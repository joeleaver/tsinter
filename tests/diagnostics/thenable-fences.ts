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
async function throughFinally(): Promise<void> { try { return gate; } finally { console.log("f"); } }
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
void awaits; void returnsInstance; void returnsObject; void throughFinally; void typed; void both; void eitherWay;
