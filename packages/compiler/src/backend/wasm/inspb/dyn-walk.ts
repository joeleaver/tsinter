/* InspectBuilder part: the dyn walker itself (dynV, `%w.insp.dyn`'s body).
 *
 * Installed on InspectBuilder.prototype by installPart (inspect.ts). */
import { Code } from "../code.js";
import { emitArrItems, emitNumAt } from "../inspect-arr-items.js";
import { andNoExtras, emitExtrasEntries } from "./extras-entries.js";
import { emitFlatCast } from "../stringsb/flat.js";
import {
  BYTES_PAYLOAD_IS_BUFFER,
  DK,
  DYN_KIND,
  DYN_NUM,
  DYN_REF,
  FN_CLOS,
  FN_SIG,
  OBJ_LEN,
  OBJ_PROTO,
  OBJ_PROTO_MAP,
  OBJ_PROTO_NULL,
  OBJ_PROTO_WEAKMAP,
  VIEW_TOKEN,
} from "../dynb/layout.js";
import { F64, I32 } from "../module.js";
import { MAX_ARRAY_LENGTH, MAX_DYN_DEPTH, INTERRUPTED, NULL_PROTO, EQ_REF } from "./consts.js";
import type { InspectBuilder } from "../inspect.js";
import type { PartMethods } from "../assembler/install-part.js";

