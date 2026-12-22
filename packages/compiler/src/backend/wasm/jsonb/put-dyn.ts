/* JsonBuilder part: putDyn, JSON.stringify's walk over a dyn value, and
 * its body (buildPutDyn).
 *
 * Installed on JsonBuilder.prototype by installPart (json.ts). */
import { Code } from "../code.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { BYTES_PAYLOAD_IS_BUFFER, DK, DYN_KIND, DYN_NUM, DYN_REF } from "../dynb/layout.js";
import { emitArrGetLive } from "../dyn-array.js";
import { I32 } from "../module.js";
import { emitPutLinkedBytes, memberDrop } from "./put-bytes-proto.js";
import type { JsonBuilder } from "../json.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const jbPutDynPart = {
  /** `%w.json.putDyn(d)` → 1 when the value serialized, 0 when it is
   * ABSENT under stringify (undefined and functions, C's `false` return).
   * The caller decides what absence means in its position: a dropped
   * ROOT becomes the text "undefined", an array SLOT becomes `null`, and
   * an object MEMBER vanishes with its key — all three exactly Node.
   *
   * A 0 return is meaningless while the exception cell is set, so every
   * recursive call tests the cell BEFORE reading the answer. */
  putDyn(): number {
    const dyn = this.deps.dyn();
    return this.cached("putDyn", [dyn.dynRef()], [I32], (idx) => this.buildPutDyn(idx, false));
  },

  buildPutDyn(idx: number, hideErr: boolean): void {
    const dyn = this.deps.dyn();
    {
      const dynT = dyn.dynT();
      const strT = this.deps.strType();
      const c = new Code();
      const K = 1; // the receiver's kind
      const V = 2; // the ARR payload, or the entries vector
      const N = 3;
      const I = 4;
      const ENTS = 5; // objWalk's result box
      const E = 6; // one element, or one [key, value] pair
      const P = 7; // the pair's payload vector
      const MK = 8; // one member's kind
      const FIRST = 9;
      const PRESENT = 10;
      const OP = 11; // the OBJ payload — the seen stack's identity
      const AB = 12; // BYTES: the aliased $bytes ref (S014's amendment)
      const BUF = 13; // BYTES: the isBuffer flag read out of the payload
      const TJ = 14; // OBJ: the own "toJSON" member, if any
      const AV = 15; // OBJ: the toJSON call's args vector (one element: the key, SB8)
      const TR = 16; // OBJ: the toJSON call's result, re-serialized via `idx`
      // Reentrancy save/restore around the toJSON CALL (review round 1
      // ruling): a toJSON that itself calls JSON.stringify shares this
      // walker's own globals — the buffer TEXT, the cycle-detection
      // stack, the recursion depth, and the circular-hit flag — with
      // the OUTER, still-in-progress walk. Oracle-measured (Node has no
      // such sharing — each JSON.stringify call owns its own local
      // state): `JSON.stringify({a:{toJSON:k=>JSON.stringify({inner:k})},
      // b:{toJSON:k=>\`k2=\${k}\`}})` → both members print correctly,
      // independently, with the outer object's own punctuation intact.
      const SAVEDBUF = 17; // the outer walk's buffer array, swapped out (emitJbSwapOut)
      const SAVEDSEEN = 18; // the outer walk's OWN seen-stack array (swapped out, not copied — jbEnter allocates fresh on a null array)
      const SAVEDSEENLEN = 19;
      const SAVEDDEPTH = 20;
      const SAVEDCIRC = 21;
      const ISERR = 22; // hideErr: the OBJ is the %error encoding
      const SAVEDLEN = hideErr ? 23 : 22; // the outer walk's buffer length (SAVEDBUF is its buffer)
      emitPutLinkedBytes(this, c, idx, TJ); // GH #914
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);

      if (this.deps.bigLive === true) {
        this.emitKindArm(c, K, [DK.BIGINT], () => {
          this.deps.throwError(c, "%TypeError", "TypeError", (x) => this.deps.lit(x, "Do not know how to serialize a BigInt"));
          c.i32Const(0);
          c.return_();
        });
      }
      // Absent under stringify. C returns false here and so do we; the
      // three callers differ only in what they do about it.
      this.emitKindArm(c, K, [DK.UNDEF, DK.FUNC], () => {
        c.i32Const(0);
        c.return_();
      });
      this.emitKindArm(c, K, [DK.NULL], () => {
        this.deps.lit(c, "null");
        c.call(this.jbPuts());
        c.i32Const(1);
        c.return_();
      });
      this.emitKindArm(c, K, [DK.BOOL], () => {
        // The flag widened into the num slot at box time (dyn.ts).
        c.localGet(0);
        c.structGet(dynT, DYN_NUM);
        c.f64Const(0);
        c.f64Ne();
        c.ifResult(this.deps.strRef());
        this.deps.lit(c, "true");
        c.else_();
        this.deps.lit(c, "false");
        c.end();
        c.call(this.jbPuts());
        c.i32Const(1);
        c.return_();
      });
      this.emitKindArm(c, K, [DK.NUM], () => {
        c.localGet(0);
        c.structGet(dynT, DYN_NUM);
        c.call(this.jbPutF64());
        c.i32Const(1);
        c.return_();
      });
      this.emitKindArm(c, K, [DK.STR], () => {
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, strT);
        c.call(this.jbPutStr());
        c.i32Const(1);
        c.return_();
      });
      // A promise has no own enumerable properties, so Node stringifies
      // one as an empty object.
      this.emitKindArm(c, K, [DK.PROMISE], () => {
        this.deps.lit(c, "{}");
        c.call(this.jbPuts());
        c.i32Const(1);
        c.return_();
      });

      this.emitKindArm(c, K, [DK.ARR], () => {
        // The seen stack and the depth cap both ride jbEnter, exactly as
        // the type-directed walkers do — see the header's CYCLES note.
        dyn.arrPayload(c, (x) => x.localGet(0));
        c.localSet(V);
        c.localGet(V);
        c.i32Const(1); // prints as an Array
        c.call(this.jbEnter());
        c.i32Eqz();
        c.ifVoid();
        c.i32Const(0);
        c.return_();
        c.end();
        c.i32Const(0x5b); // '['
        c.call(this.jbPutc());
        dyn.arrLen(c, (x) => x.localGet(V));
        c.localSet(N);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeU();
        c.brIf(1);
        c.localGet(I);
        c.ifVoid();
        c.i32Const(0x2c); // ','
        c.call(this.jbPutc());
        c.end();
        // The edge this container leaves by, for the circular message's
        // `index N` line.
        c.localGet(I);
        c.call(this.jbEdgeIdx());
        // SB8: the element's key is its INDEX, as a string.
        c.localGet(I);
        c.f64ConvertI32U();
        c.call(this.deps.f64ToStr());
        c.globalSet(this.jbToJsonKey());
        c.i32Const(0);
        c.globalSet(this.jbSkipToJson());
        // Get(value, I) of the LIVE array (a toJSON or replacer may shrink
        // it): a hole, or an index past the shrink, is undefined -> "null".
        emitArrGetLive(dyn, c, (x) => x.localGet(V), (x) => x.localGet(I));
        c.call(idx);
        c.localSet(PRESENT);
        // The cell first: a 0 from a walk that THREW is an unwind, not an
        // absent value, and writing `null` for it would swallow the throw.
        c.globalGet(this.deps.excKind());
        c.ifVoid();
        c.i32Const(0);
        c.return_();
        c.end();
        c.localGet(PRESENT);
        c.i32Eqz();
        c.ifVoid();
        // A hole in the JSON sense: undefined and functions print as null
        // in ARRAY position, where an object member would have dropped.
        this.deps.lit(c, "null");
        c.call(this.jbPuts());
        c.end();
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.i32Const(0x5d); // ']'
        c.call(this.jbPutc());
        c.call(this.jbLeave());
        c.i32Const(1);
        c.return_();
      });

      this.emitKindArm(c, K, [DK.OBJ], () => {
        // `toJSON`: SerializeJSONProperty's OWN first step is `Get(value,
        // "toJSON")` — if it is callable, Node calls it (with the REAL
        // key, review round 1 SB8: the property name / array index-as-
        // string / `""` at the root, threaded via the `jbToJsonKey`
        // global-channel every caller below sets) and REASSIGNS `value`
        // to the RESULT — critically, BEFORE SerializeJSONObject's own
        // cycle-stack push, which therefore only ever sees the
        // POST-substitution value (review round 2, N1 continued —
        // reviewer's sbJ7, three-lane-measured: `o.toJSON=()=>({wrap:o})`
        // is Node's RangeError "Maximum call stack size exceeded", matched
        // by the reference C lane too — GENUINE unbounded recursion, not
        // a cycle, because EVERY toJSON call mints a FRESH wrapper object
        // that never equals a prior one; `o` ITSELF never reaches the
        // stack, only its ever-distinct wrapper results do). This is why
        // `jbEnter` (below, the stack push) runs AFTER this whole check,
        // on whichever value ends up serialized — putting it BEFORE (this
        // arm's original order) pushed the PRE-toJSON `v` and left it on
        // the stack for the ENTIRE toJSON+recursion, so a real cycle back
        // through the wrapper chain to `v` itself falsely tripped circular
        // detection instead of genuinely recursing into S026's depth cap.
        // Newly REACHABLE (increment 21 gate 4 finding): jsMarshal's now-
        // working func arm is the first thing able to build an object
        // literal with an own FUNC-valued "toJSON" property at all —
        // before that fix this shape could never compile, so the gap
        // was unreachable and untested. `keyGet` cannot throw on this
        // receiver (K is already OBJ, never nullish), so no pending
        // check follows it, matching this file's own established
        // reasoning for a receiver a preceding kind test already
        // proved safe. The call binds `this` via the SAME thisPush/
        // thisPop bracket a program-defined method call already uses
        // (dyn.invoke's OBJ arm). SB9: `jbSkipToJson` gates the WHOLE
        // check — 0 for a fresh SerializeJSONProperty invocation
        // (every caller below except the one immediately following),
        // 1 for the recursive call on THIS toJSON's own RESULT, which
        // must NOT be re-checked for its own "toJSON" (oracle-measured:
        // `{toJSON:()=>({toJSON:()=>99})}` stringifies `{}`, not `99` —
        // the spec runs SerializeJSONProperty's toJSON step exactly
        // once per property, then serializes the result STRUCTURALLY
        // only). A result that is itself an object still walks its OWN
        // members through the ordinary loop below, and THOSE recurse
        // with skip=0 — a CHILD is always a fresh property, so its own
        // toJSON (if any) still fires (oracle-measured:
        // `{toJSON:()=>({x:{toJSON:()=>7}})}` → `{"x":7}`).
        if (dyn.urlLive) {
          // Unit I: a URL serializes through its toJSON — its href string.
          dyn.objPayload(c, (x) => x.localGet(0));
          c.refTest(dyn.objUrlT());
          c.ifVoid();
          dyn.boxStr(c, (x) => {
            dyn.objPayload(x, (y) => y.localGet(0));
            x.call(dyn.urlHref());
          });
          c.call(idx);
          c.return_();
          c.end();
        }
        if (dyn.accessorsLive) {
          // Unit A2: a `toJSON` that is an island GETTER would run from the
          // keyGet below, outside the reentrancy bracket the call itself
          // gets — refused by name.
          dyn.objPayload(c, (x) => x.localGet(0));
          this.deps.lit(c, "toJSON");
          c.call(dyn.objGetRaw());
          c.localTee(TJ);
          c.refIsNull();
          c.i32Eqz();
          c.ifVoid();
          c.localGet(TJ);
          dyn.isAccessorCell(c);
          c.ifVoid();
          dyn.refuseAccessor(c);
          c.unreachable();
          c.end();
          c.end();
        }
        c.globalGet(this.jbSkipToJson());
        c.i32Eqz();
        c.ifVoid();
        {
          if (dyn.errViewLive) {
            // GH #191: a mirrored error's toJSON method is called here (the
            // call-mode read; reading a method as a value stops)
            dyn.objPayload(c, (x) => x.localGet(0));
            this.deps.lit(c, "toJSON");
            c.call(dyn.errLiveMemberCall());
            c.localTee(TJ);
            c.refIsNull();
            c.ifVoid();
            c.localGet(0);
            this.deps.lit(c, "toJSON");
            c.i32Const(0); // opt=false
            c.call(dyn.keyGetUnreplaced());
            c.localSet(TJ);
            c.end();
          } else {
            c.localGet(0);
            this.deps.lit(c, "toJSON");
            c.i32Const(0); // opt=false
            c.call(dyn.keyGetUnreplaced());
            c.localSet(TJ);
          }
          c.localGet(TJ);
          c.structGet(dynT, DYN_KIND);
          c.i32Const(DK.FUNC);
          c.i32Eq();
          c.ifVoid();
          // SAVE: the outer walk's own progress, before handing control
          // to arbitrary user code that may reenter this SAME machinery.
          this.emitJbSwapOut(c, SAVEDBUF, SAVEDLEN);
          c.globalGet(this.seen());
          c.localSet(SAVEDSEEN);
          c.refNull(this.seenArr()); // isolate: the reentrant call gets a FRESH stack (jbEnter allocates on null), never touching the outer's frames
          c.globalSet(this.seen());
          c.globalGet(this.seenLen());
          c.localSet(SAVEDSEENLEN);
          c.globalGet(this.jbDepth());
          c.localSet(SAVEDDEPTH);
          c.globalGet(this.circHit());
          c.localSet(SAVEDCIRC);
          c.localGet(0);
          c.call(dyn.thisPush());
          c.localGet(TJ);
          dyn.pushNewArr(c);
          c.localSet(AV);
          c.localGet(AV);
          dyn.boxStr(c, (x) => x.globalGet(this.jbToJsonKey()));
          c.call(dyn.arrPush());
          c.localGet(AV);
          this.deps.lit(c, "value");
          c.call(dyn.callFn());
          c.localSet(TR);
          c.call(dyn.thisPop());
          // RESTORE: unconditionally — on the throw path the outer walk
          // is about to unwind anyway (nothing further reads this
          // state), and on the success path this is EXACTLY what makes
          // the container write that continues below pick up where it
          // left off, byte for byte and cycle-detection-frame for frame
          // (frame-for-frame is now LITERALLY true again: `v` itself was
          // NEVER pushed in this branch, so there is nothing of THIS
          // call's own to have leaked in the first place — N1's earlier
          // "add jbLeave here" patch is GONE, not merely redundant: with
          // jbEnter relocated below, this branch has no frame to leave).
          this.emitJbSwapIn(c, SAVEDBUF, SAVEDLEN);
          c.localGet(SAVEDSEEN);
          c.globalSet(this.seen());
          c.localGet(SAVEDSEENLEN);
          c.globalSet(this.seenLen());
          c.localGet(SAVEDDEPTH);
          c.globalSet(this.jbDepth());
          c.localGet(SAVEDCIRC);
          c.globalSet(this.circHit());
          c.globalGet(this.deps.excKind());
          c.ifVoid();
          c.i32Const(0);
          c.return_();
          c.end();
          c.i32Const(1);
          c.globalSet(this.jbSkipToJson());
          c.localGet(TR);
          c.call(idx);
          c.return_();
          c.end();
        }
        c.end();
        // Reached with skip=1 (this `v` IS already a post-toJSON value —
        // the recursive call just above) or skip=0 with no callable
        // toJSON found (the ordinary case) — either way, `v` (param 0)
        // is EXACTLY what SerializeJSONObject's own stack push and depth
        // increment (jbEnter) must key on now.
        if (dyn.accessorsLive) {
          // Unit A2: the members walk runs island GETTERS (objWalk's
          // entries mode answers what each returns), which is arbitrary
          // user code — so it runs FIRST, inside the same save/restore
          // bracket a toJSON call gets (a getter may stringify too), and
          // a getter that throws ends the walk with its error pending.
          this.emitJbSwapOut(c, SAVEDBUF, SAVEDLEN);
          c.globalGet(this.seen());
          c.localSet(SAVEDSEEN);
          c.refNull(this.seenArr());
          c.globalSet(this.seen());
          c.globalGet(this.seenLen());
          c.localSet(SAVEDSEENLEN);
          c.globalGet(this.jbDepth());
          c.localSet(SAVEDDEPTH);
          c.globalGet(this.circHit());
          c.localSet(SAVEDCIRC);
          c.localGet(0);
          // GH #191: a mirrored error lists its own keys (errListBox)
          if (dyn.errViewLive) c.call(dyn.errListBox());
          c.i32Const(2); // Object.entries mode
          c.call(dyn.objWalk());
          c.localSet(ENTS);
          this.emitJbSwapIn(c, SAVEDBUF, SAVEDLEN);
          c.localGet(SAVEDSEEN);
          c.globalSet(this.seen());
          c.localGet(SAVEDSEENLEN);
          c.globalSet(this.seenLen());
          c.localGet(SAVEDDEPTH);
          c.globalSet(this.jbDepth());
          c.localGet(SAVEDCIRC);
          c.globalSet(this.circHit());
          c.globalGet(this.deps.excKind());
          c.ifVoid();
          c.i32Const(0);
          c.return_();
          c.end();
        }
        dyn.objPayload(c, (x) => x.localGet(0));
        c.localSet(OP);
        // SEMANTICS.md S138: an Error subclass's own name (Node prints it).
        c.localGet(OP);
        c.call(dyn.errNameListFence());
        c.localGet(OP);
        c.i32Const(0); // prints as an Object
        c.call(this.jbEnter());
        c.i32Eqz();
        c.ifVoid();
        c.i32Const(0);
        c.return_();
        c.end();
        c.i32Const(0x7b); // '{'
        c.call(this.jbPutc());
        if (hideErr) {
          c.localGet(0);
          if (dyn.errViewLive) c.call(dyn.errListBox());
          c.call(dyn.isError());
          c.localSet(ISERR);
        }
        if (!dyn.accessorsLive) {
          // Own-key ORDER, through the one helper that defines it.
          c.localGet(0);
          // GH #191: a mirrored error lists its own keys (errListBox)
          if (dyn.errViewLive) c.call(dyn.errListBox());
          c.i32Const(2); // Object.entries mode
          c.call(dyn.objWalk());
          c.localSet(ENTS);
        }
        dyn.arrPayload(c, (x) => x.localGet(ENTS));
        c.localSet(V);
        dyn.arrLen(c, (x) => x.localGet(V));
        c.localSet(N);
        c.i32Const(0);
        c.localSet(I);
        c.i32Const(1);
        c.localSet(FIRST);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeU();
        c.brIf(1);
        dyn.arrOwn(c, (x) => x.localGet(V), (x) => x.localGet(I), "pair");
        c.localSet(E);
        dyn.arrPayload(c, (x) => x.localGet(E));
        c.localSet(P);
        // An absent MEMBER drops with its key, so the kind decides before
        // anything is written — no probe buffer needed (see the header).
        dyn.arrOwn(c, (x) => x.localGet(P), (x) => x.i32Const(1), "pair");
        c.structGet(dynT, DYN_KIND);
        c.localSet(MK);
        c.localGet(MK);
        c.i32Const(DK.UNDEF);
        c.i32Eq();
        c.localGet(MK);
        c.i32Const(DK.FUNC);
        c.i32Eq();
        c.i32Or();
        if (hideErr) {
          // name / message / stack / the marker of an Error: not enumerable
          // (an assigned stack stays non-enumerable in V8, as Node shows).
          c.localGet(ISERR);
          c.ifResult(I32);
          for (const [i, key] of ["%error", "name", "message", "stack"].entries()) {
            dyn.arrOwn(c, (x) => x.localGet(P), (x) => x.i32Const(0), "pair");
            c.structGet(dynT, DYN_REF);
            emitFlatCast(c, strT);
            this.deps.lit(c, key);
            c.call(this.deps.strEq!());
            if (i > 0) c.i32Or();
          }
          c.else_();
          c.i32Const(0);
          c.end();
          c.i32Or();
        }
        c.i32Eqz();
        c.ifVoid();
        const drop = memberDrop(this, c, FIRST, PRESENT, BUF); // GH #914
        if (hideErr) {
          // GH #193: an own `name` a program wrote serializes in its
          // place; a `message` written over "" stops by name (err-own.ts).
          c.localGet(ISERR);
          c.ifVoid();
          dyn.errOwn.jsonEntry(c, P, OP);
          c.end();
        }
        c.localGet(FIRST);
        c.i32Eqz();
        c.ifVoid();
        c.i32Const(0x2c); // ','
        c.call(this.jbPutc());
        c.end();
        c.i32Const(0);
        c.localSet(FIRST);
        dyn.arrOwn(c, (x) => x.localGet(P), (x) => x.i32Const(0), "pair");
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, strT);
        c.call(this.jbPutStr());
        c.i32Const(0x3a); // ':'
        c.call(this.jbPutc());
        // The edge, for the circular message's `property 'x'` line.
        dyn.arrOwn(c, (x) => x.localGet(P), (x) => x.i32Const(0), "pair");
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, strT);
        c.call(this.jbEdgeProp());
        // SB8: the member's key is its OWN name.
        dyn.arrOwn(c, (x) => x.localGet(P), (x) => x.i32Const(0), "pair");
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, strT);
        c.globalSet(this.jbToJsonKey());
        c.i32Const(0);
        c.globalSet(this.jbSkipToJson());
        dyn.arrOwn(c, (x) => x.localGet(P), (x) => x.i32Const(1), "pair");
        c.call(idx);
        drop();
        c.globalGet(this.deps.excKind());
        c.ifVoid();
        c.i32Const(0);
        c.return_();
        c.end();
        c.end();
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.i32Const(0x7d); // '}'
        c.call(this.jbPutc());
        c.call(this.jbLeave());
        c.i32Const(1);
        c.return_();
      });

      // Buffer's own `toJSON` returns {type:"Buffer",data:[...]}; a plain
      // Uint8Array has no toJSON and stringifies as its own enumerable
      // own-keys — the numeric indices, exactly Object.keys' answer
      // (measured: `JSON.stringify(Buffer.from([1,2,3]))` →
      // `{"type":"Buffer","data":[1,2,3]}`;
      // `JSON.stringify(new Uint8Array([1,2,3]))` → `{"0":1,"1":2,"2":3}`).
      this.emitKindArm(c, K, [DK.BYTES], () => {
        dyn.bytesPayloadBytes(c, (x) => x.localGet(0));
        c.localSet(AB);
        dyn.bytesLenI32(c, (x) => x.localGet(AB));
        c.localSet(N);
        dyn.bytesPayload(c, (x) => x.localGet(0));
        c.structGet(dyn.bytesPayloadT(), BYTES_PAYLOAD_IS_BUFFER);
        c.localSet(BUF);
        c.localGet(BUF);
        c.ifVoid();
        this.deps.lit(c, '{"type":"Buffer","data":[');
        c.call(this.jbPuts());
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeU();
        c.brIf(1);
        c.localGet(I);
        c.ifVoid();
        c.i32Const(0x2c); // ','
        c.call(this.jbPutc());
        c.end();
        c.localGet(AB);
        c.localGet(I);
        c.f64ConvertI32U();
        c.call(this.deps.bytesGet());
        c.call(this.jbPutF64());
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        this.deps.lit(c, "]}");
        c.call(this.jbPuts());
        c.else_();
        c.i32Const(0x7b); // '{'
        c.call(this.jbPutc());
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeU();
        c.brIf(1);
        c.localGet(I);
        c.ifVoid();
        c.i32Const(0x2c); // ','
        c.call(this.jbPutc());
        c.end();
        c.localGet(I);
        c.f64ConvertI32U();
        c.call(this.deps.f64ToStr());
        c.call(this.jbPutStr());
        c.i32Const(0x3a); // ':'
        c.call(this.jbPutc());
        c.localGet(AB);
        c.localGet(I);
        c.f64ConvertI32U();
        c.call(this.deps.bytesGet());
        c.call(this.jbPutF64());
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.i32Const(0x7d); // '}'
        c.call(this.jbPutc());
        c.end();
        c.i32Const(1);
        c.return_();
      });
      // HANDLE and JSVAL: no producer on this tier can build one (runtime
      // handles and the island bridge both refuse upstream of here), so
      // reaching this point means the dyn surface grew a kind without
      // growing this walk. INC-29 U1: a node:net handle is fenced, loudly.
      if (dyn.typedLive) {
        // Unit I: a typed array held in a dynamic value (JSVAL-tagged).
        dyn.isTyped(c, 0, K);
        c.ifVoid();
        this.deps.fence(c, (x) => this.deps.lit(x, "JSON.stringify of a typed array held in a dynamic value is not supported yet"));
        c.i32Const(0);
        c.return_();
        c.end();
      }
      if (dyn.handleLive()) {
        c.localGet(K);
        c.i32Const(DK.HANDLE);
        c.i32Eq();
        c.ifVoid();
        this.deps.fence(c, (x) => this.deps.lit(x, `JSON.stringify of a ${dyn.handleNoun()} is not supported yet`));
        c.i32Const(0);
        c.return_();
        c.end();
      }
      c.unreachable();
      this.mb.setBody(
        idx,
        [
          I32,
          dyn.arrRef(),
          I32,
          I32,
          dyn.dynRef(),
          dyn.dynRef(),
          dyn.arrRef(),
          I32,
          I32,
          I32,
          dyn.objRef(),
          this.deps.bytesRefU8(),
          I32,
          dyn.dynRef(),
          dyn.arrRef(),
          dyn.dynRef(),
          this.deps.strRef(),
          { kind: "ref", nullable: true, typeIndex: this.seenArr() },
          I32,
          I32,
          I32,
          ...(hideErr ? [I32] : []),
          I32, // SAVEDLEN
        ],
        c.bytes(),
      );
    }
  },
} satisfies ThisType<JsonBuilder> & PartMethods;

declare module "../json.js" {
  interface JsonBuilder {
    putDyn: (typeof jbPutDynPart)["putDyn"];
    buildPutDyn: (typeof jbPutDynPart)["buildPutDyn"];
  }
}
