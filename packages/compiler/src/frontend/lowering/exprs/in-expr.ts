/* The `in` operator: static keys, runtime keys and the undefined receiver. */
import { elseStop, keyIs, keyText, lowerKeyValue, provenKey } from "./literal-key.js";
import { otherKeyIn } from "./other-key.js";
import * as ts from "../../ts7/adapter.js";
import { symbolKeyOf } from "../objmodel/keys.js";
import type { Lowerer } from "../lowerer.js";
import { tupleCheckStmt } from "../tuple-length.js";
import { orderedPresence } from "../record-order/key-walk.js";
import {
  BOOL,
  DYN,
  accessorSlotProp,
  isInternalField,
  F64,
  IrExpr,
  IrStmt,
  IrType,
  STRING,
  SrcLoc,
  UNDEFINED_T,
  arrayOf,
} from "../../../ir/nodes.js";
import { NARROW_FIRST } from "../surfaces/syntax.js";
import { sideEffectFreeOptionValue } from "../surfaces/options.js";
import { isTimerHandleTyped } from "../builtins/timers-console.js";
import { assignsThisMemberConditionally, classInstanceMemberNames } from "../classes/shape.js";
import { fenceNodeClassKeyWalk } from "../node-class-fence.js";
import { holeFencedArray, plainFieldPresent } from "./holes.js";
import { fieldPresent, liftsKeyInFixedRecord, lowerKeyInFixedRecord } from "./in-fixed-record.js";
import { answerClassHasKey } from "./in-class-arm.js";
import { OBJECT_PROTO_NAMES, protoMissCall, protoInFenceExpr, dynInRecvGuard } from "./in-proto.js";
import { foldedStringKeyOf } from "./object-literal-keys.js";
import { heldFirst } from "./operand-hold.js";
import { droppableStatic, bindOnce, holdGetterRead, pureReemittable } from "./operands.js";
import { lowerPrivateIn } from "./private-in.js";
import { presentForIn } from "./present.js";
import { probeLowerDyn } from "./probes.js";
import { asDynOperand } from "./unary.js";
import { undefThrowGuard } from "./undef-guards.js";
import { mayHoldSlotUndef, undefinedAsText, isUndefExpr } from "./undef-values.js";
import { lowerProtoIn } from "../proto-literal/reads.js";
import { inPlaceOf, withTest } from "./carried-tests.js";

