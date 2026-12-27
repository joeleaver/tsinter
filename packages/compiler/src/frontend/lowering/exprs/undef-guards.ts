/* Node's TypeErrors for an undefined receiver, iterable, function,
 * argument or index (Unit U's guards). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { IrExpr, IrStmt, STRING, SrcLoc, VOID, typeKey } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { nodeThrowExpr } from "../lower-errors.js";
import { tupleRecvCopy } from "../containers/tuple-receivers.js";
import { tupleUnderArrayType } from "../tuple-array-casts.js";
import { v8Source } from "../calls/call-printer.js";
import { hasSuspension } from "../../../ir/suspension.js";
import { droppableStatic, pureReemittable } from "./operands.js";
import { holdOperands } from "./operand-hold.js";
import { mayHoldSlotUndef, undefElse, isUndefExpr } from "./undef-values.js";
import { isLengthConstant, lengthConstant, withSettledRecv } from "../tuple-length.js";

export function undefRecvGuard(L: Lowerer, operand: IrExpr, member: string, loc: SrcLoc): IrExpr {
  return undefThrowGuard(L, operand, `Cannot read properties of undefined (reading '${member}')`, loc);
}

/** Unit U (SEMANTICS.md S119): ToObject of a slot holding undefined —
 * Object.keys/values/entries/hasOwn and an Object.assign target throw
 * Node's TypeError instead of walking a shape that is not there. */
export function undefToObjectGuard(L: Lowerer, operand: IrExpr, loc: SrcLoc): IrExpr {
  return undefThrowGuard(L, operand, "Cannot convert undefined or null to object", loc);
}

/** The interned check: `operand`, or Node's TypeError `message`. */
export function undefThrowGuard(L: Lowerer, operand: IrExpr, message: string, loc: SrcLoc): IrExpr {
  if (!mayHoldSlotUndef(operand)) return operand;
  const t = operand.type;
  const key = `undefrecv:${typeKey(t)}:${message}`;
  let name = L.retagHelpers.get(key);
  if (!name) {
    name = `%undef.recv.${L.retagHelpers.size}`;
    L.retagHelpers.set(key, name);
    const x: IrExpr = { kind: "varRef", localId: "x.0", type: t, loc };
    L.liftedFns.push({
      name,
      params: [{ localId: "x.0", name: "x", type: t }],
      returnType: t,
      locals: [{ id: "x.0", name: "x", type: t, mutable: false }],
      body: [
        {
          kind: "if",
          cond: isUndefExpr(x, false, loc),
          then: [
            {
              kind: "throw",
              value: {
                kind: "libCall",
                fn: "error.new",
                args: [{ kind: "strLit", value: message, type: STRING, loc }],
                type: { kind: "object", className: "%TypeError" },
                loc,
              },
              loc,
            },
          ],
          else_: null,
          loc,
        },
        { kind: "return", value: x, loc },
      ],
      loc,
    });
  }
  return { kind: "call", callee: name, args: [operand], type: t, loc };
}

/** Node's TypeError texts for a run-time key on undefined, around the key. */
const KEY_THROWS = {
  set: ["Cannot set properties of undefined (setting '", "')"],
  get: ["Cannot read properties of undefined (reading '", "')"],
  in: ["Cannot use 'in' operator to search for '", "' in undefined"],
} as const;

/** A call that throws Node's TypeError for the `what` of the run-time key
 * `key` on undefined: one interned helper per message and key type,
 * passed the key (a number key is spelled by ToString). `spell`: the
 * helper also spells a string slot's undefined ("undefined"), so that a
 * call passes the key as it is held. */
export function undefKeyThrow(L: Lowerer, what: keyof typeof KEY_THROWS, key: IrExpr, loc: SrcLoc, spell = false): IrExpr {
  const t = key.type;
  const helper = `undef${what}${spell ? "t" : "k"}:${typeKey(t)}`;
  let fn = L.retagHelpers.get(helper);
  if (!fn) {
    fn = `%undef.${what}.${L.retagHelpers.size}`;
    L.retagHelpers.set(helper, fn);
    const text = (s: string): IrExpr => ({ kind: "strLit", value: s, type: STRING, loc });
    const k: IrExpr = { kind: "varRef", localId: "k.0", type: t, loc };
    const kText: IrExpr = t.kind === "string" && !spell ? k : { kind: "toString", operand: k, type: STRING, loc };
    const [head, tail] = KEY_THROWS[what];
    const msg: IrExpr = { kind: "strConcat", left: { kind: "strConcat", left: text(head), right: kText, type: STRING, loc }, right: text(tail), type: STRING, loc };
    L.liftedFns.push({
      name: fn,
      params: [{ localId: "k.0", name: "k0", type: t }],
      returnType: VOID,
      locals: [{ id: "k.0", name: "k0", type: t, mutable: false }],
      body: [{ kind: "throw", value: { kind: "libCall", fn: "error.new", args: [msg], type: { kind: "object", className: "%TypeError" }, loc }, loc }],
      loc,
    });
  }
  return { kind: "call", callee: fn, args: [key], type: VOID, loc };
}

