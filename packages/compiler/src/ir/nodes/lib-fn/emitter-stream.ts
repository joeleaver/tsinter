/* RegExp construction, EventEmitter and node:stream: the IrLibFn members from
 * "regex.new" to "error.errno". One family of the IrLibFn union
 * (../lib-fn.ts), which is the union of its families, each a contiguous run
 * of the members in their original order. Internal: the ir barrel does not
 * re-export this module, so the family's name is not part of the public `ir`
 * namespace. Member prefixes, in order of first appearance: regex, dyn,
 * emitter, readable, writable, duplex, transform, passthrough, stream, sp,
 * sc, error. */

export type IrLibFnEmitterStream =
  /** `new RegExp(pattern, flags?)`: NATIVE (scr_regex.c) — a heap regex
   * compiled EAGERLY by the wasm tier's own regex compiler, translated to
   * C (scr_regex_engine.h; SEMANTICS.md S065/S102, follow-up unit D), so
   * every lane's outcome is the same: the value (V8's escaped .source,
   * "(?:)" for an empty pattern, canonical .flags), V8's catchable
   * SyntaxError with V8's text, or S102's named fence Error with its
   * `code`. Both args borrowed strings (the lowering completes an absent
   * flags to ""); result +1. The result TYPE is the regex kind, so the
   * link switch pulls the engine exactly like a literal.
   *
   * WASM (SEMANTICS.md S065 and S102 are the full picture): a COMPILE-TIME CONSTANT
   * pattern/flags (a literal, a strConcat chain, a provably-const
   * global, or `regexp.escape(...)` over one of those) is compiled at
   * build time (backend/wasm/regex-fold.ts); anything else compiles at
   * run time (unit P1, backend/wasm/regex-compiler.ts). Neither
   * approximates: an invalid flags string or pattern throws V8's exact
   * SyntaxError text (a constant pattern whose error the build-time
   * pipeline cannot word goes through the run-time compiler), and a
   * pattern outside the tier throws S102's named Error at the call. The
   * native lanes compile even a constant at run time — the same compiler,
   * so the same outcome at the same point. Neither lane interns
   * (`new RegExp("a") !== new RegExp("a")`, matching Node). */
  | "regex.new"
  /** structuredClone with a NON-EMPTY transfer array of static values:
   * nothing static is transferable, so the call always throws Node's
   * catchable DataCloneError ("Found invalid value in transferList.") —
   * lowered directly (the list's values need no dyn representation to
   * fail). */
  | "dyn.cloneTransferFail"
  /** node:events EventEmitter (scr_events_emitter.c, link-gated by
   * moduleUsesEmitter). The receiver of every instance form is a borrowed
   * emitter-hierarchy object (`%EventEmitter` or a user subclass — the
   * backend reinterprets to ScrEmitter*, the identical prefix); event
   * names are borrowed strings (compile-time literals — the frontend
   * fences non-literals and unifies each event's argument tuple program-
   * wide). The chaining forms (on/off/removeAll/setMax) return the
   * receiver +1 typed as its static class, Node's `return this`.
   *
   * emitter.new: `new EventEmitter()` → a +1 bare emitter. emitter.ctor:
   * super() into the prefix of an emitted subclass (borrowed receiver,
   * void — allocation already initialized the prefix). emitter.on:
   * (recv, name, cb /moves/, once, prepend) — the backend synthesizes the
   * per-signature va_list invoke adapter from the cb's func type.
   * emitter.emit: (recv, name, ...tuple) — VARIADIC, the one libCall
   * whose arg count exceeds its signature; args are borrowed, result is
   * the had-listeners bool. emitter.emitError: emit('error', err) —
   * throws err when unhandled. count/countFn/names/listeners/getMax/
   * setMax/setDefaultMax/getDefaultMax are the introspection surface. */
  | "emitter.new"
  | "emitter.ctor"
  | "emitter.on"
  | "emitter.off"
  | "emitter.checkListener"
  | "emitter.onDyn"
  | "emitter.offDyn"
  | "emitter.removeAll"
  | "emitter.emit"
  | "emitter.emitError"
  | "emitter.count"
  | "emitter.countFn"
  /** Dynamic-mode emitters (lowering/events/dynamic.ts's family rule): one general
   * table keyed by the name string, 'error' included. onGen: (recv, name,
   * cb dyn, self dyn, once, prepend) — checkListener already ran; offGen:
   * (recv, name, cb dyn); emitGen: (recv, name, ...dyn args), VARIADIC;
   * countGen: (recv, name); countFnGen: (recv, name, cb dyn);
   * removeAllGen: (recv, name, all). */
  | "emitter.onGen"
  | "emitter.offGen"
  | "emitter.emitGen"
  | "emitter.countGen"
  | "emitter.countFnGen"
  | "emitter.removeAllGen"
  | "emitter.names"
  | "emitter.listeners"
  | "emitter.setMax"
  | "emitter.getMax"
  /** Stream-'data' registration twins of emitter.on/onDyn (same args):
   * chosen at registration sites whose receiver is stream-rooted, so the
   * backend emits DATA thunks — the runtime's 'data' emission carries
   * BOTH payload slots (bytes, string; exactly one non-NULL — encoded
   * streams deliver strings), and the thunk unwraps the listener's
   * declared side (typed) or boxes by tag (dyn). emitter.emitData is the
   * user-emit form: (recv, name, chunk) with a bytes OR string chunk. */
  | "emitter.onData"
  | "emitter.onDataDyn"
  | "emitter.emitData"
  | "emitter.setDefaultMax"
  | "emitter.getDefaultMax"
  /** node:stream (scr_stream.c, link-gated by moduleUsesStream — which
   * implies the emitter unit: stream events dispatch through the embedded
   * ScrEmitter registry). Receivers are borrowed stream-class objects
   * (`%Readable`/`%Writable`/`%Duplex`/`%Transform`/`%PassThrough` — one
   * runtime layout, reinterpreted by side).
   *
   * Constructors (`readable.new` et al): args are [hwmR, hwmW, flags]
   * followed by the PRESENT user callbacks in canonical order (read,
   * write, final, destroy, transform, flush — the flags f64 is a bitmask
   * naming which follow; absent ones emit NULL). Every callback closure
   * MOVES and carries a leading `this` param (the stream), invoked
   * through compiler-emitted adapters. Results are +1.
   *
   * readable.push / readable.pushStr / readable.pushNull: Node's push —
   * buffers or delivers (bytes chunk borrowed; string converted utf8);
   * returns the below-hwm answer. readable.read: (recv, size — NaN for
   * absent, Node's own convention: `n === undefined` becomes NaN before
   * either backend ever sees it — a real negative size stays a real
   * negative size, D1) → Buffer|null union. pause/resume return recv +1
   * (`this`);
   * isPaused answers the flag. readable.pipe: (recv, dst, end) → dst +1,
   * fires 'pipe' on dst; readable.unpipe (recv[, dst]) → recv +1.
   * writable.write/writeStr: (recv, chunk[, cb]) → below-hwm bool (cb
   * MOVES when present, called after the user write completes).
   * writable.end: (recv, flags[, chunk][, cb]) → recv +1. cork/uncork are
   * void. stream.destroy/destroyErr: (recv[, err]) → recv +1.
   * stream.prop: (recv, name-literal) → the flag/number the name asks
   * for; stream.errored → Error|null union; readable.flowing →
   * bool|null union. All may leave a listener's exception pending
   * (dispatch runs user code synchronously, like emit). */
  | "readable.new"
  | "writable.new"
  | "duplex.new"
  | "transform.new"
  | "passthrough.new"
  /** Subclass initialization (`super(options?)` in a user `extends
   * Readable` constructor): same tail as the `.new` forms, prefixed with
   * the BORROWED receiver (the emitted subclass allocation — vtable and
   * display name stamped, state NULL until here). Overridden underscore
   * methods arrive as synthesized wrapper closures dispatching through
   * the vtable. Void result. */
  | "readable.init"
  | "writable.init"
  | "duplex.init"
  | "transform.init"
  | "passthrough.init"
  /** The dyn-options twins (a checked-dynamic options record — the JS
   * lane's `super(options)` forwarding and `new Readable(dynVar)`): the
   * option walk runs at RUNTIME with Node's reading rules. newDyn:
   * (optsDyn) → the fresh stream; initDyn: (recv, optsDyn, flags,
   * ...fallback wrapper closures in canonical order — the flags literal
   * names which ride, exactly the .init callback ABI). MAY THROW (a
   * consumed-but-unlowered option is the compile fence's runtime twin). */
  /** stream.finished(s, cb) — the callback form: the watcher fires once
   * at the terminal point with the finish status; the result is the +1
   * cleanup closure. stream.pipeline(count, s1..sn, cb): chains pipes,
   * propagates the first error by destroying the rest, calls cb after the
   * last 'close'; answers the destination +1. The Dyn twins take the
   * callback as a checked-dynamic VALUE (mustCall wrappers). */
  | "stream.finished"
  | "stream.finishedDyn"
  | "stream.pipeline"
  | "stream.pipelineDyn"
  /** node:stream/promises — the promise forms over the same machinery:
   * sp.finished: (s) → a pending void promise the terminal watcher
   * settles; sp.pipeline: (count, s1..sn) → the callback pipeline's
   * chaining/destroyer semantics settling a void promise (fulfilled on a
   * clean finish, rejected with the finish status otherwise). */
  | "sp.finished"
  | "sp.pipeline"
  /** node:stream/consumers — the promise consumers over the readable
   * machinery: (s) → a pending promise settled at the terminal point
   * with the accumulated result (sc.text: the utf8 decode, sc.json: the
   * parsed dyn — malformed input rejects with the parse's SyntaxError,
   * sc.buffer: the concatenated bytes) or rejected with the stream's
   * error / ERR_STREAM_PREMATURE_CLOSE. */
  | "sc.text"
  | "sc.json"
  | "sc.buffer"
  | "readable.newDyn"
  | "writable.newDyn"
  | "duplex.newDyn"
  | "transform.newDyn"
  | "passthrough.newDyn"
  | "readable.initDyn"
  | "writable.initDyn"
  | "duplex.initDyn"
  | "transform.initDyn"
  | "passthrough.initDyn"
  | "readable.push"
  | "readable.pushStr"
  | "readable.pushNull"
  | "readable.pushU"
  | "readable.pushDyn"
  | "readable.unshift"
  | "readable.unshiftStr"
  | "readable.read"
  | "readable.pause"
  | "readable.resume"
  | "readable.setEncoding"
  /** push(chunk, enc) with a literal non-utf8 encoding, and the
   * defaultEncoding option's push side (how push(string) decodes —
   * Buffer.from(chunk, enc)); both carry the CANONICAL literal. */
  | "readable.pushStrEnc"
  | "readable.pushEncoding"
  /** for-await over a readable (the desugared loop's per-pass promise):
   * +1 promise of the next chunk — buffered content, the EOF sentinel
   * (empty Buffer / dyn undefined), or a rejection with the stream's
   * error. The Dyn twin boxes chunks by runtime tag (the JS lane).
   * readable.fromArr is Readable.from(array): a fully-seeded object-
   * entry stream (one whole chunk per element; strings per the flag). */
  | "readable.nextChunk"
  | "readable.nextChunkDyn"
  | "readable.fromArr"
  | "readable.isPaused"
  | "readable.pipe"
  | "readable.unpipe"
  | "readable.flowing"
  | "writable.write"
  | "writable.writeStr"
  | "writable.writeU"
  | "writable.writeDyn"
  | "writable.end"
  | "writable.cork"
  | "writable.uncork"
  | "stream.destroy"
  | "stream.destroyAborted"
  | "stream.destroyErr"
  | "stream.prop"
  | "stream.errored"
  /** The underscore-method assignment surface (`r._read = fn` after
   * construction — Node's own-property shadow of the prototype method):
   * args [stream receiver (borrowed), callback closure (+1 moves)]. The
   * runtime slot the matching option callback fills swaps its closure
   * and invoke thunk; the next dispatch uses it (Node's timing). The
   * setters themselves never throw. */
  | "stream.setRead"
  | "stream.setWrite"
  | "stream.setFinal"
  | "stream.setDestroy"
  | "stream.setTransform"
  | "stream.setFlush"
  /** NodeJS.ErrnoException's `.code` read: borrowed error-hierarchy
   * receiver → the interned `string | undefined` union (type-directed
   * construction in the backend, the process.envGet pattern) — the errno
   * name where a throw site stamped one (fs, exec spawn/timeout,
   * process.kill, the spawn 'error' event), the undefined arm everywhere
   * else. Never throws. */
  | "error.code"
  /** `err.syscall` / `err.errno` on an Error-rooted receiver (WasmGC
   * lanes): a class:sysErr (the FileHandle's closed-handle Error) answers
   * its syscall and no errno, as Node; an error coded with a system errno
   * name, whose syscall/errno this tier does not carry (GH #205), stops
   * by name; any other error answers undefined, as Node. `string |
   * undefined` / `number | undefined`. */
  | "error.syscall"
  | "error.errno";