/** `"key" in v` — the key-presence test. Three lowered receivers:
   * process.env (getenv(3) presence — Node-exact, an empty value still
   * counts as present), and monomorphic record shapes, where the answer is
   * type-directed: a declared non-optional field is a compile-time `true`,
   * a missing field (no index signature) a compile-time `false` — both
   * folds limited to side-effect-free receivers, the lowerInstanceOf rule —
   * and an OPTIONAL field (undefined-armed union) is a runtime tag test on
   * the slot: present iff the arm is not undefined. That last case is the
   * representation's honest answer — a field explicitly assigned
   * `undefined` reads as absent (`"a" in {a: undefined}` is true in JS,
   * false here; SEMANTICS.md 55). A program class's instance answers from
   * the class's declaration (in-class-arm.ts), and a union of fixed shapes
   * and such classes by its tag; index-signature keys stay fenced.
   * A run-time key over a record is compared with the record's own names
   * (lowerRuntimeKeyIn, and behind a refusal lift in-fixed-record.ts). */
  export function lowerInExpression(L: Lowerer, expr: ts.BinaryExpression, loc: SrcLoc): IrExpr {
    // `#name in obj` — the ergonomic brand check (ES2022) — resolves
    // before any string-key machinery: the left operand is a private
    // NAME, not a value.
    if (ts.isPrivateIdentifier(expr.left)) {
      return lowerPrivateIn(L, expr, expr.left, loc);
    }
    fenceNodeClassKeyWalk(L, L.mapTypeOf(L.typeOf(expr.right)), expr.right, "the 'in' operator");
    // SEMANTICS.md S161: a prototype literal's method names.
    const proto = lowerProtoIn(L, expr, loc, (recv, k) => {
      const shape = recv.type.kind === "record" ? L.shapes.get(recv.type.shapeId) : undefined;
      return shape !== undefined && !shape.tuple
        ? otherKeyIn(L, recv, shape, keyText(L, k, expr.left, loc), (read) => fieldPresent(L, read, loc), loc)
        : elseStop(L, { kind: "boolLit", value: false, type: BOOL, loc }, "'in' with a key on this receiver", loc);
    });
    if (proto !== undefined) return proto;
    // Compile-time-known STRING keys fold — literals, and the same
    // const/enum-literal and template folding computed property keys get
    // (foldedStringKeyOf); runtime-valued keys keep the fence.
    // NUMERIC literal keys answer on ARRAY receivers: dense arrays hold
    // exactly the indices [0, length), so `3 in xs` is a length test (and
    // a negative/fractional literal is a constant miss — the receiver
    // still evaluates once through its own length read).
    {
      let kNode = expr.left;
      while (ts.isParenthesizedExpression(kNode)) kNode = kNode.expression;
      if (ts.isNumericLiteral(kNode) && L.mapTypeOf(L.typeOf(expr.right))?.kind === "array") {
        // Unit U (SEMANTICS.md S119 (b)): `i in a` tells a hole from
        // undefined — fenced once the program made a hole.
        const given = L.lowerExpr(expr.right);
        const recvArr = holeFencedArray(L, given.type.kind === "array" ? presentForIn(L, given, String(Number(kNode.text))) : given, "the 'in' operator", loc);
        if (recvArr.type.kind === "array") {
          const len: IrExpr = { kind: "arrIntrinsic", method: "length", receiver: recvArr, args: [], type: F64, loc };
          const n = Number(kNode.text);
          if (Number.isInteger(n) && n >= 0) {
            return { kind: "bin", op: "<", left: { kind: "numLit", value: n, type: F64, loc }, right: len, type: BOOL, loc };
          }
          return { kind: "bin", op: "<", left: len, right: { kind: "numLit", value: 0, type: F64, loc }, type: BOOL, loc };
        }
      }
    }
    const folded = foldedStringKeyOf(L, expr.left);
    if (folded !== null && !provenKey(L, expr.left, folded)) return unprovenIn(L, expr, folded, loc);
    return inWithKey(L, expr, folded, loc);
  }

  /** `k in r` whose key's type names `name`, which it may not hold
   * (literal-key.ts): the key is evaluated first, once. A record answers
   * for the key it really is, a dynamic value or an index signature takes
   * the run-time test, and any other receiver stops by name. */
  function unprovenIn(L: Lowerer, expr: ts.BinaryExpression, name: string, loc: SrcLoc): IrExpr {
    const recvT = L.mapTypeOf(L.typeOf(expr.right));
    const shape = recvT?.kind === "record" ? L.shapes.get(recvT.shapeId) : undefined;
    if ((shape === undefined && probeLowerDyn(L, expr.right)?.type.kind === "dyn") || (shape?.indexValue && L.mapTypeOf(L.typeOf(expr.left))?.kind === "string")) return inWithKey(L, expr, null, loc);
    const key = lowerKeyValue(L, expr.left);
    const recv = shape !== undefined ? L.lowerExpr(expr.right) : null;
    return heldFirst(L, key, recv === null ? undefined : [recv], "%rkk", loc, (k) => {
      if (shape !== undefined && !shape.tuple && recv?.type.kind === "record" && recv.type.shapeId === shape.id && !pureReemittable(recv)) {
        // A receiver read once, after the key (`k in { a: 1 }`): the
        // helper answers for every key, the one the type names too.
        const r = L.declareHiddenLocal("%rko", recv.type);
        const at: IrExpr = { kind: "varRef", localId: r.id, type: recv.type, loc };
        const has = otherKeyIn(L, at, shape, keyText(L, k, expr.left, loc), (read) => fieldPresent(L, read, loc), loc);
        return { kind: "seqExpr", stmts: [{ kind: "varDecl", localId: r.id, init: recv, loc }], result: has, type: BOOL, loc };
      }
      const same = inWithKey(L, expr, name, loc);
      const other: IrExpr = shape !== undefined && !shape.tuple && recv?.type.kind === "record" && recv.type.shapeId === shape.id && pureReemittable(recv)
        ? otherKeyIn(L, recv, shape, keyText(L, k, expr.left, loc), (read) => fieldPresent(L, read, loc), loc)
        : elseStop(L, { kind: "boolLit", value: false, type: BOOL, loc }, "'in' with a key on this receiver", loc);
      return { kind: "ternary", cond: keyIs(k, name, loc), then: same, else_: other, type: BOOL, loc };
    });
  }

  /** The test with its key's spelling, or null for a run-time key. */
  function inWithKey(L: Lowerer, expr: ts.BinaryExpression, key: string | null, loc: SrcLoc): IrExpr {
    // `"unref" in timer` on a Timeout/Immediate handle (paperclip's
    // telemetry: `typeof timer === "object" && timer !== null && "unref"
    // in timer`): the handle's prototype methods answer true, exactly
    // Node. Other names (Node's underscore-prefixed internals, symbols)
    // keep the fence.
    if (key !== null) {
      const isTimeout = isTimerHandleTyped(L, expr.right, "Timeout");
      if (isTimeout || isTimerHandleTyped(L, expr.right, "Immediate")) {
        const members = isTimeout ? ["ref", "unref", "hasRef", "refresh", "close"] : ["ref", "unref", "hasRef"];
        if (!members.includes(key)) {
          L.unsupported("SC1090", expr, `'in' with the key '${key}' on a timer handle (its ${members.join("/")} methods answer)`);
        }
        const handle = L.lowerExpr(expr.right);
        if (handle.type.kind !== "f64") L.unsupported("SC1090", expr, `'in' on a '${L.fmt(handle.type)}' value typed as a timer handle`);
        const yes: IrExpr = { kind: "boolLit", value: true, type: BOOL, loc };
        return droppableStatic(handle) ? inPlaceOf(handle, yes) : { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: handle, loc }], result: yes, type: BOOL, loc };
      }
    }
    if (key === null) {
      // A RUNTIME string key over an INDEX-SIGNATURE record receiver (the
      // `names.filter((k) => k in config)` idiom): the interned key-
      // presence helper — declared fields answer statically per name
      // (optional slots per value: the undefined arm reads absent, stance
      // 55), then the overflow map's live keys. A record without an index
      // signature is asked last, behind a lift (in-fixed-record.ts); other
      // receivers keep the fence.
      const rIn = lowerRuntimeKeyIn(L, expr, loc);
      if (rIn) return rIn;
      // A runtime key over a CHECKED-DYNAMIC receiver (`name in
      // agent.sockets` — both sides computed; the checker may type the
      // receiver as a Dict while the VALUE lives in the checked-dynamic tree, so the
      // LOWERED type decides): the dyn presence answer, with the key
      // stringified like every property key (o[k] is o[String(k)] in JS;
      // `in` shares the coercion).
      {
        const probed = probeLowerDyn(L, expr.right);
        if (probed?.type.kind === "dyn") {
          // a symbol key: its reserved string (`fListSymbol in o`)
          const symKey = symbolKeyOf(L, expr.left);
          if (symKey !== null) {
            const recvS0 = L.lowerExpr(expr.right);
            const recvS = L.sharedDynamic ? asDynOperand(recvS0) : recvS0;
            if (recvS.type.kind === "dyn") {
              return { kind: "libCall", fn: "dyn.hasKey", args: [recvS, symKey], type: BOOL, loc };
            }
          }
          let k = L.lowerExpr(expr.left); // JS order: the key evaluates first
          if (k.type.kind === "f64" || k.type.kind === "string" || k.type.kind === "dyn") {
            const rawKey = k.type.kind === "dyn" ? k : null;
            k = undefinedAsText(L.ensureString(k, expr.left), loc);
            const recvD0 = L.lowerExpr(expr.right);
            const recvD = L.sharedDynamic ? asDynOperand(recvD0) : recvD0;
            if (recvD.type.kind === "dyn") {
              // An object or array key converts after both operands have run
              // and the receiver is known to be an object (dyn.inKey). Its
              // toString may write either operand's variable: both are held.
              const held: IrStmt[] = [];
              const hold = (e: IrExpr): IrExpr => {
                const t = L.declareHiddenLocal("%in", e.type);
                held.push({ kind: "varDecl", localId: t.id, init: e, loc });
                return { kind: "varRef", localId: t.id, type: e.type, loc };
              };
              let recvH = recvD;
              if (rawKey !== null) {
                const early = hold({ kind: "libCall", fn: "dyn.earlyKey", args: [rawKey], type: DYN, loc });
                recvH = hold(recvD);
                k = { kind: "libCall", fn: "dyn.inKey", args: [recvH, early], type: STRING, loc };
              }
              // S015 (lead ruling): the not-own path asks whether the key
              // names an Object.prototype member (the named fence).
              const has = bindOnce(L, k, loc, (kr) => bindOnce(L, recvH, loc, (dr): IrExpr => ({
                kind: "logical",
                op: "||",
                left: { kind: "libCall", fn: "dyn.hasKey", args: [dr, kr], type: BOOL, loc },
                right: protoMissCall(L, kr, loc),
                type: BOOL,
                loc,
              })));
              return held.length === 0 ? has : { kind: "seqExpr", stmts: held, result: has, type: BOOL, loc };
            }
          }
        }
      }
      const fixed = liftsKeyInFixedRecord(L, expr) ? lowerKeyInFixedRecord(L, expr, loc) : null;
      if (fixed) return fixed;
      L.unsupported(
        "SC1090",
        expr.left,
        "'in' with computed (non-literal) keys (a const whose type is one string literal folds; a string-typed key answers over index-signature record receivers)",
      );
    }
    if (L.isProcessEnv(expr.right)) {
      // `"NO_COLOR" in process.env`: presence via the one envGet intrinsic —
      // getenv(3) returning non-NULL is Node's `in` on process.env exactly.
      const envType = L.envValueType();
      if (envType.kind !== "union") throw new Error("lowerer bug: env value type is not a union");
      const undefTag = L.armTag(envType.unionId, UNDEFINED_T);
      const read: IrExpr = {
        kind: "libCall",
        fn: "process.envGet",
        args: [{ kind: "strLit", value: key, type: STRING, loc }],
        type: envType,
        loc,
      };
      const present: IrExpr = { kind: "unionIsTag", unionId: envType.unionId, tag: undefTag, negated: true, value: read, type: BOOL, loc };
      // S015 (lead ruling): an Object.prototype name process.env does not own.
      return OBJECT_PROTO_NAMES.has(key) ? { kind: "logical", op: "||", left: present, right: protoInFenceExpr(L, null, loc), type: BOOL, loc } : present;
    }
    return holdGetterRead(L, L.lowerExpr(expr.right), loc, (recv) => inReceiver(L, expr, key, recv, loc));
  }

  /** `key in recv` for a member every Error has: true, once a receiver
   * that may be missing is tested (a caught value never is). */
  function alwaysHas(L: Lowerer, recv: IrExpr, key: string, loc: SrcLoc): IrExpr {
    const yes: IrExpr = { kind: "boolLit", value: true, type: BOOL, loc };
    return withTest(yes, presentForIn(L, recv, key));
  }

  /** inWithKey over the lowered receiver `recv0`. */
  function inReceiver(L: Lowerer, expr: ts.BinaryExpression, key: string, recv0: IrExpr, loc: SrcLoc): IrExpr {
    // A receiver re-read (the static folds below) is safe for plain reads
    // AND for side-effect-free expressions (an object literal of literals
    // — the `"a" in { a: true }` shape).
    const pureRecvNode = sideEffectFreeOptionValue(expr.right);
    // The one-world lanes: an island receiver is the same \$dyn value, and
    // the checked-dynamic `in` below answers it (S015's lead ruling kept).
    const recv = L.sharedDynamic ? asDynOperand(recv0) : recv0;
    // GH #109 (S125): a folded `in` reads the receiver's KEYS — a width
    // copy of a wider value would answer for the copy's.
    L.keyObservedTypes.push(recv.type);
    // Error-rooted receivers (builtin or user subclass — the isErrnoException
    // predicate's `err instanceof Error && "code" in err` shape): `code`
    // answers from the runtime error's code slot (stamped by fs/system/
    // event/spawn errors, absent on plain constructions — exactly Node's
    // own-property answer), and the always-declared members fold true.
    // Everything else fences: the runtime object carries no other dynamic
    // properties to ask (`stack` would be a lie — Node has one, we don't).
    if (recv.type.kind === "object") {
      // %DOMException first: `'cause' in e` answers the options form's
      // own-property record (the runtime slot), and code/name/message are
      // always present.
      if (recv.type.className === "%DOMException") {
        if (key === "cause") {
          return { kind: "libCall", fn: "error.domHasCause", args: [recv], type: BOOL, loc };
        }
        if ((key === "code" || key === "message" || key === "name") &&
          (recv.kind === "varRef" || recv.kind === "caughtNarrow")) {
          return alwaysHas(L, recv, key, loc);
        }
      }
      let info = L.classes.get(recv.type.className) ?? null;
      while (info && info.base) info = info.base;
      if (info?.def.name === "%Error") {
        if (key === "code") {
          const codeType = L.envValueType();
          if (codeType.kind !== "union") throw new Error("lowerer bug: error code type is not a union");
          const undefTag = L.armTag(codeType.unionId, UNDEFINED_T);
          // A program's own Error subclass DECLARING a `code` field (a
          // parameter property, an initialized or plain field) gives its
          // instances an own `code` property whatever its value, so `in`
          // answers true for them; the runtime code slot answers the rest
          // (system errors). Before, an `Error`-typed value holding such an
          // instance answered false (Node: true).
          const coded = [...L.classes.values()].filter((c) => {
            let root: typeof c | null = c;
            while (root?.base) root = root.base;
            if (root?.def.name !== "%Error" || c.def.name === "%Error" || !L.inHierarchy(c)) return false;
            for (let k: typeof c | null = c; k && k.def.name !== "%Error"; k = k.base ?? null) {
              // What the declaration gives instances in Node: an emitting
              // field (a `declare code` emits nothing), a parameter
              // property, a constructor `this.code = …`, or a prototype
              // method/accessor (`in` sees the prototype chain).
              if (k.decl !== null && classInstanceMemberNames(k.decl).has("code")) return true;
            }
            return false;
          });
          // A subclass assigning `this.code` only in a branch, a nested
          // block or a method: whether its instance has `code` is a
          // runtime fact no class test answers.
          for (const c of L.classes.values()) {
            let root: typeof c | null = c;
            while (root?.base) root = root.base;
            if (root?.def.name !== "%Error" || c.def.name === "%Error") continue;
            if (c.decl !== null && assignsThisMemberConditionally(c.decl, "code")) {
              L.unsupported(
                "SC1090",
                expr,
                `'in' with the key 'code' on Error receivers while an Error subclass ('${c.def.jsName ?? c.def.name}') assigns 'this.code' conditionally (its presence is a runtime fact)`,
              );
            }
          }
          return bindOnce(L, presentForIn(L, recv, key), loc, (r) => {
            const read: IrExpr = { kind: "libCall", fn: "error.code", args: [r], type: codeType, loc };
            let answer: IrExpr = { kind: "unionIsTag", unionId: codeType.unionId, tag: undefTag, negated: true, value: read, type: BOOL, loc };
            for (const c of coded) {
              answer = { kind: "logical", op: "||", left: { kind: "instanceOf", value: r, className: c.def.name, type: BOOL, loc }, right: answer, type: BOOL, loc };
            }
            return answer;
          });
        }
        if ((key === "message" || key === "name") && (recv.kind === "varRef" || recv.kind === "caughtNarrow")) {
          return alwaysHas(L, recv, key, loc);
        }
        L.unsupported(
          "SC1090",
          expr,
          `'in' with the key '${key}' on Error receivers (code answers from the error's code slot; message and name are always present)`,
        );
      }
    }
    // A dyn receiver (`"portless" in pkg` after the `typeof pkg ===
    // "object"` guard): own-member presence on the checked-dynamic tree.
    // GH #103: an `any` can hold a primitive (null from JSON.parse), where
    // Node throws its TypeError — `in` never boxes its right operand.
    if (recv.type.kind === "dyn") {
      const has: IrExpr = { kind: "dynHasKey", key, value: dynInRecvGuard(L, recv, key, loc), type: BOOL, loc };
      // S015 (lead ruling): a key naming an Object.prototype member that is
      // not own stops by name rather than answering false.
      if (!OBJECT_PROTO_NAMES.has(key)) return has;
      return { kind: "logical", op: "||", left: has, right: protoInFenceExpr(L, null, loc), type: BOOL, loc };
    }
    // `"k" in u` over a UNION whose arms are FIXED record shapes or
    // program classes (in-class-arm.ts): every arm answers membership STATICALLY (a declared non-optional field is
    // always present, an undeclared name never is), so the whole test
    // collapses to runtime TAG tests — tsc's own narrowing then types the
    // branches (the discriminating-`in` idiom). Optional (undefined-armed)
    // fields and tuple/index-signature arms answer per VALUE, not per arm
    // — those unions keep the fence below.
    if (recv.type.kind === "union") {
      const unionId = recv.type.unionId;
      const arms = L.unions.get(unionId)?.arms ?? [];
      const answers: { tag: number; has: boolean }[] = [];
      let staticAnswers = arms.length > 0;
      for (const arm of arms) {
        const tag = L.armTag(unionId, arm);
        if (arm.kind === "object" && tag >= 0) {
          // A program class: its declaration and its subclasses' decide.
          const has = answerClassHasKey(L, arm.className, key);
          if (has === null) {
            staticAnswers = false;
            break;
          }
          answers.push({ tag, has });
          continue;
        }
        const shape = arm.kind === "record" ? L.shapes.get(arm.shapeId) : undefined;
        if (tag < 0 || !shape || shape.tuple || shape.indexValue) {
          staticAnswers = false;
          break;
        }
        const f = shape.fields.find((x) => x.name === key);
        if (f && f.type.kind === "union" && L.armTag(f.type.unionId, UNDEFINED_T) >= 0) {
          staticAnswers = false; // an optional slot: presence is per-value
          break;
        }
        // Accessor properties are own properties to `in` (Node answers
        // true without invoking the getter) — either slot present makes
        // the name a member.
        const acc = shape.fields.some((x) => x.name === `%get:${key}` || x.name === `%set:${key}`);
        answers.push({ tag, has: f !== undefined || acc });
      }
      if (staticAnswers) {
        const pureRecv = recv.kind === "varRef" || recv.kind === "recordGet" || recv.kind === "fieldGet" || pureRecvNode;
        // Unit U (SEMANTICS.md S119): a slot holding undefined is at no arm,
        // and no object: Node's TypeError.
        const guarded = undefThrowGuard(L, recv, `Cannot use 'in' operator to search for '${key}' in undefined`, loc);
        const isTag = (tag: number, negated: boolean, value = guarded): IrExpr => ({
          kind: "unionIsTag",
          unionId,
          tag,
          negated,
          value,
          type: BOOL,
          loc,
        });
        const trues = answers.filter((a) => a.has);
        // S015 (lead ruling): arms that do not own an Object.prototype name.
        if (OBJECT_PROTO_NAMES.has(key) && trues.length < answers.length) {
          if (trues.length === 0) return protoInFenceExpr(L, recv, loc);
          L.unsupported("SC1090", expr, "'in' with a key naming an Object.prototype member over a union only some of whose arms own it (SEMANTICS.md S015)");
        }
        if (trues.length === answers.length || trues.length === 0) {
          // Constant either way — but JS still EVALUATES the operand (it
          // may throw: an ambient-const read is a ReferenceError). Pure
          // reads known to hold an arm fold; anything else rides one tag
          // test whose branches agree, evaluating the receiver once.
          const ans = trues.length !== 0;
          if (pureRecv && guarded === recv) return { kind: "boolLit", value: ans, type: BOOL, loc };
          return {
            kind: "ternary",
            cond: isTag(answers[0]!.tag, false),
            then: { kind: "boolLit", value: ans, type: BOOL, loc },
            else_: { kind: "boolLit", value: ans, type: BOOL, loc },
            type: BOOL,
            loc,
          };
        }
        // One deciding arm (either polarity): a single tag test, receiver
        // evaluated once — no purity requirement.
        if (trues.length === 1) return isTag(trues[0]!.tag, false);
        const falses = answers.filter((a) => !a.has);
        if (falses.length === 1) return isTag(falses[0]!.tag, true);
        // Several arms on each side: the OR chain re-reads the receiver,
        // so only side-effect-free reads qualify.
        if (pureRecv) {
          let out: IrExpr = isTag(trues[0]!.tag, false);
          for (const t of trues.slice(1)) {
            out = { kind: "logical", op: "||", left: out, right: isTag(t.tag, false, recv), type: BOOL, loc };
          }
          return out;
        }
        L.unsupported("SC1090", expr, "statically-decided 'in' on computed receivers (bind the value to a variable first)");
      }
    }
    if (recv.type.kind === "object") {
      const has = answerClassHasKey(L, recv.type.className, key);
      if (has !== null) {
        const operand = undefThrowGuard(L, recv, `Cannot use 'in' operator to search for '${key}' in undefined`, loc);
        // S015 (lead ruling): an Object.prototype name the class lacks.
        if (!has && OBJECT_PROTO_NAMES.has(key)) return protoInFenceExpr(L, operand, loc);
        const answer: IrExpr = { kind: "boolLit", value: has, type: BOOL, loc };
        return operand === recv && droppableStatic(recv) ? inPlaceOf(recv, answer) : { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: operand, loc }], result: answer, type: BOOL, loc };
      }
    }
    if (recv.type.kind !== "record") {
      L.unsupported(
        "SC1090",
        expr,
        `'in' on '${L.fmt(recv.type)}' receivers (only process.env, Error instances, record-typed values, program classes whose declaration decides the key, and unions of those answer; ${NARROW_FIRST})`,
      );
    }
    const shape = L.shapes.get(recv.type.shapeId);
    if (!shape) throw new Error(`lowerer bug: unknown shape ${recv.type.shapeId}`);
    // Unit U (SEMANTICS.md S119): a slot holding undefined is no object:
    // Node's TypeError, ahead of the statically decided answer.
    const inGuard = undefThrowGuard(L, recv, `Cannot use 'in' operator to search for '${key}' in undefined`, loc);
    // A tuple's keys are its type's while its length is (SEMANTICS.md S164).
    const guardedIn = (answer: IrExpr): IrExpr =>
      shape.tuple === true ? { kind: "seqExpr", stmts: [tupleCheckStmt(inGuard, loc)], result: answer, type: BOOL, loc }
      : inGuard === recv ? inPlaceOf(recv, answer) : { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: inGuard, loc }], result: answer, type: BOOL, loc };
    const field = shape.fields.find((f) => f.name === key);
    if (field) {
      if (field.type.kind === "union" && L.armTag(field.type.unionId, UNDEFINED_T) >= 0) {
        // Undefined-armed slot: an OPTIONAL field's key is present iff the
        // arm is not undefined; a required field's always is (board #178 —
        // L.markPresence answers which once the shape's flags are final).
        // The read goes through the guard itself, so a computed receiver
        // (`"k" in get()`) is evaluated exactly once.
        const read: IrExpr = { kind: "recordGet", obj: inGuard, shapeId: recv.type.shapeId, field: key, type: field.type, loc };
        const marked = L.markPresence(
          { kind: "unionIsTag", unionId: field.type.unionId, tag: L.armTag(field.type.unionId, UNDEFINED_T), negated: true, value: read, type: BOOL, loc },
          recv.type.shapeId,
          key,
        );
        // GH #132: off the fast path the record's own order answers (a
        // re-readable receiver only; the guard above evaluates it first).
        // (#235 review: a required field's key too, which a `delete` removes)
        const present = !pureReemittable(recv)
          ? marked
          : inGuard === recv
            ? orderedPresence(L, recv, recv.type.shapeId, key, marked, loc)
            : { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: inGuard, loc }], result: orderedPresence(L, recv, recv.type.shapeId, key, marked, loc), type: BOOL, loc } as IrExpr;
        // S015 (lead ruling): an absent optional field named like an
        // Object.prototype member — Node finds the inherited one.
        return OBJECT_PROTO_NAMES.has(key) ? { kind: "logical", op: "||", left: present, right: protoInFenceExpr(L, null, loc), type: BOOL, loc } : present;
      }
      // A declared non-optional field always exists on every value of the
      // shape — statically true, but folding may only drop a
      // side-effect-free receiver read.
      if (recv.kind === "varRef" || recv.kind === "recordGet" || recv.kind === "fieldGet" || pureRecvNode) {
        const present = plainFieldPresent({ kind: "recordGet", obj: recv, shapeId: recv.type.shapeId, field: key, type: field.type, loc }, loc);
        const base: IrExpr = present ?? { kind: "boolLit", value: true, type: BOOL, loc };
        // (#235 review) an ordered record's key can have been deleted
        return guardedIn(pureReemittable(recv) ? orderedPresence(L, recv, recv.type.shapeId, key, base, loc) : base);
      }
      L.unsupported("SC1090", expr, "statically-decided 'in' on computed receivers (bind the value to a variable first)");
    }
    // Accessor properties answer `in` as own members (Node: true, getter
    // NOT invoked) — statically true under the same purity discipline as
    // declared non-optional fields.
    if (shape.fields.some((f) => f.name === `%get:${key}` || f.name === `%set:${key}`)) {
      if (recv.kind === "varRef" || recv.kind === "recordGet" || recv.kind === "fieldGet" || pureRecvNode) {
        return guardedIn({ kind: "boolLit", value: true, type: BOOL, loc });
      }
      L.unsupported("SC1090", expr, "statically-decided 'in' on computed receivers (bind the value to a variable first)");
    }
    if (shape.indexValue) {
      L.unsupported("SC1090", expr, "'in' over index-signature keys (read the key and test '!== undefined' instead)");
    }
    // S015 (lead ruling): a key naming an Object.prototype member the
    // shape does not own — Node answers true; decided here, at the fence.
    if (OBJECT_PROTO_NAMES.has(key)) return protoInFenceExpr(L, inGuard, loc);
    if (recv.kind === "varRef" || recv.kind === "recordGet" || recv.kind === "fieldGet" || pureRecvNode) {
      const answer = guardedIn({ kind: "boolLit", value: false, type: BOOL, loc });
      // (the value may have the key all the same: GH #1428)
      L.carrySites.set(answer, { recv: inGuard, key });
      return answer;
    }
    L.unsupported("SC1090", expr, "statically-decided 'in' on computed receivers (bind the value to a variable first)");
  }

