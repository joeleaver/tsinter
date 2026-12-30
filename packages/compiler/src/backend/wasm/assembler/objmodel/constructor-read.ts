/* Assembler part: `x.constructor` read off a dynamic value (GH #135):
 * the per-site helper, the interned constructor values it answers,
 * and their `length`.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { CONV_FNS } from "../../dynb/conv-fn-members.js";
import { type IrClassDef, type SrcLoc, RUNTIME_ERROR_CLASSES, typeKey } from "../../../../ir/nodes.js";
import { CI_PRE } from "../../classes.js";
import type { ClassMeta } from "../../../shared/class-graph.js";
import { bytesProtoLive, pushHasBytesLink } from "../../dynb/bytes-proto.js";
import { DK, DYN_KIND, VIEW_F3, VIEW_SIG } from "../../dynb/layout.js";
import { I32, type ValType } from "../../module.js";
import { isJsSourceLoc } from "../ir-facts.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

/** The key prefix of a primitive's (or an array's) constructor value. */
const PRIMITIVE_CTOR = "%primitive:";

/** The one JavaScript class an IR class stands for, as a constructor's key:
 * every instantiation of a generic class is that class. */
const declaredClass = (def: IrClassDef): string => def.genericOf ?? def.name;

/** Without the generic families, which no instance is made of and which
 * have no constructor of their own: their instantiations stand for them. */
function constructedClasses(metas: Iterable<ClassMeta>): ClassMeta[] {
  const all = [...metas];
  const families = new Set(all.map((m) => m.def.genericOf));
  return all.filter((m) => !families.has(m.def.name));
}