/** The S162 keyed access's receiver test (SEMANTICS.md S162): where `o`
 * holds its slot's undefined, Node's TypeError naming the run-time key
 * `key`, before any compare of the key with a field. */
export const undefKeyGuard = (L: Lowerer, o: IrExpr, what: keyof typeof KEY_THROWS, key: IrExpr, loc: SrcLoc, spell = false): IrStmt =>
  ({ kind: "if", cond: isUndefExpr(o, false, loc), then: [{ kind: "exprStmt", expr: undefKeyThrow(L, what, key, loc, spell), loc }], else_: null, loc });

/** Unit U (SEMANTICS.md S119 (a)): the receiver of a member read or a
 * method call (`s.length`, `m[2].toUpperCase()`, `xs.push(…)`), lowered
 * behind the undefined check — a receiver holding its slot's undefined
 * throws Node's catchable `TypeError: Cannot read properties of undefined
 * (reading '<member>')` instead of trapping. `this` and an optional
 * chain's receiver (`s?.length`, which answers undefined itself) never
 * check. */
export function lowerMemberRecv(L: Lowerer, access: ts.PropertyAccessExpression): IrExpr {
  if (L.tupleArrayRecv.has(access)) {
    const value = L.lowerExpr(access.expression);
    const shape = value.type.kind === "record" ? L.shapes.get(value.type.shapeId) : undefined;
    if (shape?.tuple === true && shape.fields.length > 0) {
      // The tuple is checked here, where Node reads the method off it; its
      // positions are copied once the arguments have run.
      const want = L.mapTypeOf(L.typeOf(access.expression));
      const tuple = access.questionDotToken ? value : undefRecvGuardFor(L, access, value);
      return tupleRecvCopy(L, access, tuple, want?.kind === "array" ? want.elem : undefined);
    }
    const receiver = tupleUnderArrayType(L, access.expression, value);
    return access.questionDotToken ? receiver : undefRecvGuardFor(L, access, receiver);
  }
  const receiver = tupleUnderArrayType(L, access.expression, L.lowerExpr(access.expression));
  if (access.questionDotToken) return receiver;
  return undefRecvGuardFor(L, access, receiver);
}

/** A string intrinsic whose result can be the slot's undefined. */
function mayHoldStrAt(e: IrExpr): boolean {
  return e.kind === "strIntrinsic" && e.undefOob !== undefined;
}

/** lowerMemberRecv's check over an already-lowered receiver. */
export function undefRecvGuardFor(L: Lowerer, access: ts.PropertyAccessExpression, receiver: IrExpr): IrExpr {
  if (access.expression.kind === ts.SyntaxKind.ThisKeyword) return receiver;
  const k = receiver.type.kind;
  if (k !== "string" && k !== "array" && k !== "record" && k !== "object" && k !== "regex") return receiver;
  if ((receiver.kind === "strIntrinsic" && receiver.undefOob === undefined && !mayHoldStrAt(receiver)) || receiver.kind === "regexIntrinsic") return receiver;
  // A BINDING read (a variable, a field of one) keeps its own shape — the
  // string rope/view machinery recognises `s = s.slice(1)` and `s.length`
  // on the binding itself, and a call around it would flatten the binding
  // at every read (quadratic loops). It is MARKED instead: the backend
  // tests the binding's value slot for undefined (a plain null test, no
  // flattening) ahead of the operation and throws the same TypeError.
  if (pureReemittable(receiver)) return markUndefRecv(receiver, access.name.text);
  return undefRecvGuard(L, receiver, access.name.text, locOf(access));
}

/** GH #1199 (SEMANTICS.md S119 (a)): the receiver of the Map or Set
 * operation `access` names, over `args`, as the fields of its intrinsic.
 * The backend tests a receiver that may hold its slot's undefined
 * (`recvMember`), after it runs and before the arguments do. An argument
 * that suspends moves the receiver into a local before it runs, so there
 * an interned guard tests it instead. */
