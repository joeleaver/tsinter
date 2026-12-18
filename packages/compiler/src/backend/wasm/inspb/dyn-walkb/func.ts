/* dynV's FUNC arm (inspb/dyn-walk.ts runs it after scalars.ts). */
import { emitFlatCast } from "../../stringsb/flat.js";
import { DK, DYN_REF, FN_CLOS, FN_SIG } from "../../dynb/layout.js";
import { MAX_DYN_DEPTH, INTERRUPTED } from "../consts.js";
import type { InspectBuilder } from "../../inspect.js";
import type { DynWalkFrame } from "./frame.js";

/** FUNC: the `[Function: name]` head, then its own enumerable properties. */
export function emitFuncArm(this: InspectBuilder, f: DynWalkFrame): void {
  const {
    c, dyn, dynT, strT, idx, D, RECURSE, DEPTH, K, MARK, V, N, I, ID, E, P, KS, VS, R, ENTS, NAME, CLOS, PREFIX,
    deeper, bailIfPending, circularAnswer,
  } = f;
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
    // measured for plain objects; CF's own arm, cf-valueb/obj.ts, sorts).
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
    dyn.pushFnIdent(c);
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
}
