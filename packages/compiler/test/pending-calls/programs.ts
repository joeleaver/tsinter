/* GH #1051: the programs whose modules pending-calls.test.ts reads. Chosen
 * once, out of the corpus and the issue's programs, as a small set that makes
 * every runtime call some program there makes, and shows every known gap. */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Program } from "./follow.js";

const CORPUS_DIR = join(import.meta.dirname, "../../../../tests/corpus");

/** These show the gaps (gaps.ts), so they are also read with the shared
 * checks on. */
const GAPS = [
  "1373-union-array-arms.ts", "1400-typedarray-basics.ts", "1554-caught-into-unknown.ts",
  "1686-stream-readable-paused.ts", "1687-stream-readable-flow-control.ts", "1692-stream-pipe.ts",
  "1694-stream-destroy.ts", "1699-stream-callback-shapes.ts", "1701-mustcall-exit-report/main.cjs",
  "1747-stream-for-await-js.cjs", "1812-stream-super-options-forwarding.cjs", "1814-stream-pipeline.cjs",
  "2283-structured-clone.cjs", "2380-buffer-module-named-import.ts", "2563-stream-promises-pipeline.ts",
  "2628-stream-push-encodings.cjs", "2630-stream-consumers-errors.ts", "2644-http-client-url-argument.ts",
  "2645-https-client-url-argument.ts", "2672-http-request-response-callback.ts", "2743-http-option-carry.ts",
  "3014-typed-array-record-result.ts", "3176-symbol-key-print-copy.ts", "3201-delete-dyn-key-symbol.ts",
  "3206-dyn-number-hint-symbol-bigint.ts", "3223-isarray-readonly-reads.ts",
  "3262-conversion-fn-in-a-union-list.ts", "3267-thrown-typed-value-async.ts", "3270-compound-element-assign.ts",
  "3272-matchall-in-any.ts",
];
const CORPUS = [
  "1110-math-members.ts", "1111-math-random.ts", "1120-web-globals-encoders.ts", "1350-path-normalize-join.ts",
  "1356-url-file-bridge.ts", "1357-fsp-roundtrip.ts", "1403-buffer-fs.ts", "1404-zlib-crypto-bytes.ts",
  "1405-bytes-unions-arrays.ts", "1420-number-statics.ts", "1422-date-iso.ts", "1423-text-codec.ts",
  "1425-stdin-tty.ts", "1426-stdin-read.ts", "1427-fromcharcode-lastindexof.ts", "1444-exit-listeners.ts",
  "1447-stdin-closed-events.ts", "1448-stream-columns.ts", "1451-instanceof-uint8array-unknown.ts",
  "1461-process-pid-getuid-kill.ts", "1463-timeout-unref.ts", "1464-env-writes.ts", "1468-exec-path.ts",
  "1469-remove-listener.ts", "1470-child-lifecycle.ts", "1474-string-decoder.ts", "1475-readline-closed-stdin.ts",
  "1480-os-network-interfaces.ts", "1520-fs-wider-surface.ts", "1521-fs-lstat-lock.ts",
  "1524-atomics-sleep-static.ts", "1534-crypto-hash-chain.ts", "1540-os-userinfo.ts", "1541-fs-readdir-dirent.ts",
  "1567-server-close-override.ts", "1568-x509-fingerprint.ts", "1569-fsp-mkdir-unlink-chmod.ts",
  "1570-child-unref-kill-reffed.ts", "1573-promisify-execfile-env-spread.ts", "1577-url-hostname.ts",
  "1606-assert-strict-module.ts", "1610-path-win32-full.ts", "1629-require-main-filename.cjs",
  "1634-inspect-classes.ts", "1635-inspect-buffer.ts", "1639-versions-openssl-probe.ts", "1640-fd-read-decode.ts",
  "1649-ee-names-counts.ts", "1656-execsync-neutral.ts", "1657-spawn-async-neutral.ts",
  "1663-buffer-compare-search-fill.ts", "1673-symbol-cjs.cjs", "1677-emitter-listeners.ts",
  "1678-emitter-dyn-listeners.cjs", "1680-assert-bytes.ts", "1681-assert-funcs.ts", "1695-stream-props.ts",
  "1703-arguments-rest-props.cjs", "1722-assert-rejects.ts", "1723-assert-does-not-reject.ts",
  "1724-assert-iferror.ts", "1725-assert-symbols.ts", "1732-symbol-field-cross-module/main.js",
  "1742-stream-extends-duplex-transform.ts", "1743-stream-extends-vt-dispatch.ts", "1751-options-record-stance.ts",
  "1780-http-res-surface.ts", "1791-searchparams-core.ts", "1793-searchparams-iteration.ts",
  "1794-searchparams-url-live.ts", "1796-dyn-handle-body.cjs", "1797-dyn-handle-socket.cjs",
  "1801-immediate-handle.ts", "1803-timeout-refresh.ts", "1972-decorators-throwing.ts",
  "1980-primitive-proto-statics.ts", "1981-date-utc.ts", "1983-array-tuple-surfaces.ts", "2093-timers-promises.ts",
  "2094-diagnostics-channel.ts", "2096-os-type.ts", "2100-stream-default-hwm.ts", "2140-uri-component-codecs.ts",
  "2160-dc-tracing-channel.cjs", "2191-uri-encoders.ts", "2211-dc-trace-promise.cjs",
  "2213-async-local-storage.cjs", "2214-dc-bind-store.cjs", "2215-process-emit-warning-exit.cjs",
  "2281-domexception-atob-btoa.cjs", "2282-queue-microtask.cjs", "2285-iferror-dyn.cjs",
  "2286-dyn-object-walks.cjs", "2312-stream-underscore-assign.ts", "2314-process-introspection.ts",
  "2330-tls-server-runtime-options.cjs", "2367-regexp-escape.ts", "240-stdout-write.ts",
  "2446-performance-global.ts", "2462-qs-stringify.ts", "2463-qs-escape-unescape.ts",
  "2485-inspect-circular-refs.ts", "2557-tls-ca-store.ts", "2562-intl-numberformat-en-us.ts",
  "2565-stream-promises-js.cjs", "2570-buffer-arg-validation.cjs", "2573-fs-url-arg-ladders.cjs",
  "2574-emitter-max-listeners-ladders.cjs", "2586-object-assign-spread.js", "2595-fs-arg-ladders.cjs",
  "2596-net-arg-ladders.cjs", "2597-dgram-send-ladders.cjs", "2598-tls-arg-ladders.cjs",
  "2599-stream-arg-ladders.cjs", "2621-ee-override-error-throw.ts", "2625-bytes-views.ts",
  "2639-http-dyn-req-pause.cjs", "2640-net-dyn-socket-compat.cjs", "2656-top-level-await-cycle-order/main.ts",
  "2665-top-level-await-unhandled-listener-liveness.ts", "2693-deep-equal-cycle-period.ts",
  "2697-spawnsync-options.ts", "2702-process-arch-versions.ts", "2704-path-platform-namespaces.ts",
  "2708-os-release-spawnsync-stdio.ts", "2721-stdin-set-raw-mode-non-tty.ts", "2725-rmsync-retry-options.cjs",
  "2735-rejection-events.cjs", "2758-math-static-raw.ts", "2771-date-local-zones.ts",
  "2782-promise-catch-any-reason.js", "2845-in-dynamic-runtime-key.mjs",
  "2949-fs-bigint-stats.ts", "2950-bigint-any-arith/main.ts",
  "2951-fs-filehandle.ts", "2990-ambient-global-reads.ts", "3035-float64array-buffer.ts",
  "3122-record-define-sloppy/main.ts", "3218-destructuring-default-any.ts", "3260-conversion-fn-own-properties.ts",
  "3261-conversion-fn-prototype-object.ts", "3279-math-spread-args.ts", "957-builtins-namespace.ts",
];