export const objmodelConstructorReadPart = {
  /** Whether a `constructor` read at `loc` keeps S015's own-members
   * `undefined` on a miss (a JavaScript source, or a program that kept the
   * checked-dynamic world) rather than U1a's fence (a TypeScript source in
   * the one dynamic world). */
  ctorKeepsUndefined(loc: SrcLoc | undefined): boolean {
    return this.mod.sharedDynamic !== true || isJsSourceLoc(loc);
  },

  /** GH #135: `x.constructor` read off a dynamic value, `(d) -> dyn`. The
   * keyed read comes first (an own or chain member, a typed array's
   * constructor, a nullish receiver's TypeError — or, `optional`, its
   * undefined); when it answers `undefined`:
   * - an ERROR (the %error encoding, S021) answers its CLASS, read off the
   *   error's own vt interval — the builtin (`TypeError`) or the user
   *   class (`class Deep extends AppError`, NamedEvaluation's name), never
   *   its `name` member (an assigned `e.name` does not rename the class);
   * - a number, string, boolean or array answers Number, String, Boolean
   *   or Array (those kinds have no other prototype on this tier).
   * Each answer is ONE interned function value per class, so two errors
   * of one class read `===` constructors; it carries the class's `name`
   * and `length`, and calling it is a named fence (callFn's SIG -2). The
   * builtin itself is not a value here (`e.constructor === TypeError`
   * meets that named fence). Anything else keeps the read's `undefined`
   * (`keepUndefined`: SEMANTICS.md S015's body, a JavaScript source by its
   * U1b amendment) or ends at a named fence (a TypeScript source in the
   * one dynamic world, U1a's amendment), where Node answers the inherited
   * constructor. */
  ctorGetHelper(keepUndefined: boolean, optional: boolean, loc: SrcLoc | undefined, callee = false): number {
    // A fence names its site, so a helper is per site.
    const at = this.fenceSiteTag(loc);
    const key = `${callee ? "call" : keepUndefined ? "undef" : "fence"}:${optional ? 1 : 0}${at}`;
    const hit = this.ctorGetFns.get(key);
    if (hit !== undefined) return hit;
    const dynRef = this.dyn.dynRef();
    const dynT = this.dyn.dynT();
    const idx = this.mb.declareFunc(this.mb.funcType([dynRef], [dynRef]), `%w.dyn.getConstructor:${this.ctorGetFns.size}`);
    this.ctorGetFns.set(key, idx);
    const w = this.newWalker(1);
    const c = w.c;
    const r = this.wlocal(w, dynRef);
    const k = this.wlocal(w, I32);
    const exc = this.exc();
    const errRef: ValType = { kind: "ref", nullable: true, typeIndex: exc.errT };
    const er = this.wlocal(w, errRef);
    const pre = this.wlocal(w, I32);
    const fence = (text: string): void => {
      this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, text), `SC1090${at}`);
      c.refNull(dynT);
      c.return_();
    };
    if (this.dyn.errProtoLive) {
      // GH #647: String.prototype.constructor and its two siblings.
      CONV_FNS.forEach((name, i) => {
        c.localGet(0);
        c.refIsNull();
        c.ifResult(I32);
        c.i32Const(0);
        c.else_();
        c.localGet(0);
        c.call(this.dyn.isErrProto());
        c.i32Const(2 + i);
        c.i32Eq();
        c.end();
        c.ifVoid();
        c.call(this.primitiveCtorHelper(name));
        c.return_();
        c.end();
      });
    }
    c.localGet(0);
    this.pushStrLitInto(c, "constructor");
    c.i32Const(optional ? 1 : 0);
    c.call(this.dyn.keyGet());
    c.localTee(r);
    // A null answer is a pending exception (the nullish receiver's
    // TypeError, a throwing getter): the caller's pending check owns it.
    c.refIsNull();
    c.ifVoid();
    c.localGet(r);
    c.return_();
    c.end();
    c.localGet(r);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.UNDEF);
    c.i32Ne();
    c.ifVoid();
    c.localGet(r);
    c.return_();
    c.end();
    if (bytesProtoLive(this.dyn)) {
      // GH #914: a replaced prototype's chain has answered.
      pushHasBytesLink(this.dyn, c, 0);
      c.ifVoid();
      c.localGet(r);
      c.return_();
      c.end();
    }
    c.localGet(0);
    c.structGet(dynT, DYN_KIND);
    c.localTee(k);
    // An object that HAS a `constructor` member holding undefined (own or
    // on its chain — `e.constructor = undefined`) answers it.
    c.i32Const(DK.OBJ);
    c.i32Eq();
    c.ifVoid();
    this.dyn.objPayload(c, (x) => x.localGet(0));
    this.pushStrLitInto(c, "constructor");
    c.call(this.accessorsLive || this.objCreateLive ? this.dyn.memberLookup() : this.dyn.objGet());
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(r);
    c.return_();
    c.end();
    c.end();
    const answer = (kind: number, name: "Number" | "String" | "Boolean" | "Array"): void => {
      c.localGet(k);
      c.i32Const(kind);
      c.i32Eq();
      c.ifVoid();
      c.call(this.primitiveCtorHelper(name));
      c.return_();
      c.end();
    };
    answer(DK.NUM, "Number");
    answer(DK.STR, "String");
    answer(DK.BOOL, "Boolean");
    answer(DK.ARR, "Array");
    c.localGet(0);
    c.call(this.dyn.isError());
    c.ifVoid();
    c.localGet(0);
    c.call(this.dyn.toError());
    c.localTee(er);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(er);
    c.structGet(exc.errT, 0);
    c.structGet(this.classes.ci(), CI_PRE);
    c.localSet(pre);
    for (const meta of constructedClasses(this.classes.errorClasses())) {
      const rt = RUNTIME_ERROR_CLASSES.get(meta.def.name);
      const jsName = rt !== undefined ? rt.lib : meta.def.jsName;
      if (jsName === undefined) continue;
      c.localGet(pre);
      c.i32Const(meta.pre);
      c.i32Eq();
      c.ifVoid();
      if (meta.def.name === "%Error") {
        this.emitPlainErrorCtor(c, er, fence);
      } else if (meta.def.staticNameOrLength === true) {
        fence("reading 'constructor' of an error whose class declares a static 'name' or 'length' (Node answers the class with them; this tier does not model them — SEMANTICS.md S015)");
      } else {
        c.call(this.ctorPlaceholderHelper(declaredClass(meta.def), jsName, rt !== undefined ? (rt.lib === "DOMException" ? 0 : 1) : this.ctorLength(meta.def.name), rt === undefined));
        c.return_();
      }
      c.end();
    }
    c.end();
    // An error this tier cannot place (a marker-carrying object, S025).
    fence("reading 'constructor' of an error this tier cannot attribute to a class (SEMANTICS.md S015)");
    c.end();
    if (callee) {
      // The callee of `x.constructor(...)`: Node calls the inherited
      // constructor (`JSON.parse("{}").constructor()` builds an object),
      // where the miss would throw "is not a function".
      c.localGet(k);
      c.i32Const(DK.UNDEF);
      c.i32Ne();
      c.localGet(k);
      c.i32Const(DK.NULL);
      c.i32Ne();
      c.i32And();
      c.ifVoid();
      fence("calling a constructor read from a dynamic value (`x.constructor(...)`) is not supported yet on the wasm lane");
      c.end();
    } else if (!keepUndefined) {
      c.localGet(k);
      c.i32Const(DK.UNDEF);
      c.i32Ne();
      c.localGet(k);
      c.i32Const(DK.NULL);
      c.i32Ne();
      c.i32And();
      c.ifVoid();
      fence("reading 'constructor' of a dynamic value other than an error, a number, a string, a boolean or an array (Node answers the inherited constructor; this tier does not model it — SEMANTICS.md S015)");
      c.end();
    }
    c.localGet(r);
    this.mb.setBody(idx, w.locals, c.bytes());
    return idx;
  },

  /** A user error class's constructor `length`: its declared parameter
   * count (SEMANTICS.md S020's approximation of a function's `length`). */
  ctorLength(className: string): number {
    if (this.classes.meta(className)?.def.implicitCtor === true) return 0;
    const fn = this.funcByName.get(`%${className}.constructor`) ?? this.mod.functions.find((f) => f.name === `%${className}.constructor`);
    return fn === undefined ? 0 : Math.max(0, fn.params.length - 1);
  },

  /** GH #914: the `constructor` a byte array inherits from the error or view
   * in its replaced chain, `(d) -> dyn`: an error's as ctorGetHelper answers
   * it, Object for a typed record, and for a class instance its class, told
   * by its view's type key (a class is no dynamic value elsewhere). A class
   * with its own static `name` or `length` ends at a named fence. */
  instanceCtorHelper(): number {
    if (this.instanceCtorFn !== null) return this.instanceCtorFn;
    const dynRef = this.dyn.dynRef();
    const idx = this.mb.declareFunc(this.mb.funcType([dynRef], [dynRef]), "%w.dyn.instanceConstructor");
    this.instanceCtorFn = idx;
    const w = this.newWalker(1);
    const c = w.c;
    c.localGet(0);
    c.call(this.dyn.isError());
    c.ifVoid();
    c.localGet(0);
    c.call(this.ctorGetHelper(true, false, undefined));
    c.return_();
    c.end();
    if (this.dyn.viewsLive) {
      this.dyn.viewField(c, (x) => x.localGet(0), VIEW_F3);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      for (const meta of constructedClasses(this.classes.allClasses())) {
        if (meta.def.jsName === undefined || meta.def.staticNameOrLength === true) continue;
        this.dyn.viewField(c, (x) => x.localGet(0), VIEW_SIG);
        c.i32Const(this.viewSigId(typeKey({ kind: "object", className: meta.def.name })));
        c.i32Eq();
        c.ifVoid();
        c.call(this.ctorPlaceholderHelper(declaredClass(meta.def), meta.def.jsName, this.ctorLength(meta.def.name), true));
        c.return_();
        c.end();
      }
      this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, "reading 'constructor' of a typed array or Buffer whose replaced prototype is an instance of this class is not supported yet"), null);
      c.end();
    }
    c.call(this.builtinValueHelper("Object", []));
    this.mb.setBody(idx, w.locals, c.bytes());
    return idx;
  },

  /** The constructor of a primitive or an array (Number, String, Boolean,
   * Array). Its key, and so its identity, is its own: a user error class
   * of the same name is another function. */
  primitiveCtorHelper(name: "Number" | "String" | "Boolean" | "Array"): number {
    return this.ctorPlaceholderHelper(`${PRIMITIVE_CTOR}${name}`, name, 1, false);
  },

  /** Whether the module so far builds that constructor's value. */
  primitiveCtorBuilt(name: "Number" | "String" | "Boolean" | "Array"): boolean {
    return this.ctorPlaceholderFns.has(`${PRIMITIVE_CTOR}${name}`);
  },

  /** The interned function value `ctorGetHelper` answers for one class:
   * built once (a global), its own name string as FN_CLOS (a primitive's
   * constructor and a class, whose name another can share: its key) so
   * strictEq's FN_CLOS identity tells two classes apart (the placeholder
   * discipline above), SIG -2 so a call is callFn's named fence — SIG -3 for a class
   * Node defines in JavaScript (a user class, AssertionError), which
   * util.inspect renders `[class X extends Y]` in Node: inspecting one is
   * a named fence too. */
  ctorPlaceholderHelper(key: string, name: string, arity: number, isClass: boolean): number {
    const hit = this.ctorPlaceholderFns.get(key);
    if (hit !== undefined) return hit;
    const dynRef = this.dyn.dynRef();
    const dynT = this.dyn.dynT();
    const g = this.mb.addGlobal(dynRef, true, (w) => {
      w.u8(0xd0); // ref.null $dyn
      w.sleb(dynT);
    });
    const idx = this.mb.declareFunc(this.mb.funcType([], [dynRef]), `%w.dyn.ctorValue:${key}`);
    this.ctorPlaceholderFns.set(key, idx);
    if (!isClass) this.builtinCtorBoxes.set(name, idx);
    const w = this.newWalker(0);
    const c = w.c;
    const nameLocal = this.wlocal(w, this.strRef);
    // String / Number / Boolean are CALLABLE (the conversion functions as
    // values): a real thunk with JS argument-count semantics. Every other
    // constructor stand-in keeps the null thunk (callFn's named fence).
    const primitive = key.startsWith(PRIMITIVE_CTOR);
    const conv = primitive && (name === "String" || name === "Number" || name === "Boolean") ? this.convThunk(name) : null;
    c.globalGet(g);
    c.refIsNull();
    c.ifVoid();
    this.pushStrLitInto(c, name);
    c.localSet(nameLocal);
    this.dyn.boxFn(
      c,
      (x) => (primitive || isClass ? this.pushStrLitInto(x, key) : x.localGet(nameLocal)),
      (x) => (conv !== null ? x.refFunc(conv) : x.refNull(this.dyn.thunkSig())),
      isClass ? -3 : -2,
      (x) => x.localGet(nameLocal),
      arity,
    );
    c.globalSet(g);
    c.end();
    c.globalGet(g);
    this.mb.setBody(idx, w.locals, c.bytes());
    return idx;
  },

  nativeMethodPlaceholderHelper(name: string, arity: number): number {
    const hit = this.nativeMethodPlaceholderFns.get(name);
    if (hit !== undefined) return hit;
    const dynRef = this.dyn.dynRef();
    const dynT = this.dyn.dynT();
    const g = this.mb.addGlobal(dynRef, true, (w) => {
      w.u8(0xd0); // ref.null $dyn
      w.sleb(dynT);
    });
    const idx = this.mb.declareFunc(this.mb.funcType([], [dynRef]), `%w.jsval.nativeMethod:${name}`);
    this.nativeMethodPlaceholderFns.set(name, idx);
    const w = this.newWalker(0);
    const c = w.c;
    const nameLocal = this.wlocal(w, this.strRef);
    c.globalGet(g);
    c.refIsNull();
    c.ifVoid();
    this.pushStrLitInto(c, name);
    c.localSet(nameLocal);
    this.dyn.boxFn(
      c,
      (x) => x.localGet(nameLocal),
      (x) => x.refNull(this.dyn.thunkSig()),
      0,
      (x) => x.localGet(nameLocal),
      arity,
    );
    c.globalSet(g);
    c.end();
    c.globalGet(g);
    this.mb.setBody(idx, w.locals, c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    ctorKeepsUndefined: (typeof objmodelConstructorReadPart)["ctorKeepsUndefined"];
    ctorGetHelper: (typeof objmodelConstructorReadPart)["ctorGetHelper"];
    instanceCtorHelper: (typeof objmodelConstructorReadPart)["instanceCtorHelper"];
    ctorLength: (typeof objmodelConstructorReadPart)["ctorLength"];
    primitiveCtorHelper: (typeof objmodelConstructorReadPart)["primitiveCtorHelper"];
    primitiveCtorBuilt: (typeof objmodelConstructorReadPart)["primitiveCtorBuilt"];
    ctorPlaceholderHelper: (typeof objmodelConstructorReadPart)["ctorPlaceholderHelper"];
    nativeMethodPlaceholderHelper: (typeof objmodelConstructorReadPart)["nativeMethodPlaceholderHelper"];
  }
}
