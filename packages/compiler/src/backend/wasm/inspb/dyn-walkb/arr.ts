/* dynV's ARR arm (inspb/dyn-walk.ts runs it after promise.ts). */
import { emitArrItems, emitNumAt } from "../../inspect-arr-items.js";
import { andNoExtras, emitExtrasEntries } from "../extras-entries.js";
import { DK } from "../../dynb/layout.js";
import { MAX_ARRAY_LENGTH, MAX_DYN_DEPTH, INTERRUPTED } from "../consts.js";
import type { InspectBuilder } from "../../inspect.js";
import type { DynWalkFrame } from "./frame.js";

/** ARR: the empty, circular and depth forms, then the items. */
export function emitArrArm(this: InspectBuilder, f: DynWalkFrame): void {
  const {
    c, dyn, idx, D, RECURSE, DEPTH, K, MARK, V, N, I, SHOWN, MORE, ID, E, P, KS, VS, R, ENTS, OID, OC, J, identity,
    deeper, bailIfPending, circularAnswer,
  } = f;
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
}