export const inspDynWalkPart = {
  /** `%w.insp.dynV(d, recurse, depth)` → the walk itself, answering a
   * RENDERING (inspect-buffer.ts) so a child is referenced by its parent,
   * never copied into it. RECURSIVE. */
  dynV(): number {
    const dyn = this.deps.dyn();
    return this.cached("dynV", [dyn.dynRef(), F64, F64], [EQ_REF], (idx) => {
      const dynT = dyn.dynT();
      const objT = dyn.objT();
      const strT = this.deps.strType();
      const strRef = this.deps.strRef();
      const c = new Code();
      const D = 0;
      const RECURSE = 1;
      const DEPTH = 2;
      const K = 3;
      const MARK = 4;
      const V = 5; // the ARR payload, or objWalk's entries vector
      const O = 6; // the OBJ payload
      const N = 7;
      const I = 8;
      const SHOWN = 9;
      const MORE = 10;
      const NP = 11; // nullProto
      const ID = 12; // the circular id (f64)
      const E = 13; // one element, or one [key, value] pair
      const P = 14; // the pair's payload vector
      const KS = 15; // the key's rendering
      const VS = 16; // the value's rendering
      const R = 17; // the composite's rendering
      const ENTS = 18; // objWalk's result box
      const NAME = 19; // the render name: keyGet(D,"name",0), tables-then-FN_NAME
      const AB = 20; // BYTES: the aliased $bytes ref (S014's amendment)
      const BASE = 21; // BYTES: the "Uint8Array(N) " prefix
      const CLOS = 22; // P4 SITE D: FUNC's FN_CLOS, the circCheck/seenPush/refWrap key
      const PREFIX = 23; // P4 SITE D: the "[Function: name]" piece, built before the block
      const CN = 24; // units U3 + U4: the prototype chain's constructor name (null: none / Object)
      const MK2 = 25; // units U3 + U4: the region mark the class prefix renders in
      const OID = 26; // the circular identity: the payload, or a VIEW's token
      const OC = 27; // ARR: the output entries pushed (inspect-arr-items.ts)
      const J = 28; // ARR: the end of a run of holes
      const KV = 29; // MAP: the key's rendering
      /** OID := the composite's circular identity. A VIEW's payload is a
       * fresh snapshot per read, so its identity is the static value it
       * views (the token two views of one value share, and what the typed
       * printers push): a cycle through a typed record a dynamic slot
       * holds is found (S125 unit 2 review). */
      const identity = (payload: number): void => {
        if (dyn.viewsLive) {
          c.localGet(D);
          c.structGet(dyn.dynT(), DYN_REF);
          c.refTest(dyn.viewT());
          c.ifResult(EQ_REF);
          dyn.viewField(c, (x) => x.localGet(D), VIEW_TOKEN);
          c.else_();
          c.localGet(payload);
          c.end();
        } else {
          c.localGet(payload);
        }
        c.localSet(OID);
      };
      /** recurse + 1 — the depth children format at. */
      const deeper = (): void => {
        c.localGet(RECURSE);
        c.f64Const(1);
        c.f64Add();
      };
      /** The pending check every recursive step carries: a fence anywhere
       * in the tree abandons the render, and the arm that threw has
       * already reset the engine, so bailing touches nothing. */
      const bailIfPending = (): void => {
        c.globalGet(this.deps.excKind());
        c.ifVoid();
        c.refNull(strT);
        c.return_();
        c.end();
      };
      /** `[Circular *N]` when `slot` holds an id the circular check just
       * assigned. */
      const circularAnswer = (): void => {
        c.localGet(ID);
        c.f64Const(0);
        c.f64Ne();
        c.ifVoid();
        c.localGet(ID);
        c.call(this.circular());
        c.return_();
        c.end();
      };

      c.localGet(D);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);

      if (dyn.typedLive) {
        // Unit I: Node prints `Uint32Array(2) [ 7, 900000001 ]`; not built
        // for a typed array held in a dynamic value — refused by name.
        dyn.isTyped(c, D, K);
        c.ifVoid();
        this.deps.fence(c, (x) => this.deps.lit(x, "inspecting a typed array held in a dynamic value is not supported yet"));
        c.refNull(this.deps.strType());
        c.return_();
        c.end();
      }
      /* The scalar arms: no frame, no recursion, no circular state. */
      this.kindArm(c, K, [DK.NULL], () => {
        this.deps.lit(c, "null");
        c.return_();
      });
      if (dyn.accessorsLive) {
        // Unit A2: an island getter member, reached only as an entry of
        // the OBJ arm's raw walk — Node prints `[Getter]` and never runs it.
        this.kindArm(c, K, [DK.JSVAL], () => {
          if (dyn.objModelLive) {
            // Units U3 + U4: `[Getter/Setter]` / `[Setter]` too.
            c.localGet(D);
            c.call(dyn.om.cellText());
          } else {
            this.deps.lit(c, "[Getter]");
          }
          c.return_();
        });
      }
      if (dyn.symLive) {
        // a symbol: `Symbol(desc)`, as inspect prints it
        this.kindArm(c, K, [DK.SYMBOL], () => {
          dyn.symPayload(c, D);
          c.call(dyn.symToStr());
          c.return_();
        });
      }
      const big = this.deps.big;
      if (big !== undefined) {
        this.kindArm(c, K, [DK.BIGINT], () => {
          c.localGet(D);
          c.structGet(dynT, DYN_REF);
          c.refCast(big.bigType());
          c.call(big.inspect());
          c.return_();
        });
      }
      this.kindArm(c, K, [DK.UNDEF], () => {
        this.deps.lit(c, "undefined");
        c.return_();
      });
      this.kindArm(c, K, [DK.BOOL], () => {
        // The flag widened into the num slot at box time (dyn.ts).
        c.localGet(D);
        c.structGet(dynT, DYN_NUM);
        c.f64Const(0);
        c.f64Ne();
        c.ifResult(strRef);
        this.deps.lit(c, "true");
        c.else_();
        this.deps.lit(c, "false");
        c.end();
        c.return_();
      });
      this.kindArm(c, K, [DK.NUM], () => {
        c.localGet(D);
        c.structGet(dynT, DYN_NUM);
        c.call(this.deps.inspF64());
        c.return_();
      });
      this.kindArm(c, K, [DK.STR], () => {
        // A dyn string INSIDE a composite quotes like any other string;
        // only the top-level %s/console.log position passes it verbatim,
        // which is `insp.dynS`'s whole job.
        c.localGet(D);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, strT);
        c.call(this.str());
        c.return_();
      });
      this.kindArm(c, K, [DK.FUNC], () => {
        // %o: Node lists length, name, arguments, caller and prototype.
        this.hiddenFence(c, "a function value");
        // GH #135: a class Node defines in JavaScript, read as a dynamic
        // value's constructor (SIG -3) — Node renders `[class X extends
        // Y]`, which the stand-in cannot.
        dyn.fnPayload(c, (x) => x.localGet(D));
        c.structGet(dyn.fnT(), FN_SIG);
        c.i32Const(-3);
        c.i32Eq();
        // (units U3 + U4: a member-less class over a dynamic base, SIG -8)
        dyn.fnPayload(c, (x) => x.localGet(D));
        c.structGet(dyn.fnT(), FN_SIG);
        c.i32Const(-8);
        c.i32Eq();
        c.i32Or();
        c.ifVoid();
        this.deps.fence(c, (x) => this.deps.lit(x, "inspecting a class read as a dynamic value's constructor (Node renders '[class …]') is not supported yet"));
        c.refNull(strT);
        c.return_();
        c.end();
        // NAME: keyGet's OWN precedence (tables, THEN FN_NAME's built-in
        // fallback — a null FN_NAME already reads back as "" through
        // that path: C's `name && name[0]`, ported once, in keyGet, not
        // twice) answers BOTH "what name to render" and "is this
        // anonymous" in one call — a REDEFINED `name` entry (the
        // mustCall shape) is reflected here for free. P4 §3's own
        // closing note: "should be ONE helper, not two."
        c.localGet(D);
        this.deps.lit(c, "name");
        c.i32Const(0);
        c.call(dyn.keyGet());
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, strT);
        c.localSet(NAME);

        // properties: ENUMERABLE-only (H-4), insertion order — LOG's
        // own compact:3 walk does not sort (the SAME asymmetry P2
        // measured for plain objects; CF's own arm below sorts).
        c.localGet(D);
        c.i32Const(2); // Object.entries mode
        c.call(dyn.objWalk());
        c.localSet(ENTS);
        dyn.arrPayload(c, (x) => x.localGet(ENTS));
        c.localSet(V);
        dyn.arrLen(c, (x) => x.localGet(V));
        c.localSet(N);

        // The base "[Function: name]" / "[Function (anonymous)]" piece
        // — UNCHANGED shape, fed by NAME above instead of a raw FN_NAME
        // read (this substitution alone is what makes a REDEFINED name
        // render, since keyGet already prefers the table entry).
        // GH #156: the header's constructor name is the function's kind
        // ("[AsyncFunction: f]", "[GeneratorFunction (anonymous)]").
        c.globalGet(this.len());
        c.localSet(MARK);
        c.i32Const(0x5b); // '['
        c.call(this.ibPutc());
        c.localGet(D);
        c.call(this.fnKind());
        c.call(this.ibPuts());
        c.localGet(NAME);
        c.arrayLen();
        c.i32Eqz();
        c.ifVoid();
        this.deps.lit(c, " (anonymous)");
        c.call(this.ibPuts());
        c.else_();
        this.deps.lit(c, ": ");
        c.call(this.ibPuts());
        c.localGet(NAME);
        c.call(this.ibPuts());
        c.end();
        c.i32Const(0x5d); // ']'
        c.call(this.ibPutc());
        c.localGet(MARK);
        c.call(this.ibTake());
        c.localSet(PREFIX);

        // No own enumerable properties: the base alone — CURRENT
        // BEHAVIOUR, untouched. Comes BEFORE circCheck, matching the
        // OBJ/ARR arms' own N===0 shortcut ("an empty [thing] cannot be
        // on the traversal path"): the two negative rows named-0props
        // and mustCall-name-length (H-4's own required negatives) both
        // depend on this returning bare, and MEASURED — a non-enumerable
        // self-reference (`defineProperties(g,{self:{value:g,
        // enumerable:false}})`) renders plain "[Function: g]" with NO
        // circular marker, because Node's own renderer never visits a
        // hidden property either.
        c.localGet(N);
        c.i32Eqz();
        c.ifVoid();
        c.localGet(PREFIX);
        c.return_();
        c.end();

        // A function WITH own enumerable properties fully joins the
        // SAME identity tracking OBJ/ARR use — MEASURED: `g.self = g`
        // renders "<ref *1> [Function: g] { self: [Circular *1] }",
        // byte-exact shape to the OBJ/ARR case. Keyed on FN_CLOS, the
        // SAME identity `===`/SITE A's own property table use, NOT the
        // fnPayload struct — SITE A's own reason (a payload struct is
        // not stable across two boxings of the same function) applies
        // to circularity identity identically.
        dyn.fnPayload(c, (x) => x.localGet(D));
        c.structGet(dyn.fnT(), FN_CLOS);
        c.localSet(CLOS);
        c.localGet(CLOS);
        c.call(this.circCheck());
        c.localSet(ID);
        circularAnswer();

        // Depth cutoffs. MEASURED: a BARE function ignores `depth`
        // entirely (the N===0 return above, unchanged from before P4),
        // but a function WITH properties collapses to the fully-generic
        // "[Function]" once beyond it — Node drops the NAME too here,
        // unlike OBJ/ARR's bare markers (which never carried one to
        // begin with). `RECURSE > DEPTH` mirrors the OBJ arm's own gate
        // exactly. `RECURSE > MAX_DYN_DEPTH`'s INTERRUPTED form is
        // mirrored STRUCTURALLY from the sibling arms rather than
        // independently Node-measured — this exact combination (a
        // FUNC-with-props reached only through display-depth:null-scale
        // nesting) could not be reproduced in native Node within any
        // practical probe; flagged in FINDINGS, not silently assumed.
        c.localGet(RECURSE);
        c.localGet(DEPTH);
        c.f64Gt();
        const bareHead = (tail: string): void => {
          c.globalGet(this.len());
          c.localSet(MARK);
          c.i32Const(0x5b); // '['
          c.call(this.ibPutc());
          c.localGet(D);
          c.call(this.fnKind());
          c.call(this.ibPuts());
          this.deps.lit(c, tail);
          c.call(this.ibPuts());
          c.localGet(MARK);
          c.call(this.ibTake());
        };
        c.ifVoid();
        bareHead("]");
        c.return_();
        c.end();
        c.localGet(RECURSE);
        c.f64Const(MAX_DYN_DEPTH);
        c.f64Gt();
        c.ifVoid();
        bareHead(INTERRUPTED);
        c.return_();
        c.end();

        // The property block itself: OBJ's own begin/entry/end pipeline
        // (compact:3 grouping, EXTRAS=0/MORE=0 — properties never
        // grid-group, the same as OBJ's own call), fed by objWalk's
        // [key,value] pairs instead of a raw entries array — P4 §3's
        // own instruction: "laid out by each renderer's ORDINARY OBJECT
        // MACHINERY."
        deeper();
        c.call(this.begin());
        c.localGet(CLOS);
        c.call(this.seenPush());
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeS();
        c.brIf(1);
        dyn.arrOwn(c, (x) => x.localGet(V), (x) => x.localGet(I), "pair");
        c.localSet(E);
        dyn.arrPayload(c, (x) => x.localGet(E));
        c.localSet(P);
        dyn.arrOwn(c, (x) => x.localGet(P), (x) => x.i32Const(0), "pair");
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, strT);
        c.call(this.key());
        c.localSet(KS);
        dyn.arrOwn(c, (x) => x.localGet(P), (x) => x.i32Const(1), "pair");
        deeper();
        c.localGet(DEPTH);
        c.call(idx);
        c.localSet(VS);
        bailIfPending();
        c.globalGet(this.len());
        c.localSet(MARK);
        c.localGet(KS);
        c.call(this.ibPuts());
        this.deps.lit(c, ": ");
        c.call(this.ibPuts());
        c.localGet(VS);
        c.call(this.ibPuts());
        c.localGet(MARK);
        c.call(this.ibTakeV());
        c.i32Const(0); // a property entry is never the grid's number case
        c.call(this.entry());
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        // BASE: PREFIX itself — F-3's own fix (rev-23's gate finding).
        // `end()` already implements Node's reduceToSingleString break
        // arithmetic (start = output.length + indentationLvl +
        // braces[0].length + base.length + 10 vs breakLength), reading
        // base.length OFF THIS ARGUMENT (emitBasePrefix, called from
        // BOTH end()'s single-line and multi-line paths) — the SAME
        // mechanism cfValue's own break arithmetic already uses
        // correctly (P2b's BREAK_LENGTH work). Passing "" here, then
        // combining PREFIX+" "+block OUTSIDE end() afterward (the
        // ORIGINAL shape), fed base.length as ZERO into the break
        // decision regardless of the prefix's real length — LOG-only;
        // CF's own cfValue arm was never built this way and needs no
        // change.
        c.localGet(PREFIX);
        this.deps.lit(c, "{");
        this.deps.lit(c, "}");
        deeper();
        c.i32Const(0); // no array extras: properties never grid-group
        c.i32Const(0);
        c.call(this.endV());
        c.localSet(R);
        // refWrap for the `<ref *N> ` marker — MEASURED, comes first of
        // all ("<ref *1> [Function: g] {...}"); end()'s own result R is
        // ALREADY the full "PREFIX {...}" string, no separate combine.
        c.localGet(CLOS);
        c.localGet(R);
        c.call(this.refWrapV());
        c.return_();
      });
      this.kindArm(c, K, [DK.PROMISE], () => {
        // Node renders Promise { <pending> } / Promise { value }. The
        // settled-value rendering would have to re-enter this walker
        // through the promise representation's payload, and the frontend
        // has no type for what comes out; fence loudly instead of a
        // silent-wrong shape (S030, the handle stance).
        c.call(this.reset());
        this.deps.fence(c, (x) =>
          this.deps.lit(x, "util.inspect of a promise value is not supported yet"));
        c.refNull(strT);
        c.return_();
      });

      this.kindArm(c, K, [DK.ARR], () => {
        dyn.arrPayload(c, (x) => x.localGet(D));
        c.localSet(V);
        identity(V);
        dyn.arrLen(c, (x) => x.localGet(V));
        c.localSet(N);
        // The empty answer comes BEFORE the frame (an empty frame renders
        // "[  ]") and before the circular check, which is sound because an
        // empty array cannot be on the traversal path — a self-reference
        // needs a slot to hold it.
        c.localGet(N);
        c.i32Eqz();
        andNoExtras(this, c, OID);
        if (this.deps.showHidden === true) {
          // With showHidden the hidden `length` key keeps an empty array
          // off Node's empty shortcut: it is a frame like any other (its
          // depth counts toward the parent's compact test, and beyond the
          // depth it reads [Array]).
          c.globalGet(this.hidden());
          c.i32Eqz();
          c.i32And();
        }
        c.ifVoid();
        this.deps.lit(c, "[]");
        c.return_();
        c.end();
        c.localGet(OID);
        c.call(this.circCheck());
        c.localSet(ID);
        circularAnswer();
        c.localGet(RECURSE);
        c.localGet(DEPTH);
        c.f64Gt();
        c.ifVoid();
        this.deps.lit(c, "[Array]");
        c.return_();
        c.end();
        // S029: the marker, then a render that still completes.
        c.localGet(RECURSE);
        c.f64Const(MAX_DYN_DEPTH);
        c.f64Gt();
        c.ifVoid();
        this.deps.lit(c, `[Array${INTERRUPTED}`);
        c.return_();
        c.end();
        deeper();
        c.call(this.begin());
        c.localGet(OID);
        c.call(this.seenPush());
        // The items, holes as Node prints them (inspect-arr-items.ts).
        emitArrItems(this.arrItemsDeps(), { c, V, N, I, SHOWN, E, OC, J, renderPresent: () => {
          c.localGet(E);
          deeper();
          c.localGet(DEPTH);
          c.call(idx);
          c.localTee(VS);
          bailIfPending();
        } });
        // Node's groupArrayElements leaves the last entry out of the grid when
        // the output outgrew maxArrayLength.
        c.localGet(OC);
        c.i32Const(MAX_ARRAY_LENGTH);
        c.i32GtS();
        c.localSet(MORE);
        if (this.deps.showHidden === true) {
          // %o: the hidden `[length]: N` entry, last. Node's grid code
          // then reads it as one more output slot: the padStart order
          // tests `value[i]` for every slot (so the entry counts as a
          // number only where `value[101]` is one), and the slot it
          // leaves out of the grid is the LAST one whenever the output
          // outgrows maxArrayLength — here, the `[length]` entry itself.
          c.globalGet(this.hidden());
          c.ifVoid();
          c.globalGet(this.len());
          c.localSet(MARK);
          this.deps.lit(c, "[length]: ");
          c.call(this.ibPuts());
          c.localGet(N);
          c.f64ConvertI32U();
          c.call(this.deps.f64ToStr());
          c.call(this.ibPuts());
          c.localGet(MARK);
          c.call(this.ibTake());
          emitNumAt(this.arrItemsDeps(), { c, V, N }, OC); // value[its output position]
          c.call(this.entry());
          c.localGet(OC);
          c.i32Const(MAX_ARRAY_LENGTH);
          c.i32GeU(); // OC entries before it: the output now has OC + 1
          c.localSet(MORE);
          c.end();
        }
        // An array-extending interface's named members (extras-entries.ts).
        emitExtrasEntries(this, {
          c, OID, ENTS, V, N, I, E, P, KS, VS, MARK, OC, DEPTH, idx, deeper, bailIfPending, MORE,
          beyondOC: (x) => {
            if (this.deps.showHidden === true) x.globalGet(this.hidden());
            else x.i32Const(0);
          },
        });
        this.deps.lit(c, "");
        this.deps.lit(c, "[");
        this.deps.lit(c, "]");
        deeper();
        c.i32Const(1); // arrayExtras: grid grouping applies
        c.localGet(MORE);
        c.call(this.endV());
        c.localSet(R);
        c.localGet(OID);
        c.localGet(R);
        c.call(this.refWrapV());
        c.return_();
      });

      this.kindArm(c, K, [DK.OBJ], () => {
        // Units U3 + U4: globalThis's box (its keys are a stand-in)
        dyn.globalReflectGuard(c, (x) => x.localGet(D));
        dyn.classViewPrintFence(c, D, (x) => {
          x.refNull(strT);
          x.return_();
        });
        dyn.objPayload(c, (x) => x.localGet(D));
        c.localSet(O);
        identity(O);
        if (dyn.urlLive) {
          // Unit I: Node prints a URL as its full URL { href: ..., ... }
          // record, which is not built — refused by name.
          c.localGet(O);
          c.refTest(dyn.objUrlT());
          c.ifVoid();
          this.deps.fence(c, (x) => this.deps.lit(x, "inspecting a URL held in a dynamic value is not supported yet"));
          c.refNull(this.deps.strType());
          c.return_();
          c.end();
        }
        if (this.deps.errDyn !== undefined) {
          // GH #137: an error held in a dynamic value prints as one
          // (S027's stackless bracket form), not as its encoding. The test
          // is the encoding's link to its error (errLinkOf), which user
          // data cannot spell: a parsed `{"%error": true}` prints as the
          // object it is.
          c.localGet(O);
          c.call(dyn.errLinkOf());
          c.refIsNull();
          c.i32Eqz();
          c.ifVoid();
          c.localGet(D);
          c.localGet(RECURSE);
          c.localGet(DEPTH);
          c.call(this.dynError());
          c.return_();
          c.end();
        }
        if (dyn.regexLive) {
          // Unit F1: an island RegExp prints as its literal, Node's form.
          c.localGet(O);
          c.refTest(dyn.objRegexT());
          c.ifVoid();
          c.localGet(O);
          c.call(dyn.regexStr());
          c.return_();
          c.end();
        }
        // Object.create(null)'s dictionary: Node prefixes the rendering
        // with the constructor-less base at EVERY depth, the empty form
        // included, and the beyond-depth answer IS the bare marker (where
        // a plain object says [Object]). `dyn.objCreateNullProto` builds
        // one (INC-27 U5); the arm was filled before that producer landed,
        // the dyn surface's standing rule that an arm is filled before the
        // payload that reaches it lands.
        // Board #218: in a module that builds an opaque container
        // stand-in, NP holds the proto CODE and every form below answers
        // as that class — Node's `Map(0) {}`, `WeakMap { <items unknown> }`
        // (a weak collection is never the empty form: its first entry is
        // the marker), `[Map]` beyond the depth, `[Map: ...]` for S029.
        // Elsewhere NP is the 0/1 flag and these are the plain forms.
        const builtins = dyn.builtinObjsLive;
        const byProto = (render: (name: string) => string, plain: (c: Code) => void): void => {
          if (builtins) dyn.pushByBuiltinProto(c, NP, render, plain);
          else plain(c);
        };
        const npOr = (nullForm: string, plainForm: string) => (x: Code): void => {
          x.localGet(NP);
          dyn.protoIsNull(x);
          x.ifResult(strRef);
          this.deps.lit(x, nullForm);
          x.else_();
          if (dyn.objModelLive) {
            // Units U3 + U4: an object whose chain names a constructor
            // prints it the way Node does (`Point { x: 1 }`, `[Point]`).
            const at = plainForm.indexOf("Object") >= 0 ? plainForm.indexOf("Object") : plainForm === "{}" || plainForm === "{" ? 0 : -1;
            if (at >= 0) {
              x.localGet(CN);
              x.refIsNull();
              x.ifResult(strRef);
              this.deps.lit(x, plainForm);
              x.else_();
              const head = plainForm.indexOf("Object") >= 0 ? plainForm.slice(0, at) : "";
              const tail = plainForm.indexOf("Object") >= 0 ? plainForm.slice(at + "Object".length) : " " + plainForm;
              x.globalGet(this.len());
              x.localSet(MK2);
              this.deps.lit(x, head);
              x.call(this.ibPuts());
              x.localGet(CN);
              x.call(this.ibPuts());
              this.deps.lit(x, tail);
              x.call(this.ibPuts());
              x.localGet(MK2);
              x.call(this.ibTake());
              x.end();
            } else {
              this.deps.lit(x, plainForm);
            }
          } else {
            this.deps.lit(x, plainForm);
          }
          x.end();
        };
        if (dyn.objModelLive) {
          c.localGet(D);
          c.call(dyn.om.ctorName());
          c.localSet(CN);
          // Units U3 + U4: a null prototype set later prints Node's
          // `[Object: null prototype]`; a chain ending null further up
          // (Node's `N <[Object: null prototype] {}>` form) stops by name.
          c.localGet(O);
          c.call(dyn.om.protoEnd());
          c.localTee(MK2);
          c.i32Const(2);
          c.i32Eq();
          c.ifVoid();
          this.deps.fence(c, (x) => this.deps.lit(x, "inspecting an object whose prototype chain ends in a null prototype is not supported yet"));
          c.end();
        }
        c.localGet(O);
        c.structGet(objT, OBJ_PROTO);
        c.localSet(NP);
        if (dyn.objModelLive) {
          c.localGet(MK2);
          c.i32Const(1);
          c.i32Eq();
          c.ifVoid();
          c.i32Const(OBJ_PROTO_NULL);
          c.localSet(NP);
          c.end();
        }
        c.localGet(O);
        c.structGet(objT, OBJ_LEN);
        c.localSet(N);
        c.localGet(N);
        c.i32Eqz();
        if (builtins) {
          c.localGet(NP);
          c.i32Const(OBJ_PROTO_WEAKMAP);
          c.i32LtU();
          c.i32And();
          if (dyn.builtinTablesLive) {
            // GH #183/#185: an untyped Map with entries is no empty form.
            c.localGet(D);
            c.call(dyn.builtinMapSize());
            c.f64Const(0);
            c.f64Eq();
            c.i32And();
          }
        }
        c.ifVoid();
        byProto((name) => `${name}(0) {}`, npOr(`${NULL_PROTO} {}`, "{}"));
        c.return_();
        c.end();
        c.localGet(OID);
        c.call(this.circCheck());
        c.localSet(ID);
        circularAnswer();
        c.localGet(RECURSE);
        c.localGet(DEPTH);
        c.f64Gt();
        c.ifVoid();
        byProto((name) => `[${name}]`, npOr(NULL_PROTO, "[Object]"));
        c.return_();
        c.end();
        // S029 again. Node builds this text as `[${constructorName}: ...]`
        // over a constructor name that is ALREADY bracketed for a
        // null-prototype dictionary, so the doubled bracket is Node's own
        // (measured, not a transcription slip).
        c.localGet(RECURSE);
        c.f64Const(MAX_DYN_DEPTH);
        c.f64Gt();
        c.ifVoid();
        byProto((name) => `[${name}${INTERRUPTED}`, npOr(`[${NULL_PROTO}${INTERRUPTED}`, `[Object${INTERRUPTED}`));
        c.return_();
        c.end();
        deeper();
        c.call(this.begin());
        c.localGet(OID);
        c.call(this.seenPush());
        if (builtins) {
          // A weak collection's first entry: Node's formatWeakCollection
          // without showHidden.
          c.localGet(NP);
          c.i32Const(OBJ_PROTO_WEAKMAP);
          c.i32GeU();
          if (this.deps.showHidden === true) {
            // With showHidden Node previews the (here always empty)
            // entries instead: `WeakMap { x: 1 }`, `WeakSet {  }`.
            c.globalGet(this.hidden());
            c.i32Eqz();
            c.i32And();
          }
          c.ifVoid();
          this.deps.lit(c, "<items unknown>");
          c.i32Const(0);
          c.call(this.entry());
          c.end();
          if (this.deps.showHidden === true && dyn.builtinTablesLive) {
            // GH #183/#185: with showHidden Node previews a weak
            // collection's entries, which S114 (d) fences by name — the
            // stand-in's were always empty, its table's need not be.
            c.globalGet(this.hidden());
            c.ifVoid();
            c.localGet(D);
            c.call(dyn.builtinWeakSize());
            c.f64Const(0);
            c.f64Gt();
            c.ifVoid();
            c.localGet(NP);
            c.i32Const(OBJ_PROTO_WEAKMAP);
            c.i32Eq();
            c.ifVoid();
            this.deps.fence(c, (x) => this.deps.lit(x, "util.inspect of a WeakMap inside the scriptc island is not supported yet (SEMANTICS.md S114)"));
            c.end();
            this.deps.fence(c, (x) => this.deps.lit(x, "util.inspect of a WeakSet inside the scriptc island is not supported yet (SEMANTICS.md S114)"));
            c.end();
            c.end();
          }
        }
        if (builtins && dyn.builtinTablesLive) {
          // GH #183/#185: an untyped Map's entries, `key => value` in
          // insertion order, before its own properties (Node's formatMap).
          c.localGet(NP);
          c.i32Const(OBJ_PROTO_MAP);
          c.i32Eq();
          c.ifVoid();
          c.localGet(D);
          c.call(dyn.builtinMapEntries());
          c.localSet(ENTS);
          dyn.arrPayload(c, (x) => x.localGet(ENTS));
          c.localSet(V);
          dyn.arrLen(c, (x) => x.localGet(V));
          c.localSet(N);
          c.i32Const(0);
          c.localSet(I);
          c.block();
          c.loop();
          c.localGet(I);
          c.localGet(N);
          c.i32GeS();
          c.brIf(1);
          // Node's maxArrayLength: past 100 entries, "... n more items".
          c.localGet(I);
          c.i32Const(MAX_ARRAY_LENGTH);
          c.i32GeS();
          c.ifVoid();
          c.localGet(N);
          c.localGet(I);
          c.i32Sub();
          c.f64ConvertI32S();
          c.call(this.moreItems());
          c.i32Const(0);
          c.call(this.entry());
          c.br(2);
          c.end();
          dyn.arrOwn(c, (x) => x.localGet(V), (x) => x.localGet(I), "pair");
          c.localSet(E);
          dyn.arrPayload(c, (x) => x.localGet(E));
          c.localSet(P);
          dyn.arrOwn(c, (x) => x.localGet(P), (x) => x.i32Const(0), "pair");
          deeper();
          c.localGet(DEPTH);
          c.call(idx);
          c.localSet(KV);
          bailIfPending();
          dyn.arrOwn(c, (x) => x.localGet(P), (x) => x.i32Const(1), "pair");
          deeper();
          c.localGet(DEPTH);
          c.call(idx);
          c.localSet(VS);
          bailIfPending();
          c.globalGet(this.len());
          c.localSet(MARK);
          c.localGet(KV);
          c.call(this.ibPuts());
          this.deps.lit(c, " => ");
          c.call(this.ibPuts());
          c.localGet(VS);
          c.call(this.ibPuts());
          c.localGet(MARK);
          c.call(this.ibTakeV());
          c.i32Const(0);
          c.call(this.entry());
          c.localGet(I);
          c.i32Const(1);
          c.i32Add();
          c.localSet(I);
          c.br(0);
          c.end();
          c.end();
          c.end();
        }
        // Own-key ORDER, through the one helper that defines it. The
        // receiver is an OBJ, so this walk cannot throw. Where island
        // getters exist (unit A2) it is objWalk's raw entries mode, which
        // hands an accessor member back as its cell (rendered `[Getter]`
        // below, Node's text) instead of calling the getter.
        c.localGet(D);
        // Object.entries mode; symbol-keyed entries after the string keys
        c.i32Const((dyn.accessorsLive ? 3 : 2) | (dyn.symLive ? 8 : 0));
        c.call(dyn.objWalk());
        c.localSet(ENTS);
        dyn.arrPayload(c, (x) => x.localGet(ENTS));
        c.localSet(V);
        dyn.arrLen(c, (x) => x.localGet(V));
        c.localSet(N);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeS();
        c.brIf(1);
        dyn.arrOwn(c, (x) => x.localGet(V), (x) => x.localGet(I), "pair");
        c.localSet(E);
        dyn.arrPayload(c, (x) => x.localGet(E));
        c.localSet(P);
        // Key and value are both rendered into their OWN regions, closed
        // before the entry's region opens — C's order (it computes `val`
        // before initializing the entry buffer), and the one that keeps
        // this walker out of the nested-open-region case entirely.
        dyn.arrOwn(c, (x) => x.localGet(P), (x) => x.i32Const(0), "pair");
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, strT);
        if (dyn.symLive) {
          // a symbol's reserved key prints as `[Symbol(desc)]`
          c.localTee(KS);
          c.call(dyn.reservedKey());
          c.ifResult(this.deps.strRef());
          c.localGet(KS);
          c.call(dyn.symKeyText());
          c.else_();
          c.localGet(KS);
          c.call(this.key());
          c.end();
        } else {
          c.call(this.key());
        }
        c.localSet(KS);
        dyn.arrOwn(c, (x) => x.localGet(P), (x) => x.i32Const(1), "pair");
        deeper();
        c.localGet(DEPTH);
        c.call(idx);
        c.localSet(VS);
        bailIfPending();
        c.globalGet(this.len());
        c.localSet(MARK);
        c.localGet(KS);
        c.call(this.ibPuts());
        this.deps.lit(c, ": ");
        c.call(this.ibPuts());
        c.localGet(VS);
        c.call(this.ibPuts());
        c.localGet(MARK);
        c.call(this.ibTakeV());
        c.i32Const(0); // a property entry is never the grid's number case
        c.call(this.entry());
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        // The class text is part of the opening brace, as Node builds it
        // (braces[0] = "Map(0) {" or "[Object: null prototype] {", base
        // ''), which is what its line-width test counts.
        this.deps.lit(c, "");
        if (builtins && dyn.builtinTablesLive) {
          // GH #183/#185: the Map's own size in its brace.
          c.localGet(NP);
          c.i32Const(OBJ_PROTO_MAP);
          c.i32Eq();
          c.ifResult(strRef);
          c.globalGet(this.len());
          c.localSet(MK2);
          this.deps.lit(c, "Map(");
          c.call(this.ibPuts());
          c.localGet(D);
          c.call(dyn.builtinMapSize());
          c.call(this.deps.f64ToStr());
          c.call(this.ibPuts());
          this.deps.lit(c, ") {");
          c.call(this.ibPuts());
          c.localGet(MK2);
          c.call(this.ibTake());
          c.else_();
          byProto((name) => `${name} {`, npOr(`${NULL_PROTO} {`, "{"));
          c.end();
        } else {
          byProto((name) => (name === "Map" ? "Map(0) {" : `${name} {`), npOr(`${NULL_PROTO} {`, "{"));
        }
        this.deps.lit(c, "}");
        deeper();
        c.i32Const(0); // no array extras: properties never grid-group
        c.i32Const(0);
        c.call(this.endV());
        c.localSet(R);
        c.localGet(OID);
        c.localGet(R);
        c.call(this.refWrapV());
        c.return_();
      });

      // BYTES has a real arm (increment 18 stage C: dyn↔bytes crossing made
      // one constructible) — the isBuffer flag decides between TWO
      // genuinely different renderings, not a shared shape with a tweak:
      //  - Buffer: `bufferForm`'s own hex form, self-contained, no
      //    recursion/depth/circular concerns (see that function's header).
      //  - plain Uint8Array: array-shaped (grid grouping, the depth
      //    cutoff, the S029 interrupted marker) — the SAME begin/entry/end
      //    pipeline the ARR arm above uses, just sourcing elements from
      //    bytes instead of a dyn vector, and skipping circCheck/seenPush/
      //    refWrap because a `$bytes` payload holds only raw bytes and can
      //    never itself be part of a cycle (S014's bytes amendment argues
      //    the same acyclic-by-construction point).
      this.kindArm(c, K, [DK.BYTES], () => {
        if (this.deps.showHidden === true) {
          // %o of a Uint8Array lists BYTES_PER_ELEMENT, length,
          // byteLength, byteOffset and buffer; a Buffer keeps its
          // <Buffer ..> form.
          dyn.bytesPayload(c, (x) => x.localGet(D));
          c.structGet(dyn.bytesPayloadT(), BYTES_PAYLOAD_IS_BUFFER);
          c.i32Eqz();
          c.ifVoid();
          this.hiddenFence(c, "a Uint8Array value");
          c.end();
        }
        dyn.bytesPayload(c, (x) => x.localGet(D));
        c.structGet(dyn.bytesPayloadT(), BYTES_PAYLOAD_IS_BUFFER);
        c.ifResult(strRef);
        dyn.bytesPayloadBytes(c, (x) => x.localGet(D));
        c.call(this.bufferForm());
        c.else_();
        dyn.bytesPayloadBytes(c, (x) => x.localGet(D));
        c.localSet(AB);
        dyn.bytesLenI32(c, (x) => x.localGet(AB));
        c.localSet(N);
        // An EMPTY typed array bypasses the depth cutoff entirely — same
        // as a plain empty array (measured: `{a:{b:{c:[]}}}` at default
        // depth still prints `[]`, not `[Array]`; `{a:{b:{c:new
        // Uint8Array(0)}}}` still prints `Uint8Array(0) []`) — so this
        // check, like the ARR arm's own N===0 shortcut above, comes
        // BEFORE the depth check, not after.
        c.localGet(N);
        c.i32Eqz();
        c.ifResult(strRef);
        this.deps.lit(c, "Uint8Array(0) []");
        c.else_();
        c.localGet(RECURSE);
        c.localGet(DEPTH);
        c.f64Gt();
        c.ifResult(strRef);
        this.deps.lit(c, "[Uint8Array]");
        c.else_();
        c.localGet(RECURSE);
        c.f64Const(MAX_DYN_DEPTH);
        c.f64Gt();
        c.ifResult(strRef);
        this.deps.lit(c, `[Uint8Array${INTERRUPTED}`);
        c.else_();
        // The "Uint8Array(N)" prefix, built through the append buffer
        // directly (there is no static literal for a runtime count). NO
        // trailing space here — `end()`'s `emitBasePrefix` adds its own
        // (`base ? \`${base} \` : ''`), so one baked in here would double
        // it (measured against Node the hard way — the first build of
        // this arm printed "Uint8Array(3)  [" and this comment is why).
        c.globalGet(this.len());
        c.localSet(MARK);
        this.deps.lit(c, "Uint8Array(");
        c.call(this.ibPuts());
        c.localGet(N);
        c.f64ConvertI32U();
        c.call(this.deps.f64ToStr());
        c.call(this.ibPuts());
        c.i32Const(0x29); // ')'
        c.call(this.ibPutc());
        c.localGet(MARK);
        c.call(this.ibTake());
        c.localSet(BASE);
        deeper();
        c.call(this.begin());
        c.localGet(N);
        c.i32Const(MAX_ARRAY_LENGTH);
        c.i32LtS();
        c.ifResult(I32);
        c.localGet(N);
        c.else_();
        c.i32Const(MAX_ARRAY_LENGTH);
        c.end();
        c.localSet(SHOWN);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(SHOWN);
        c.i32GeS();
        c.brIf(1);
        c.localGet(AB);
        c.localGet(I);
        c.f64ConvertI32U();
        c.call(this.deps.bytesGet());
        c.call(this.deps.f64ToStr());
        c.i32Const(1); // isNum: every byte element is a number
        c.call(this.entry());
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.localGet(N);
        c.i32Const(MAX_ARRAY_LENGTH);
        c.i32GtS();
        c.localSet(MORE);
        c.localGet(MORE);
        c.ifVoid();
        c.localGet(N);
        c.i32Const(MAX_ARRAY_LENGTH);
        c.i32Sub();
        c.f64ConvertI32S();
        c.call(this.moreItems());
        c.i32Const(1); // the first-dropped element is numeric too
        c.call(this.entry());
        c.end();
        c.localGet(BASE);
        this.deps.lit(c, "[");
        this.deps.lit(c, "]");
        deeper();
        c.i32Const(1); // arrayExtras: grid grouping applies
        c.localGet(MORE);
        c.call(this.end());
        c.end(); // interrupted-check ifResult
        c.end(); // depth-cutoff ifResult
        c.end(); // N===0 ifResult
        c.end(); // isBuffer ifResult
        c.return_();
      });

      // HANDLE and JSVAL: see the header — no producer on this tier can
      // build one, so arriving here means a kind grew without an arm.
      // INC-29 U1: a node:net handle's rendering is not built — loud.
      if (this.deps.dyn().handleLive()) {
        c.localGet(D);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.HANDLE);
        c.i32Eq();
        c.ifVoid();
        this.deps.fence(c, (x) => this.deps.lit(x, `inspecting a ${this.deps.dyn().handleNoun()} is not supported yet`));
        c.refNull(this.deps.strType());
        c.return_();
        c.end();
      }
      c.unreachable();
      this.mb.setBody(
        idx,
        [
          I32, I32, dyn.arrRef(), dyn.objRef(), I32, I32, I32, I32, I32, F64,
          dyn.dynRef(), dyn.arrRef(), strRef, EQ_REF, EQ_REF, dyn.dynRef(), strRef,
          this.deps.bytesRefU8(), strRef, EQ_REF, strRef, strRef, I32, EQ_REF, I32, I32, EQ_REF,
        ],
        c.bytes(),
      );
    });
  },
} satisfies ThisType<InspectBuilder> & PartMethods;

declare module "../inspect.js" {
  interface InspectBuilder {
    dynV: (typeof inspDynWalkPart)["dynV"];
  }
}