/** The runtime-key `in` (see lowerInExpression): `k in r` where k is a
   * runtime string and r an index-signature record — an interned
   * `%rec.haskey.<n>(k, r)` walks the declared names (a string-equality
   * chain: non-optional fields and accessor slots answer true, optional
   * slots answer their per-value tag test) and then the overflow map's
   * live keys. Null when the pair is outside that shape (the caller keeps
   * its fence). */
  function lowerRuntimeKeyIn(L: Lowerer, expr: ts.BinaryExpression, loc: SrcLoc): IrExpr | null {
    if (L.mapTypeOf(L.typeOf(expr.left))?.kind !== "string") return null;
    const recvT = L.mapTypeOf(L.typeOf(expr.right));
    if (recvT?.kind !== "record") return null;
    const shape = L.shapes.get(recvT.shapeId);
    if (!shape?.indexValue || shape.tuple) return null;
    // GH #104 (SEMANTICS.md S119): a key holding undefined is the key
    // "undefined"; a receiver holding undefined throws Node's TypeError,
    // its text naming the key — tested at the call, through a cold helper,
    // so the presence helper itself never throws (a throwing helper costs
    // every call site its pending-exception check).
    const keyIr = undefinedAsText(L.lowerExprExpecting(expr.left, STRING), loc);
    const recv = L.lowerExprExpecting(expr.right, recvT);
    const hkey = `haskey:${recvT.shapeId}`;
    let helper = L.widthHelpers.get(hkey);
    if (!helper) {
      helper = `%rec.haskey.${L.widthHelpers.size}`;
      L.widthHelpers.set(hkey, helper);
      const recT: IrType = { kind: "record", shapeId: recvT.shapeId };
      const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
      const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
      const k = ref("k.0", STRING);
      const r = ref("r.0", recT);
      const body: IrStmt[] = [];
      const ret = (value: IrExpr): IrStmt => ({ kind: "return", value, loc });
      for (const f of shape.fields) {
        // GH #131: skip only compiler-internal slots — a declared key the
        // program spelled "%x" is an own property and answers here.
        const accessor = accessorSlotProp(f.name) !== null;
        if (isInternalField(shape, f.name)) continue;
        const name = accessor ? f.name.slice(5) : f.name;
        const eq: IrExpr = { kind: "strEq", negated: false, left: k, right: { kind: "strLit", value: name, type: STRING, loc }, type: BOOL, loc };
        const utag = !accessor && f.type.kind === "union" ? L.armTag(f.type.unionId, UNDEFINED_T) : -1;
        const answer: IrExpr =
          utag >= 0 && f.type.kind === "union"
            ? L.markPresence(
                {
                  kind: "unionIsTag",
                  unionId: f.type.unionId,
                  tag: utag,
                  negated: true,
                  value: { kind: "recordGet", obj: r, shapeId: recvT.shapeId, field: f.name, type: f.type, loc },
                  type: BOOL,
                  loc,
                },
                recvT.shapeId,
                f.name,
              )
            : (accessor ? null : plainFieldPresent({ kind: "recordGet", obj: r, shapeId: recvT.shapeId, field: f.name, type: f.type, loc }, loc)) ?? { kind: "boolLit", value: true, type: BOOL, loc };
        body.push({ kind: "if", cond: eq, then: [ret(answer)], else_: null, loc });
      }
      const ksT = arrayOf(STRING);
      body.push(
        { kind: "varDecl", localId: "ks.0", init: { kind: "recordOvfKeys", obj: r, shapeId: recvT.shapeId, all: true, type: ksT, loc }, loc },
        {
          kind: "for",
          init: { kind: "varDecl", localId: "i.0", init: num(0), loc },
          cond: {
            kind: "bin",
            op: "<",
            left: ref("i.0", F64),
            right: { kind: "arrIntrinsic", method: "length", receiver: ref("ks.0", ksT), args: [], type: F64, loc },
            type: BOOL,
            loc,
          },
          update: { kind: "assign", localId: "i.0", value: { kind: "bin", op: "+", left: ref("i.0", F64), right: num(1), type: F64, loc }, loc },
          body: [
            {
              kind: "if",
              cond: { kind: "strEq", negated: false, left: k, right: { kind: "arrayGet", arr: ref("ks.0", ksT), index: ref("i.0", F64), type: STRING, loc }, type: BOOL, loc },
              then: [ret({ kind: "boolLit", value: true, type: BOOL, loc })],
              else_: null,
              loc,
            },
          ],
          loc,
        },
        // S015 (lead ruling): not own — the Object.prototype names fence.
        ret(protoMissCall(L, k, loc, false)),
      );
      L.liftedFns.push({
        name: helper,
        params: [
          { localId: "k.0", name: "k", type: STRING },
          { localId: "r.0", name: "r", type: recT },
        ],
        returnType: BOOL,
        locals: [
          { id: "k.0", name: "k", type: STRING, mutable: true },
          { id: "r.0", name: "r", type: recT, mutable: true },
          { id: "ks.0", name: "ks", type: ksT, mutable: false },
          { id: "i.0", name: "i", type: F64, mutable: true },
        ],
        body,
        loc,
      });
    }
    const hasKey = helper;
    if (!mayHoldSlotUndef(recv)) return { kind: "call", callee: hasKey, args: [keyIr, recv], type: BOOL, loc };
    return bindOnce(L, keyIr, loc, (k) => bindOnce(L, recv, loc, (r) => ({
      kind: "ternary",
      cond: isUndefExpr(r, false, loc),
      then: { kind: "call", callee: inUndefRecvThrower(L, loc), args: [k], type: BOOL, loc },
      else_: { kind: "call", callee: hasKey, args: [k, r], type: BOOL, loc },
      type: BOOL,
      loc,
    })));
  }