export function collectionRecv(L: Lowerer, access: ts.PropertyAccessExpression, receiver: IrExpr, args: IrExpr[]): { receiver: IrExpr; recvMember?: string } {
  if (access.questionDotToken || !mayHoldSlotUndef(receiver)) return { receiver };
  if (hasSuspension(args)) return { receiver: memberRecvGuard(L, access, receiver) };
  return { receiver, recvMember: access.name.text };
}

/** The receiver of `access` behind an interned guard: for a member that is
 * a helper's call, a loop or a runtime call. */
export function memberRecvGuard(L: Lowerer, access: ts.PropertyAccessExpression, receiver: IrExpr): IrExpr {
  return access.questionDotToken ? receiver : undefRecvGuard(L, receiver, access.name.text, locOf(access));
}

/** The kinds undefIterGuard tests. */
const ITER_GUARDED: ReadonlySet<string> = new Set(["array", "string", "func", "map", "set"]);

/** Unit U (SEMANTICS.md S119 (a)): a spread source (`[...xs]`) that may
 * hold its slot's undefined: Node throws `TypeError: <xs> is not iterable`
 * (`message`: v8ArraySpreadMessage's V8 text) — through an interned check helper (the
 * spread copies anyway, so the call costs nothing in complexity); a source
 * V8's spelling does not cover meets a named fence. */
export function undefIterGuard(L: Lowerer, src: IrExpr, spelling: string | null /* the whole V8 message */, loc: SrcLoc): IrExpr {
  if (!mayHoldSlotUndef(src) || !ITER_GUARDED.has(src.type.kind)) return src;
  if (src.kind === "closure") return src;
  const t = src.type;
  const isFn = t.kind === "func";
  const key = `undefiter:${typeKey(t)}:${spelling ?? "\0"}`;
  let name = L.retagHelpers.get(key);
  if (!name) {
    name = `%undef.iter.${L.retagHelpers.size}`;
    L.retagHelpers.set(key, name);
    const x: IrExpr = { kind: "varRef", localId: "x.0", type: t, loc };
    const fail: IrStmt =
      spelling !== null
        ? {
            kind: "throw",
            value: {
              kind: "libCall",
              fn: "error.new",
              args: [{ kind: "strLit", value: spelling, type: STRING, loc }],
              type: { kind: "object", className: "%TypeError" },
              loc,
            },
            loc,
          }
        : {
            kind: "runtimeFence",
            code: "SC1090",
            message: isFn
              ? "calling a function-typed value holding undefined (Node throws a catchable TypeError: <the callee> is not a function — SEMANTICS.md S119 (a)) [SC1090 at a call]"
              : "iterating a value holding undefined (Node throws a catchable TypeError: <the source> is not iterable — SEMANTICS.md S119 (a)) [SC1090 at an iteration]",
            loc,
          };
    L.liftedFns.push({
      name,
      params: [{ localId: "x.0", name: "x", type: t }],
      returnType: t,
      locals: [{ id: "x.0", name: "x", type: t, mutable: false }],
      body: [{ kind: "if", cond: isUndefExpr(x, false, loc), then: [fail], else_: null, loc }, { kind: "return", value: x, loc }],
      loc,
    });
  }
  return { kind: "call", callee: name, args: [src], type: t, loc };
}

/** GH #104 (SEMANTICS.md S119): a function-typed argument Node validates
 * (`setTimeout(f)`, `emitter.on("e", f)`) that may hold its slot's
 * undefined: Node's `ERR_INVALID_ARG_TYPE` for the parameter `param`. */
export function undefFnParamGuard(L: Lowerer, fn: IrExpr, param: string, loc: SrcLoc): IrExpr {
  if (fn.type.kind !== "func" || fn.kind === "closure") return fn;
  return undefElse(L, fn, loc, (t) => nodeThrowExpr(1, "ERR_INVALID_ARG_TYPE", `The "${param}" argument must be of type function. Received undefined`, t, loc), (read) => read);
}

/** GH #104 (SEMANTICS.md S119): `e`, or — where it holds its slot's
 * undefined and Node would answer — the named fence `message` (S122),
 * through an interned check helper. */
export function undefFenceGuard(L: Lowerer, e: IrExpr, message: string, loc: SrcLoc): IrExpr {
  if (e.kind === "closure" || !mayHoldSlotUndef(e)) return e;
  const t = e.type;
  const key = `undeffence:${typeKey(t)}:${message}`;
  let name = L.retagHelpers.get(key);
  if (!name) {
    name = `%undef.fence.${L.retagHelpers.size}`;
    L.retagHelpers.set(key, name);
    const x: IrExpr = { kind: "varRef", localId: "x.0", type: t, loc };
    L.liftedFns.push({
      name,
      params: [{ localId: "x.0", name: "x", type: t }],
      returnType: t,
      locals: [{ id: "x.0", name: "x", type: t, mutable: false }],
      body: [
        { kind: "if", cond: isUndefExpr(x, false, loc), then: [{ kind: "runtimeFence", code: "SC1090", message, loc }], else_: null, loc },
        { kind: "return", value: x, loc },
      ],
      loc,
    });
  }
  return { kind: "call", callee: name, args: [e], type: t, loc };
}

