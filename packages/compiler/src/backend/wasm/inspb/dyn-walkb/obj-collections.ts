/* The OBJ arm's third step (obj.ts runs it after obj-shortcuts.ts). */
import { OBJ_PROTO_MAP, OBJ_PROTO_WEAKMAP } from "../../dynb/layout.js";
import { MAX_ARRAY_LENGTH } from "../consts.js";
import type { InspectBuilder } from "../../inspect.js";
import type { ObjFrame } from "./frame.js";

/** The OBJ arm's frame opens; then a weak collection's marker and a Map's entries. */
export function emitObjCollections(this: InspectBuilder, o: ObjFrame): void {
  const { c, dyn, idx, D, DEPTH, MARK, V, N, I, NP, E, P, VS, ENTS, OID, KV, deeper, bailIfPending, builtins } = o;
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
}
