/* checkExpr segment: optional chains, defaults, strings, regexes and arrays. */
import { type IrExpr, DYN, F64, isRefCounted, isUnitType, JSVAL, STRING, typeEquals } from "../nodes.js";
import { litHolesProblem } from "../lit-holes.js";
import type { CheckCx } from "./context.js";
import { callSiteReturnType } from "./helpers.js";
import { STR_INTRINSIC_SIGS, REGEX_INTRINSIC_SIGS } from "./sigs.js";

/** checkExpr's optional chains, defaults, strings, regexes and arrays
 * (optChain … arrayGet). */
export function checkChainStringExprs(cx: CheckCx, e: IrExpr): void {
  const { functions, unions, undefSlots, err, expectType, activeChains, checkExpr } = cx;
  switch (e.kind) {
      case "optChain": {
        checkExpr(e.receiver);
        // An island-handle chain (`x?.y` on 'any'): the nullish test is a
        // runtime ask of the engine value; the body is the plain island
        // operation over the bound handle, and both body and result stay
        // jsval (the unit path is the engine's undefined).
        if (e.receiver.type.kind === "jsval") {
          if (activeChains.has(e.id)) err(`optChain id "${e.id}" shadows an active chain`, e.loc);
          activeChains.set(e.id, JSVAL);
          checkExpr(e.body);
          activeChains.delete(e.id);
          if (e.body.type.kind !== "jsval") {
            err(`jsval optChain with ${e.body.type.kind} body`, e.loc);
          }
          if (e.type.kind !== "jsval") {
            err(`jsval optChain must be jsval, got ${e.type.kind}`, e.loc);
          }
          break;
        }
        // A dyn (dyn) chain (`rawName?.match(re)` on a JSON.parse result):
        // the nullish test reads the node's kind tag; the body is the
        // validated dynamic dispatch, its result converted back into the
        // dyn (dynFrom) — so body and result are dyn, or void for
        // statement-position chains.
        if (e.receiver.type.kind === "dyn") {
          if (activeChains.has(e.id)) err(`optChain id "${e.id}" shadows an active chain`, e.loc);
          activeChains.set(e.id, DYN);
          checkExpr(e.body);
          activeChains.delete(e.id);
          if (e.body.type.kind !== "dyn" && e.body.type.kind !== "void") {
            err(`dyn optChain with ${e.body.type.kind} body`, e.loc);
          }
          if (e.type.kind !== "dyn" && e.type.kind !== "void") {
            err(`dyn optChain must be dyn or void, got ${e.type.kind}`, e.loc);
          }
          if (e.type.kind === "void" && e.body.type.kind !== "void") {
            err(`void dyn optChain with ${e.body.type.kind} body`, e.loc);
          }
          break;
        }
        if (e.receiver.type.kind !== "union") {
          err(`optChain receiver must be a union, got ${e.receiver.type.kind}`, e.loc);
          break;
        }
        const def = unions.get(e.receiver.type.unionId);
        if (!def) {
          err(`optChain receiver references unknown union ${e.receiver.type.unionId}`, e.loc);
          break;
        }
        const rest = def.arms.filter((a) => !isUnitType(a));
        if (rest.length === 0 || rest.length === def.arms.length) {
          err("optChain receiver must have unit arms and a non-unit arm", e.loc);
          break;
        }
        if (activeChains.has(e.id)) err(`optChain id "${e.id}" shadows an active chain`, e.loc);
        // One non-unit arm binds as that arm; several bind as the whole
        // union (the guard proved its unit arms away).
        activeChains.set(e.id, rest.length === 1 ? rest[0]! : e.receiver.type);
        checkExpr(e.body);
        activeChains.delete(e.id);
        if (e.type.kind === "void") {
          if (e.body.type.kind !== "void") {
            err(`void optChain with ${e.body.type.kind} body`, e.loc);
          }
          break;
        }
        expectType(e.body, e.type, "optChain body");
        // dyn results carry the unit path as the undefined dyn value; every
        // other value result needs an undefined arm to land on.
        if (e.type.kind !== "dyn") {
          const rdef = e.type.kind === "union" ? unions.get(e.type.unionId) : undefined;
          if (!rdef || !rdef.arms.some((a) => a.kind === "undefinedT")) {
            err("optChain type must be void, dyn, or an undefined-armed union", e.loc);
          }
        }
        break;
      }
      case "chainRecv": {
        const bound = activeChains.get(e.id);
        if (!bound) {
          err(`chainRecv "${e.id}" outside its optChain body`, e.loc);
          break;
        }
        expectType(e, bound, "chainRecv");
        break;
      }
      case "nullish": {
        checkExpr(e.left);
        checkExpr(e.right);
        expectType(e.right, e.type, "nullish right operand");
        // The ISLAND form: `a ?? b` over an engine value — left, right,
        // and result are all handles (the emitters' jsval nullish arm).
        if (e.left.type.kind === "jsval") {
          if (e.type.kind !== "jsval") err("jsval nullish must answer jsval", e.loc);
          break;
        }
        // The CHECKED-DYNAMIC form: the runtime kind decides (the
        // emitters' scr_dyn_is_nullish arm) — left, right, and result
        // all live in the checked-dynamic tree.
        if (e.left.type.kind === "dyn") {
          if (e.type.kind !== "dyn") err("dyn nullish must answer dyn", e.loc);
          break;
        }
        if (e.left.type.kind !== "union") {
          err(`nullish left must be a union, got ${e.left.type.kind}`, e.loc);
          break;
        }
        const def = unions.get(e.left.type.unionId);
        if (!def) {
          err(`nullish left references unknown union ${e.left.type.unionId}`, e.loc);
          break;
        }
        if (!def.arms.some(isUnitType)) {
          err("nullish left union has no unit arm (frontend must fence)", e.loc);
        }
        // Two shapes: pass-through (type === left's union) or narrowed
        // (type === the union's SINGLE non-unit arm).
        if (!typeEquals(e.type, e.left.type)) {
          const rest = def.arms.filter((a) => !isUnitType(a));
          if (rest.length !== 1 || !typeEquals(e.type, rest[0]!)) {
            err("nullish type must be the left union or its single non-unit arm", e.loc);
          }
        }
        break;
      }
      case "orDefault": {
        checkExpr(e.left);
        checkExpr(e.right);
        expectType(e.right, e.type, "orDefault right operand");
        if (e.left.type.kind !== "union") {
          err(`orDefault left must be a union, got ${e.left.type.kind}`, e.loc);
          break;
        }
        const def = unions.get(e.left.type.unionId);
        if (!def) {
          err(`orDefault left references unknown union ${e.left.type.unionId}`, e.loc);
          break;
        }
        // Retagged shape: the truthy side is a call to the named helper, so
        // the arm count is free and the type rule is the helper's signature.
        if (e.retag !== undefined) {
          const helper = functions.get(e.retag);
          if (!helper) {
            err(`orDefault retag calls undeclared function "${e.retag}"`, e.loc);
          } else if (helper.params.length !== 1 || !typeEquals(helper.params[0]!.type, e.left.type)) {
            err(`orDefault retag ${e.retag} must take exactly the left union`, e.loc);
          } else if (!typeEquals(callSiteReturnType(helper), e.type)) {
            err(`orDefault retag ${e.retag} must return the node's type`, e.loc);
          }
          break;
        }
        // A bool arm the frontend proved only ever false (`falseArm`: every
        // contributor is a `c && X` form) is falsy like a unit arm: the
        // node's type is the one other arm. Without the flag a bool arm
        // counts, so the node is rejected.
        const rest0 = def.arms.filter((a) => !isUnitType(a));
        const rest = e.falseArm === true ? rest0.filter((a) => a.kind !== "bool") : rest0;
        if (e.falseArm === true && !rest0.some((a) => a.kind === "bool")) {
          err("orDefault falseArm set on a left union with no bool arm", e.loc);
        }
        if (rest.length !== 1 || !typeEquals(e.type, rest[0]!)) {
          err("orDefault type must be the left union's single non-unit arm", e.loc);
        }
        break;
      }
      case "toString":
        checkExpr(e.operand);
        if (e.operand.type.kind === "union") {
          // Union operands dispatch through the per-union ToString helper;
          // every arm needs a text (unit/string/f64/bool, plus the Buffer
          // arm whose toString IS the utf8 decode — the frontend fences
          // unions with other ref arms, where JS prints "[object Object]").
          const def = unions.get(e.operand.type.unionId);
          if (!def) {
            err(`toString of unknown union ${e.operand.type.unionId}`, e.loc);
          } else if (
            !def.arms.every(
              (a) =>
                a.kind === "undefinedT" || a.kind === "nullT" ||
                a.kind === "string" || a.kind === "f64" || a.kind === "bool" || a.kind === "bigint" ||
                (a.kind === "bytes" && a.elem === "u8"),
            )
          ) {
            err("toString union operand has a non-stringable arm (frontend must fence)", e.loc);
          }
        } else if (
          e.operand.type.kind !== "f64" &&
          e.operand.type.kind !== "bool" &&
          e.operand.type.kind !== "bigint" &&
          // Unit U: String(s) over a string slot that may hold undefined.
          !(undefSlots && e.operand.type.kind === "string") &&
          e.operand.type.kind !== "caught" &&
          e.operand.type.kind !== "dyn" &&
          // Plain data records print Object.prototype.toString's constant
          // (tuples and toString-field shapes are fenced in the frontend).
          e.operand.type.kind !== "record"
        ) {
          err(`toString operand must be f64|bool|caught|dyn|record, got ${e.operand.type.kind}`, e.loc);
        }
        if (e.type.kind !== "string") err("toString must be string", e.loc);
        break;
      case "strIntrinsic": {
        checkExpr(e.receiver);
        expectType(e.receiver, STRING, `strIntrinsic ${e.method} receiver`);
        const sig = STR_INTRINSIC_SIGS[e.method];
        if (e.args.length < sig.minArgs || e.args.length > sig.argTypes.length) {
          const want =
            sig.minArgs === sig.argTypes.length
              ? `${sig.argTypes.length}`
              : `${sig.minArgs}-${sig.argTypes.length}`;
          err(`strIntrinsic ${e.method}: ${e.args.length} args, expected ${want}`, e.loc);
        }
        e.args.forEach((a, i) => {
          checkExpr(a);
          const want = sig.argTypes[i];
          if (want) expectType(a, want, `strIntrinsic ${e.method} arg ${i}`);
        });
        if (!typeEquals(e.type, sig.result)) {
          err(`strIntrinsic ${e.method} must be ${sig.result.kind}, got ${e.type.kind}`, e.loc);
        }
        break;
      }
      case "regexLit": {
        if (e.type.kind !== "regex") err("regexLit must be regex-typed", e.loc);
        if (!/^[gimsuy]*$/.test(e.flags)) {
          err(`regexLit flags "${e.flags}" outside the supported alphabet (gimsuy)`, e.loc);
        }
        if (new Set(e.flags).size !== e.flags.length) {
          err(`regexLit flags "${e.flags}" contain a duplicate`, e.loc);
        }
        break;
      }
      case "tplStringsDyn": {
        if (e.type.kind !== "dyn") err("tplStringsDyn must be dyn-typed", e.loc);
        if (e.key === "") err("tplStringsDyn key must be non-empty", e.loc);
        if (e.raw.length !== e.cooked.length) err("tplStringsDyn raw/cooked length mismatch", e.loc);
        break;
      }
      case "templateStrings": {
        if (e.type.kind !== "array" || e.type.elem.kind !== "string") {
          err("templateStrings must be string[]-typed", e.loc);
        }
        if (e.key === "") err("templateStrings key must be non-empty", e.loc);
        break;
      }
      case "regexIntrinsic": {
        checkExpr(e.receiver);
        const sig = REGEX_INTRINSIC_SIGS[e.method];
        expectType(e.receiver, sig.receiver, `regexIntrinsic ${e.method} receiver`);
        if (e.args.length !== sig.argTypes.length) {
          err(`regexIntrinsic ${e.method}: ${e.args.length} args, expected ${sig.argTypes.length}`, e.loc);
        }
        e.args.forEach((a, i) => {
          checkExpr(a);
          const want = sig.argTypes[i];
          if (want) expectType(a, want, `regexIntrinsic ${e.method} arg ${i}`);
        });
        if (e.method === "match" || e.method === "matchInto" || e.method === "exec" || e.method === "execInto") {
          // The `string[] | null` union (program-dependent id) — checked
          // by arms, like the libCall case checks process.envGet.
          const def = e.type.kind === "union" ? unions.get(e.type.unionId) : undefined;
          const ok =
            def &&
            def.arms.length === 2 &&
            def.arms.some((a) => a.kind === "array" && a.elem.kind === "string") &&
            def.arms.some((a) => a.kind === "nullT");
          if (!ok) err("regexIntrinsic match must be the string[] | null union", e.loc);
          break;
        }
        if (!typeEquals(e.type, sig.result)) {
          err(`regexIntrinsic ${e.method} must be ${sig.result.kind}, got ${e.type.kind}`, e.loc);
        }
        break;
      }
      case "arrayLit": {
        if (e.type.kind !== "array") {
          err(`arrayLit must be array-typed, got ${e.type.kind}`, e.loc);
          break;
        }
        const elem = e.type.elem;
        const spreadSet = new Set(e.spreads ?? []);
        for (const i of spreadSet) {
          if (!Number.isInteger(i) || i < 0 || i >= e.elems.length) {
            err(`arrayLit spread index ${i} out of range`, e.loc);
          }
        }
        if (e.holesAt !== undefined) {
          const problem = e.holes !== true ? "holesAt without holes" : litHolesProblem(e.holesAt, e.elems.length - e.holesAt.length, undefSlots);
          if (problem !== null) err(`arrayLit: ${problem}`, e.loc);
        }
        e.elems.forEach((el, i) => {
          checkExpr(el);
          // Spread positions hold a same-typed ARRAY (copied element-wise);
          // plain positions hold one element.
          expectType(el, spreadSet.has(i) ? e.type : elem, `arrayLit element ${i}`);
        });
        break;
      }
      case "arrayNewLen": {
        // Mapper-less Array.from({length: n}): absent-slot fill exists
        // only for refcounted element kinds (frontend fences scalars).
        if (e.type.kind !== "array") {
          err(`arrayNewLen must be array-typed, got ${e.type.kind}`, e.loc);
          break;
        }
        if (!isRefCounted(e.type.elem)) {
          err(`arrayNewLen with non-refcounted ${e.type.elem.kind} elements (no absent value)`, e.loc);
        }
        checkExpr(e.length);
        expectType(e.length, F64, "arrayNewLen length");
        break;
      }
      case "arrayGet": {
        checkExpr(e.arr);
        checkExpr(e.index);
        expectType(e.index, F64, "arrayGet index");
        if (e.arr.type.kind !== "array") {
          err(`arrayGet on non-array ${e.arr.type.kind}`, e.loc);
        } else if (!typeEquals(e.type, e.arr.type.elem)) {
          err(`arrayGet result ${e.type.kind} != element ${e.arr.type.elem.kind}`, e.loc);
        }
        break;
      }
  }
}