/** GH #105-style ordering for a check on the FIRST of several arguments:
 * `build(check(first), later)` where every argument evaluates before the
 * check runs — later arguments with effects bind to hidden locals first. */
export function checkAfterArgs(L: Lowerer, first: IrExpr, later: IrExpr[], loc: SrcLoc, check: (e: IrExpr) => IrExpr, build: (first: IrExpr, later: IrExpr[]) => IrExpr): IrExpr {
  if (!mayHoldSlotUndef(first) || later.every(droppableStatic)) return build(check(first), later);
  const { stmts, values } = holdOperands(L, [first, ...later], "%arg", loc);
  const result = build(check(values[0]!), values.slice(1));
  return { kind: "seqExpr", stmts, result, type: result.type, loc };
}

/** GH #104 (SEMANTICS.md S119): a function-typed argument a builtin calls
 * back (`a.map(f)`, `a.forEach(f)`) that may hold its slot's undefined:
 * V8's `TypeError: undefined is not a function`. */
export function undefFnArgGuard(L: Lowerer, fn: IrExpr, loc: SrcLoc): IrExpr {
  if (fn.type.kind !== "func" || fn.kind === "closure") return fn;
  return undefThrowGuard(L, fn, "undefined is not a function", loc);
}

/** GH #104 (SEMANTICS.md S119 (a)): a CALL's spread argument (`f(...xs)`,
 * `Math.max(...xs)`, `a.push(...xs)`) that may hold its slot's undefined:
 * V8's call-spread TypeError, `<xs> is not iterable (cannot read property
 * undefined)`, with the source as V8's CallPrinter renders it; a source it
 * does not render meets the named fence. */
export function undefCallSpreadGuard(L: Lowerer, src: IrExpr, spreadOf: ts.Expression, loc: SrcLoc): IrExpr {
  if (!mayHoldSlotUndef(src)) return src;
  const spelled = v8Source(spreadOf);
  return undefIterGuard(L, src, spelled === null ? null : `${spelled} is not iterable (cannot read property undefined)`, loc);
}

/** Unit U (SEMANTICS.md S119 (a)): the receiver of an index read `x[i]`
 * (a string or an array) that may hold its slot's undefined. A literal
 * index names the member Node's TypeError reads (`(reading '0')`) — exact,
 * through the mark or the guard; a run-time index's text is rendered by the
 * backend at the read (the mark's member "\0"). */
export function undefIndexRecv(L: Lowerer, recv: IrExpr, index: IrExpr, loc: SrcLoc): IrExpr {
  if (!mayHoldSlotUndef(recv)) return recv;
  if (isLengthConstant(index)) return lengthIndexRecv(L, recv, index, loc);
  const member = index.kind === "numLit" ? String(index.value) : "\0";
  if (pureReemittable(recv)) return markUndefRecv(recv, member);
  if (member === "\0") return recv; // the backend's arrayGet test covers a non-binding array
  return undefRecvGuard(L, recv, member, loc);
}

/** undefIndexRecv for an index made from a tuple's length: the member is
 * the run-time index, unless the length settles to a constant, which then
 * names it as a literal would (tuple-length-settle.ts). */
function lengthIndexRecv(L: Lowerer, recv: IrExpr, index: IrExpr, loc: SrcLoc): IrExpr {
  const member = String(lengthConstant(index));
  if (pureReemittable(recv)) return withSettledRecv(markUndefRecv(recv, "\0"), { index, member });
  const guarded = undefRecvGuard(L, recv, member, loc);
  return guarded.kind === "call" && guarded !== recv ? withSettledRecv(recv, { index, guard: guarded.callee }) : recv;
}

/** Unit U (SEMANTICS.md S119 (a)): a binding-read receiver marked for the
 * backend's undefined test (`undefRecv` = the member Node's TypeError
 * names) — the read itself is unchanged. */
export function markUndefRecv(receiver: IrExpr, member: string): IrExpr {
  if (!mayHoldSlotUndef(receiver)) return receiver;
  const k = receiver.type.kind;
  if (k !== "string" && k !== "array") return receiver;
  return { ...receiver, undefRecv: member } as unknown as IrExpr;
}
