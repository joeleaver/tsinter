/* The OBJ arm's second step (obj.ts runs it after objForms). */
import { OBJ_LEN, OBJ_PROTO, OBJ_PROTO_NULL, OBJ_PROTO_WEAKMAP } from "../../dynb/layout.js";
import { MAX_DYN_DEPTH, INTERRUPTED, NULL_PROTO } from "../consts.js";
import type { InspectBuilder } from "../../inspect.js";
import { emitBytesProtoName } from "./bytes-proto.js";
import type { ObjFrame } from "./frame.js";

/** The OBJ arm's constructor name and NP, then the empty, circular, depth and
 * interrupted forms. */
export function emitObjShortcuts(this: InspectBuilder, o: ObjFrame): void {
  const { c, dyn, objT, D, RECURSE, DEPTH, O, N, NP, ID, CN, MK2, OID, circularAnswer, builtins, byProto, npOr } = o;
  if (dyn.objModelLive) {
    c.localGet(D);
    c.call(dyn.om.ctorName());
    c.localSet(CN);
    emitBytesProtoName.call(this, o); // GH #914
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
}
