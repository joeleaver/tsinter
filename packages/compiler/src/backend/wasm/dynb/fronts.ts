/* DynBuilder part: the view-aware fronts of keyGet, keySet, strictEq,
 * assign and defineProps, and invoke, the receiver-kind dispatch of a
 * method call.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { assignFrame, emitAssignByKeySet } from "../dyn-arr-assign.js";
import { F64, I32, type ValType } from "../module.js";
import {
  DK,
  DYN_KIND,
  DYN_REF,
  VIEW_TOKEN,
  VIEW_LABEL,
  VIEW_SIG,
  OBJ_PROTO_MAP,
  OBJ_PROTO_WEAKMAP,
  OBJ_PROTO_WEAKSET,
  EQ_HEAP,
} from "./layout.js";
import { bytesKeyGet, bytesProtoLive } from "./bytes-proto.js";
import { isIndexName, VIEW_MUTATORS, VIEW_WALKERS, VIEW_LIVE_WALKERS, BUILTIN_METHODS } from "./names.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynFrontsPart = {
  /* ── the view-aware fronts (unit H) — only where views are live ───── */

  keyGet(): number {
    const plain = this.keyGetUnreplaced();
    return bytesProtoLive(this) ? bytesKeyGet(this, plain) : plain;
  },

  /** keyGet, but a byte array answers as with the prototype it was made
   * with, whatever Object.setPrototypeOf gave it (bytes-proto.ts). */
  keyGetUnreplaced(): number {
    if (!this.viewsLive) return this.keyGetRaw();
    return this.viewFront("keyGetV", [this.dynRef(), this.deps.strRef(), I32], [this.dynRef()], [], () => this.keyGetRaw(), (c) => {
      c.localGet(0);
      c.localGet(1);
      c.call(this.viewKeyGet());
    });
  },

  keySet(): number {
    if (!this.viewsLive) return this.keySetRaw();
    return this.viewFront("keySetV", [this.dynRef(), this.deps.strRef(), this.dynRef()], [], [], () => this.keySetRaw(), (c) => {
      c.localGet(0);
      c.localGet(1);
      c.localGet(2);
      c.call(this.viewKeySet());
    });
  },

  /** Strict equality where views are live: two views are one JS value
   * exactly when they show one static value (the TOKEN); a view never
   * equals anything else. */
  strictEq(): number {
    if (!this.viewsLive) return this.strictEqRaw();
    return this.cached("strictEqV", [this.dynRef(), this.dynRef()], [I32], (idx) => {
      const c = new Code();
      const token = (i: number): void => {
        c.localGet(i);
        c.structGet(this.dynT(), DYN_REF);
        c.refCast(this.viewT());
        c.structGet(this.viewT(), VIEW_TOKEN);
      };
      this.isView(c, (x) => x.localGet(0));
      this.isView(c, (x) => x.localGet(1));
      c.i32Or();
      c.ifVoid();
      this.isView(c, (x) => x.localGet(0));
      this.isView(c, (x) => x.localGet(1));
      c.i32And();
      c.ifResult(I32);
      token(0);
      token(1);
      c.refEq();
      c.else_();
      c.i32Const(0);
      c.end();
      if (this.deps.unknownViews !== undefined) this.unknownIdentity(c);
      c.return_();
      c.end();
      c.localGet(0);
      c.localGet(1);
      c.call(this.strictEqRaw());
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** Params 0 and 1, one of them a view, with whether they show one value on
   * the stack: where they do not, and one is a view that may show a copy
   * (jsView `identity`), whether the other is its object is not known, and
   * the program stops by name. A value that is no object, or a function,
   * which no such view shows, is another one for certain. */
  unknownIdentity(c: Code): void {
    const unknown = (i: number): void => {
      this.isView(c, (x) => x.localGet(i));
      c.ifResult(I32);
      c.i32Const(0);
      for (const sig of this.deps.unknownViews!()) {
        this.viewField(c, (x) => x.localGet(i), VIEW_SIG);
        c.i32Const(sig);
        c.i32Eq();
        c.i32Or();
      }
      c.else_();
      c.i32Const(0);
      c.end();
    };
    const object = (i: number): void => {
      c.i32Const(1);
      for (const kind of [DK.NULL, DK.UNDEF, DK.BOOL, DK.NUM, DK.STR, DK.BIGINT, DK.SYMBOL, DK.FUNC]) {
        c.localGet(i);
        c.structGet(this.dynT(), DYN_KIND);
        c.i32Const(kind);
        c.i32Ne();
        c.i32And();
      }
    };
    c.ifResult(I32);
    c.i32Const(1);
    c.else_();
    unknown(0);
    object(1);
    c.i32And();
    unknown(1);
    object(0);
    c.i32And();
    c.i32Or();
    c.ifVoid();
    this.deps.fence(c, (x) => this.deps.lit(x, "comparing an object a '() => void' function returned with another object, where it may be a copy of that object, is not supported yet (SEMANTICS.md S083)"));
    c.unreachable();
    c.end();
    c.i32Const(0);
    c.end();
  },

  /** Object.assign onto a view: member by member through keySet (the
   * accessors' checks), the source's own enumerable entries in order. */
  assign(): number {
    if (!this.viewsLive) return this.assignRaw();
    const { types, L } = assignFrame(this);
    return this.viewFront("assignV", [this.dynRef(), this.dynRef()], [this.dynRef()], types, () => this.assignRaw(), (c) => emitAssignByKeySet(this, c, L));
  },

  defineProps(): number {
    if (!this.viewsLive) return this.definePropsRaw();
    return this.viewFront("definePropsV", [this.dynRef(), this.dynRef()], [this.dynRef()], [], () => this.definePropsRaw(), (c) => {
      this.deps.fence(c, (x) => {
        this.deps.lit(x, "Cannot define properties on ");
        this.viewField(x, (y) => y.localGet(0), VIEW_LABEL);
        x.call(this.deps.concat());
        this.deps.lit(x, " shared from typed code: only plain member writes reach typed storage (SEMANTICS.md S115)");
        x.call(this.deps.concat());
      });
      c.refNull(this.dynT());
    });
  },

  /** A method call on a view: over a SNAPSHOT, the receiver's own result
   * answered as the view. A mutating Array method writes the snapshot
   * back through the accessors; a callback-walking one checks the view
   * still holds the snapshot afterwards (a callback that wrote the array
   * while the method walked it refuses by name — the walk saw the
   * snapshot, Node's sees each write). */

  /** %w.dyn.invoke:<method>(recv, args, calleeName): the receiver-kind
   * dispatch. An untyped Map / WeakMap / WeakSet answers its own methods
   * from its table first (GH #183/#185); everything else is invokeInner's. */
  invoke(method: string): number {
    const classes = BUILTIN_METHODS.get(method);
    if (!this.builtinTablesLive || classes === undefined) return this.invokeInner(method);
    return this.cached(`invokeB:${method}`, [this.dynRef(), this.arrRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const t = this.deps.builtinTables!;
      const mapRef: ValType = { kind: "ref", nullable: true, typeIndex: t.mapT() };
      const setRef: ValType = { kind: "ref", nullable: true, typeIndex: t.setT() };
      const c = new Code();
      const P = 3; // proto code
      const M = 4;
      const S = 5;
      const ARGC = 6;
      const I = 7;
      const N = 8;
      const CB = 9;
      const ARGS = 10;
      const R = 11;
      const MSG = 12;
      const argAt = (i: number): void => {
        c.i32Const(i);
        c.localGet(ARGC);
        c.i32LtU();
        c.ifResult(this.dynRef());
        this.arrOwn(c, (x) => x.localGet(1), (x) => x.i32Const(i), "arg");
        c.else_();
        c.globalGet(this.undefinedGlobal());
        c.end();
      };
      /** Pushes i32: is argument 0 a primitive (no valid weak key)? */
      const arg0Primitive = (): void => {
        argAt(0);
        c.structGet(this.dynT(), DYN_KIND);
        c.localTee(I);
        c.i32Const(DK.NULL);
        c.i32Eq();
        for (const k of [DK.BOOL, DK.NUM, DK.STR, DK.UNDEF, DK.BIGINT]) {
          c.localGet(I);
          c.i32Const(k);
          c.i32Eq();
          c.i32Or();
        }
      };
      this.builtinProtoOf(c, 0);
      c.localSet(P);
      // Which classes answer this method.
      c.i32Const(0);
      for (const k of classes) {
        c.localGet(P);
        c.i32Const(k);
        c.i32Eq();
        c.i32Or();
      }
      c.ifVoid();
      // ...and only a container that carries its table (every one this
      // module builds does).
      c.localGet(0);
      c.call(this.builtinTableFn());
      c.refIsNull();
      c.i32Eqz();
      // An own property of the method's name shadows the prototype's (the
      // own-member call below answers it).
      if (!method.startsWith("%")) {
        this.objPayload(c, (x) => x.localGet(0));
        this.deps.lit(c, method);
        c.call(this.objGet());
        c.refIsNull();
        c.i32And();
      }
      c.ifVoid();
      this.arrLen(c, (x) => x.localGet(1));
      c.localSet(ARGC);
      // The table, cast by the class (a WeakSet holds a set<dyn>, the
      // others a map<dyn, dyn>).
      c.localGet(P);
      c.i32Const(OBJ_PROTO_WEAKSET);
      c.i32Eq();
      c.ifVoid();
      if (classes.includes(OBJ_PROTO_WEAKSET)) {
        this.builtinSetOf(c, 0);
        c.localSet(S);
      }
      c.else_();
      if (classes.includes(OBJ_PROTO_MAP) || classes.includes(OBJ_PROTO_WEAKMAP)) {
        this.builtinMapOf(c, 0);
        c.localSet(M);
      }
      c.end();
      const isWeakSet = (): void => {
        c.localGet(P);
        c.i32Const(OBJ_PROTO_WEAKSET);
        c.i32Eq();
      };
      const weakKeyGate = (text: string, ans: "undefined" | "false" | "throw"): void => {
        // A WeakMap/WeakSet key must be an object: set/add throw Node's
        // TypeError, get/has/delete answer undefined/false.
        c.localGet(P);
        c.i32Const(OBJ_PROTO_MAP);
        c.i32Ne();
        arg0Primitive();
        c.i32And();
        c.ifVoid();
        if (ans === "throw") {
          this.deps.lit(c, text);
          c.localSet(MSG);
          this.deps.throwTypeError(c, (x) => x.localGet(MSG));
          c.refNull(this.dynT());
        } else if (ans === "false") {
          this.boxBool(c, (x) => x.i32Const(0));
        } else {
          c.globalGet(this.undefinedGlobal());
        }
        c.return_();
        c.end();
      };
      switch (method) {
        case "get":
          weakKeyGate("", "undefined");
          c.localGet(M);
          argAt(0);
          c.call(t.mapFn("get"));
          c.localSet(R);
          c.ifResult(this.dynRef());
          c.localGet(R);
          c.else_();
          c.globalGet(this.undefinedGlobal());
          c.end();
          c.return_();
          break;
        case "set":
          weakKeyGate("Invalid value used as weak map key", "throw");
          c.localGet(M);
          argAt(0);
          argAt(1);
          c.call(t.mapFn("set"));
          c.localGet(0);
          c.return_();
          break;
        case "add":
          weakKeyGate("Invalid value used in weak set", "throw");
          c.localGet(S);
          argAt(0);
          c.f64Const(0);
          c.call(t.setFn("set"));
          c.localGet(0);
          c.return_();
          break;
        case "has":
        case "delete": {
          weakKeyGate("", "false");
          isWeakSet();
          c.ifResult(I32);
          c.localGet(S);
          argAt(0);
          c.call(t.setFn(method === "has" ? "has" : "delete"));
          c.else_();
          c.localGet(M);
          argAt(0);
          c.call(t.mapFn(method === "has" ? "has" : "delete"));
          c.end();
          c.localSet(I);
          this.boxBool(c, (x) => x.localGet(I));
          c.return_();
          break;
        }
        case "clear":
          c.localGet(M);
          c.call(t.mapFn("clear"));
          c.globalGet(this.undefinedGlobal());
          c.return_();
          break;
        case "forEach": {
          // forEach(cb): cb(value, key, map) for each live entry, in
          // insertion order, entries the callback adds visited too (the
          // count is re-read each step, as Node's iteration does).
          c.localGet(1);
          c.call(this.cbGate());
          c.i32Eqz();
          c.ifVoid();
          c.refNull(this.dynT());
          c.return_();
          c.end();
          this.arrOwn(c, (x) => x.localGet(1), (x) => x.i32Const(0), "arg");
          c.localSet(CB);
          // The walk holds the table still (no compaction while it runs,
          // Node's ordered list with tombstones: entries a callback adds,
          // after a clear() too, are visited; a key deleted and re-added
          // is visited again).
          c.localGet(M);
          c.call(t.mapFn("iterEnter"));
          c.f64Const(0);
          c.localSet(N);
          c.block();
          c.loop();
          c.localGet(N);
          c.localGet(M);
          c.call(t.mapFn("iterCount"));
          c.f64Ge();
          c.brIf(1);
          c.localGet(M);
          c.localGet(N);
          c.call(t.mapFn("iterLive"));
          c.ifVoid();
          this.pushNewArr(c);
          c.localSet(ARGS);
          c.localGet(ARGS);
          c.localGet(M);
          c.localGet(N);
          c.call(t.mapFn("iterValue"));
          c.call(this.arrPush());
          c.localGet(ARGS);
          c.localGet(M);
          c.localGet(N);
          c.call(t.mapFn("iterKey"));
          c.call(this.arrPush());
          c.localGet(ARGS);
          c.localGet(0);
          c.call(this.arrPush());
          // `this` is forEach's thisArg (undefined when absent).
          argAt(1);
          c.call(this.thisPush());
          c.localGet(CB);
          c.localGet(ARGS);
          this.deps.lit(c, "callback");
          c.call(this.callFn());
          c.localSet(R);
          c.call(this.thisPop());
          c.localGet(R);
          c.refIsNull();
          c.ifVoid();
          c.localGet(M);
          c.call(t.mapFn("iterExit"));
          c.refNull(this.dynT());
          c.return_();
          c.end();
          c.end();
          c.localGet(N);
          c.f64Const(1);
          c.f64Add();
          c.localSet(N);
          c.br(0);
          c.end();
          c.end();
          c.localGet(M);
          c.call(t.mapFn("iterExit"));
          c.globalGet(this.undefinedGlobal());
          c.return_();
          break;
        }
        case "%keys":
        case "%values":
        case "%entries":
          c.localGet(0);
          c.call(method === "%entries" ? this.builtinMapEntries() : this.builtinMapWalk(`builtinMap${method.slice(1)}`, method === "%keys" ? "keys" : "values"));
          c.return_();
          break;
        default:
          // keys / values / entries answer Map iterators, which a dynamic
          // value cannot carry yet: a named fence, never an array that
          // would print and step differently.
          this.deps.fence(c, (x) => this.deps.lit(x, `Map.prototype.${method}() on an untyped Map (an iterator through a dynamic value)`));
          c.refNull(this.dynT());
          c.return_();
      }
      c.end();
      c.end();
      c.localGet(0);
      c.localGet(1);
      c.localGet(2);
      c.call(this.invokeInner(method.replace(/^%/, "")));
      this.mb.setBody(idx, [I32, mapRef, setRef, I32, I32, F64, this.dynRef(), this.arrRef(), this.dynRef(), this.deps.strRef()], c.bytes());
    });
  },

  invokeInner(method: string): number {
    // An index name reads through the view-aware keyed read (GH #133).
    if (!this.viewsLive || isIndexName(method)) return this.invokeRaw(method);
    const S = 3;
    const R = 4;
    const V = 5;
    const OT = 6;
    const OV = 7;
    const walker = VIEW_WALKERS.has(method);
    const ownTest = this.viewOwnTestMethod(method);
    return this.viewFront(
      `invokeV:${method}`,
      [this.dynRef(), this.arrRef(), this.deps.strRef()],
      [this.dynRef()],
      [
        this.dynRef(), this.dynRef(), this.arrRef(),
        ...(walker ? [{ kind: "ref", nullable: true, typeIndex: EQ_HEAP } as ValType, this.arrRef()] : []),
        // the key of an own-key test answered by the view (view-extras.ts)
        ...(ownTest ? [this.deps.strRef()] : []),
      ],
      () => this.invokeRaw(method),
      (c) => {
        const dynT = this.dynT();
        const finish = (): void => {
          c.localGet(R);
          c.localGet(S);
          c.refEq();
          c.ifResult(this.dynRef());
          c.localGet(0);
          c.else_();
          c.localGet(R);
          c.end();
        };
        c.localGet(0);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.OBJ);
        c.i32Eq();
        c.ifVoid();
        // A member the view answers as a function (a class view's method,
        // a function-typed field) is called as itself, as Node calls the
        // member it finds; anything else runs on the snapshot.
        c.localGet(0);
        this.deps.lit(c, method);
        c.call(this.viewGetK());
        c.localTee(R);
        c.refIsNull();
        c.ifVoid();
        c.refNull(dynT);
        c.return_();
        c.end();
        c.localGet(R);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.FUNC);
        c.i32Eq();
        c.ifVoid();
        c.localGet(0);
        c.call(this.thisPush());
        c.localGet(R);
        c.localGet(1);
        c.localGet(2);
        c.call(this.callFn());
        c.localSet(R);
        c.call(this.thisPop());
        c.localGet(R);
        c.return_();
        c.end();
        this.boxObj(c, (x) => {
          x.localGet(0);
          x.call(this.viewObjSnap());
        });
        c.localSet(S);
        c.localGet(S);
        c.localGet(1);
        c.localGet(2);
        c.call(this.invokeRaw(method));
        c.localSet(R);
        finish();
        c.return_();
        c.end();
        // In place on the typed storage: push/pop append and remove through
        // the accessors (linear), the callback walkers walk live.
        if (VIEW_LIVE_WALKERS.has(method)) {
          c.localGet(0);
          c.localGet(1);
          c.localGet(2);
          c.call(this.viewWalk(method));
          c.return_();
        }
        if (method === "push") {
          c.localGet(0);
          c.localGet(1);
          c.call(this.viewPush());
          c.return_();
        }
        if (method === "pop") {
          c.localGet(0);
          c.call(this.viewPop());
          c.return_();
        }
        if (ownTest) this.viewOwnTest(c, method, walker ? 8 : 6);
        c.localGet(0);
        c.call(this.viewArrSnap());
        c.localSet(V);
        this.boxArr(c, (x) => x.localGet(V));
        c.localSet(S);
        if (walker) {
          c.globalGet(this.walkTok());
          c.localSet(OT);
          c.globalGet(this.walkVec());
          c.localSet(OV);
          this.viewField(c, (x) => x.localGet(0), VIEW_TOKEN);
          c.globalSet(this.walkTok());
          c.localGet(V);
          c.globalSet(this.walkVec());
        }
        c.localGet(S);
        c.localGet(1);
        c.localGet(2);
        c.call(this.invokeRaw(method));
        c.localSet(R);
        if (walker) {
          c.localGet(OT);
          c.globalSet(this.walkTok());
          c.localGet(OV);
          c.globalSet(this.walkVec());
        }
        c.localGet(R);
        c.refIsNull();
        c.ifVoid();
        c.refNull(dynT);
        c.return_();
        c.end();
        if (VIEW_MUTATORS.has(method)) {
          c.localGet(0);
          c.localGet(V);
          c.call(this.viewWriteBack());
          c.globalGet(this.deps.excKind());
          c.ifVoid();
          c.refNull(dynT);
          c.return_();
          c.end();
        } else if (VIEW_WALKERS.has(method)) {
          c.localGet(0);
          c.localGet(V);
          c.call(this.viewSame());
          c.i32Eqz();
          c.ifVoid();
          this.deps.fence(c, (x) => {
            this.deps.lit(x, `a '${method}' callback changed `);
            this.viewField(x, (y) => y.localGet(0), VIEW_LABEL);
            x.call(this.deps.concat());
            this.deps.lit(x, " shared from typed code while the method walked it, which the wasm lane does not support yet (SEMANTICS.md S115)");
            x.call(this.deps.concat());
          });
          c.refNull(dynT);
          c.return_();
          c.end();
        }
        finish();
      },
    );
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    keyGet: (typeof dynFrontsPart)["keyGet"];
    keyGetUnreplaced: (typeof dynFrontsPart)["keyGetUnreplaced"];
    keySet: (typeof dynFrontsPart)["keySet"];
    strictEq: (typeof dynFrontsPart)["strictEq"];
    unknownIdentity: (typeof dynFrontsPart)["unknownIdentity"];
    assign: (typeof dynFrontsPart)["assign"];
    defineProps: (typeof dynFrontsPart)["defineProps"];
    invoke: (typeof dynFrontsPart)["invoke"];
    invokeInner: (typeof dynFrontsPart)["invokeInner"];
  }
}