/** `%in.undefrecv(k)`: Node's `Cannot use 'in' operator to search for
 * '<k>' in undefined` — the cold arm of a run-time-key `in`. */
function inUndefRecvThrower(L: Lowerer, loc: SrcLoc): string {
  const hkey = "in:undefrecv";
  let name = L.retagHelpers.get(hkey);
  if (!name) {
    name = `%in.undefrecv.${L.retagHelpers.size}`;
    L.retagHelpers.set(hkey, name);
    const k: IrExpr = { kind: "varRef", localId: "k.0", type: STRING, loc };
    const lit = (value: string): IrExpr => ({ kind: "strLit", value, type: STRING, loc });
    const cat = (left: IrExpr, right: IrExpr): IrExpr => ({ kind: "strConcat", left, right, type: STRING, loc });
    L.liftedFns.push({
      name,
      params: [{ localId: "k.0", name: "k", type: STRING }],
      returnType: BOOL,
      locals: [{ id: "k.0", name: "k", type: STRING, mutable: false }],
      body: [{ kind: "throw", value: { kind: "libCall", fn: "error.new", args: [cat(cat(lit("Cannot use 'in' operator to search for '"), k), lit("' in undefined"))], type: { kind: "object", className: "%TypeError" }, loc }, loc }],
      loc,
    });
  }
  return name;
}