/** Two gaps and calls, or raises of a call, that no corpus program has. */
const OWN: Record<string, string> = {
  "emit-warning-instance": `process.on("warning", (w: Error) => { console.log("warning", w.name, w.message); });
class O { type = "T"; }
const o: any = new O();
function go(): void { process.emitWarning("m", o); }
try { go(); console.log("ok"); } catch (e) { console.log("threw", (e as Error).message); }`,
  "unshift-throwing-listener": `import { Readable } from "node:stream";
const r = new Readable({ read() {} });
r.on("data", () => { throw new Error("us"); });
r.read();
function go(): void { r.unshift("a"); }
try { go(); } catch (x) { console.log("outer", (x as Error).message); }`,
  "weak-key-in-getter-and-method": `const ws = new WeakSet<object>();
const bad: any = JSON.parse("1");
function add(): void { ws.add(bad); }
const o = { get v(): number { add(); return 1; } };
class A { m(): void { add(); console.log("ran on"); } }
class B extends A { m(): void { console.log("b"); } }
const l: A[] = [new B(), new A()];
try { console.log("ran on", o.v); } catch { console.log("caught"); }
for (const x of l) { try { x.m(); } catch { console.log("caught"); } }`,
};
const OWN_CALLS: Record<string, string> = {
  "stringify-a-cycle": `interface N { v: number; next: N | null }
const n: N = { v: 1, next: null };
n.next = n;
function go(): string { return JSON.stringify(n); }
try { console.log("ran on", go().length); } catch (e) { console.log("caught", (e as Error).name); }`,
  "sort-throwing-comparator": `const a = [3, 1, 2];
function go(): void { a.sort((x, y) => { if (x > 0) throw new Error("cmp"); return x - y; }); }
try { go(); console.log("ran on"); } catch (e) { console.log("caught", (e as Error).message); }`,
  "error-listener-throws": `import { EventEmitter } from "node:events";
const m = new EventEmitter();
m.on("error", () => { throw new Error("from the listener"); });
function go(): boolean { return m.emit("error", new Error("given")); }
try { console.log("ran on", go()); } catch (e) { console.log("caught", (e as Error).message); }`,
  "destroy-throws-when-iteration-stops": `import { Readable } from "node:stream";
async function main(): Promise<void> {
  const r = new Readable({ read() { this.push("x"); }, destroy() { throw new Error("plain"); } });
  r.on("error", (e) => { console.log("error", String(e)); });
  try { for await (const c of r) { console.log(String(c)); break; } } catch (e) { console.log("caught", String(e)); }
}
main();`,
  "dom-exception-beside-a-view": `class V { a = 1; get g(): number { throw new Error("get"); } }
const o: any = new V();
o.a = 2;
console.log(new DOMException("m", "AbortError").name, o.a);`,
  // Locals that surely hold a bigint, so the operators don't test them (S119).
  "bigint-operators-on-present-values": `function go(): bigint {
  const a = 6n; const b = 4n;
  return a + b - a * b + a / b + a % b + a ** b + (a & b) + (a << b);
}
try { console.log("ran on", go()); } catch (e) { console.log("caught", (e as Error).name); }`,
  // A literal list of pairs, which nothing tests for a missing one (S119).
  "search-params-of-literal-pairs": `function go(): string { return new URLSearchParams([["a", "b"], ["c", "d"]] as string[][]).toString(); }
try { console.log("ran on", go()); } catch (e) { console.log("caught", (e as Error).name); }`,
  "set-exit-code": `process.exitCode = 4;
console.log("end");`,
};

function corpus(name: string): Program {
  const file = join(CORPUS_DIR, name);
  const dynamic = readFileSync(file, "utf8").split("\n").slice(0, 5).some((l) => /^\/\/ @dynamic\s*$/.test(l));
  return { name, file, dynamic };
}

/** A program given as text, written into `dir`. */
export function ownProgram(dir: string, name: string, src: string): Program {
  const file = join(dir, name, "main.ts");
  mkdirSync(join(dir, name), { recursive: true });
  writeFileSync(file, src + "\n");
  return { name, file, dynamic: false };
}

export const scratch = mkdtempSync(join(tmpdir(), "tsinter-pending-"));
const own = (all: Record<string, string>): Program[] => Object.entries(all).map(([name, src]) => ownProgram(scratch, name, src));

export const GAP_PROGRAMS: Program[] = [...GAPS.map(corpus), ...own(OWN)];
export const PROGRAMS: Program[] = [...GAP_PROGRAMS, ...CORPUS.map(corpus), ...own(OWN_CALLS)];
