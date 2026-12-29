/* checkExpr segment: literals, locals and operators. */
import {
  type IrExpr,
  type IrStmt,
  type IrType,
  BOOL,
  DYN_HANDLE_KINDS,
  isUnitType,
  REF_TRUTHY_KINDS,
  STRING,
  typeEquals,
} from "../nodes.js";
import type { CheckCx } from "./context.js";
import { seqIfOk } from "./module.js";

/** checkExpr's literals, locals and operators (numLit … ternary). */
export function checkOperatorExprs(cx: CheckCx, e: IrExpr): void {
  const {
    classes,
    unions,
    globals,
    undefSlots,
    locals,
    err,
    expectType,
    checkTruthyUnion,
    checkExpr,
    checkStmt,
  } = cx;
  switch (e.kind) {
      case "present":
        checkExpr(e.value);
        expectType(e.value, e.type, "present value");
        return;
      case "numLit":
        // ±Infinity and NaN are real literals (the globals
        // `Infinity`/`NaN`, Number constants) — both backends spell them
        // (INFINITY/NAN macros in C, bit-encoded f64 in LLVM).
        // procStream is the ONE non-f64 numLit: process.stdout/stderr as
        // first-class values mint the stream's fd (1/2) as the scalar —
        // the prefixStream idiom.
        if (e.type.kind !== "f64" && !(e.type.kind === "procStream" && (e.value === 1 || e.value === 2))) {
          err("numLit must be f64", e.loc);
        }
        break;
      case "strLit":
        if (e.type.kind !== "string") err("strLit must be string", e.loc);
        break;
      case "boolLit":
        if (e.type.kind !== "bool") err("boolLit must be bool", e.loc);
        break;
      case "unitLit":
        // Reachable only for a unitLit OUTSIDE a unionWrap (the wrap case
        // validates its unit value inline) — unit types have no standalone
        // runtime value, so a bare one is frontend breakage.
        err(`bare unitLit '${e.unit}' outside a unionWrap`, e.loc);
        break;
      case "slotUndef": {
        // Unit U: only in undefSlots modules (the WasmGC lanes), and only
        // for a kind with a representable undefined — never a unit,
        // void, or a dynamic kind (those carry their own undefined).
        const k = e.type.kind;
        if (!undefSlots) err("slotUndef outside an undefSlots module", e.loc);
        if (isUnitType(e.type) || k === "void" || k === "dyn" || k === "jsval" || k === "caught") {
          err(`slotUndef of '${k}' (no plain-slot undefined)`, e.loc);
        }
        break;
      }
      case "arrHasUndef":
        checkExpr(e.arr);
        if (!undefSlots) err("arrHasUndef outside an undefSlots module", e.loc);
        if (e.arr.type.kind !== "array") err(`arrHasUndef of a non-array '${e.arr.type.kind}'`, e.loc);
        if (e.type.kind !== "bool") err("arrHasUndef must be bool", e.loc);
        break;
      case "isUndef": {
        checkExpr(e.operand);
        const k = e.operand.type.kind;
        if (!undefSlots) err("isUndef outside an undefSlots module", e.loc);
        if (isUnitType(e.operand.type) || k === "void" || k === "dyn" || k === "jsval" || k === "caught") {
          err(`isUndef of '${k}' (no plain-slot undefined)`, e.loc);
        }
        if (e.type.kind !== "bool") err("isUndef must be bool", e.loc);
        break;
      }
      case "varRef": {
        const binding = locals.get(e.localId) ?? globals.get(e.localId);
        if (!binding) err(`varRef to undeclared local/global "${e.localId}"`, e.loc);
        else if (!typeEquals(binding.type, e.type)) {
          err(`varRef "${e.localId}" type ${e.type.kind} != binding ${binding.type.kind}`, e.loc);
        }
        break;
      }
      case "bin": {
        checkExpr(e.left);
        checkExpr(e.right);
        const isEq = e.op === "===" || e.op === "!==";
        if (isEq && e.left.type.kind === "func") {
          // Function identity tolerates DIFFERING static signatures (the
          // compare is pointer equality; tsc gates the overlap).
          if (e.right.type.kind !== "func") {
            err(`bin ${e.op} on functions: right operand is ${e.right.type.kind}`, e.loc);
          }
        } else if (isEq && e.left.type.kind === "classval") {
          // Class identity tolerates DIFFERING static classes like
          // function identity does signatures: one immortal object per
          // class, one pointer compare (tsc gates the overlap).
          if (e.right.type.kind !== "classval") {
            err(`bin ${e.op} on class values: right operand is ${e.right.type.kind}`, e.loc);
          }
        } else if (
          isEq &&
          (e.left.type.kind === "array" ||
            e.left.type.kind === "map" ||
            e.left.type.kind === "set" ||
            e.left.type.kind === "object" ||
            e.left.type.kind === "record" ||
            // Symbol identity IS pointer identity (the frontend's rule).
            e.left.type.kind === "symbol" ||
            e.left.type.kind === "bytes" ||
            e.left.type.kind === "arraybuffer" ||
            e.left.type.kind === "promise" ||
            // RegExps (the WasmGC lanes: every evaluation a fresh value).
            e.left.type.kind === "regex" ||
            // Runtime handles are objects to === (one handle per socket/
            // request — pointer identity is JS's object equality).
            DYN_HANDLE_KINDS.has(e.left.type.kind))
        ) {
          // Reference identity: both operands must be the same ref type.
          if (!typeEquals(e.left.type, e.right.type)) {
            err(`bin ${e.op} on references: operand types differ`, e.loc);
          }
        } else if (isEq && e.left.type.kind === "bool") {
          // bool === bool: a plain value compare.
          expectType(e.right, { kind: "bool" }, `bin ${e.op} right`);
        } else {
          expectType(e.left, { kind: "f64" }, `bin ${e.op} left`);
          expectType(e.right, { kind: "f64" }, `bin ${e.op} right`);
        }
        const isCompare = ["<", "<=", ">", ">=", "===", "!=="].includes(e.op);
        if (!typeEquals(e.type, isCompare ? BOOL : { kind: "f64" })) {
          err(`bin ${e.op} result must be ${isCompare ? "bool" : "f64"}`, e.loc);
        }
        break;
      }
      case "unary":
        checkExpr(e.operand);
        if (e.op === "-" || e.op === "~") {
          expectType(e.operand, { kind: "f64" }, `unary ${e.op}`);
          if (e.type.kind !== "f64") err(`unary ${e.op} must be f64`, e.loc);
        } else {
          expectType(e.operand, BOOL, "unary !");
          if (e.type.kind !== "bool") err("unary ! must be bool", e.loc);
        }
        break;
      case "incDec": {
        // Expression-position ++/--: an f64 local or module global,
        // mutable, read-and-written in place.
        const binding = locals.get(e.localId) ?? globals.get(e.localId);
        if (!binding) err(`incDec of undeclared local/global "${e.localId}"`, e.loc);
        else {
          if (!binding.mutable && locals.has(e.localId)) {
            err(`incDec of immutable local "${binding.name}"`, e.loc);
          }
          if (binding.type.kind !== "f64") {
            err(`incDec of non-f64 binding "${binding.name}" (${binding.type.kind})`, e.loc);
          }
        }
        if (e.type.kind !== "f64") err("incDec must be f64", e.loc);
        break;
      }
      case "fieldIncDec": {
        // Expression-position ++/-- over a class field: an f64 field, or a
        // dyn field with fieldDyn set (validated numeric read-modify-write).
        checkExpr(e.obj);
        const cls = classes.get(e.className);
        const field = cls?.fields.find((f) => f.name === e.field);
        if (!cls) err(`fieldIncDec on undeclared class "${e.className}"`, e.loc);
        else if (!field) err(`class ${e.className} has no field "${e.field}"`, e.loc);
        else {
          expectType(e.obj, { kind: "object", className: e.className }, "fieldIncDec receiver");
          if (e.fieldDyn ? field.type.kind !== "dyn" && field.type.kind !== "jsval" : field.type.kind !== "f64") {
            err(`fieldIncDec ${e.className}.${e.field} field/flag mismatch (${field.type.kind})`, e.loc);
          }
        }
        if (e.type.kind !== "f64") err("fieldIncDec must be f64", e.loc);
        break;
      }
      case "assignExpr": {
        // Expression-position `x = e`: a mutable local or module global,
        // written with a value of its own type; the expression yields it.
        checkExpr(e.value);
        const binding = locals.get(e.localId) ?? globals.get(e.localId);
        if (!binding) err(`assignExpr to undeclared local/global "${e.localId}"`, e.loc);
        else {
          if (!binding.mutable && locals.has(e.localId)) {
            err(`assignExpr to immutable local "${binding.name}"`, e.loc);
          }
          if (!typeEquals(binding.type, e.type)) {
            err(`assignExpr type must match binding "${binding.name}" (${binding.type.kind} vs ${e.type.kind})`, e.loc);
          }
        }
        if (!typeEquals(e.value.type, e.type)) {
          err(`assignExpr value type must match its own type`, e.loc);
        }
        break;
      }
      case "seqExpr": {
        // Statements in an expression: straight-line writes only — no
        // control flow, no jumps (the C emission point is mid-expression).
        const allowed = new Set(["varDecl", "assign", "exprStmt", "fieldSet", "recordSet", "recordKeySet", "arraySet", "bytesSet", "block"]);
        const flat = (ss: IrStmt[]): void => {
          for (const s of ss) {
            if (s.kind === "if" && seqIfOk) {
              checkExpr(s.cond);
              flat(s.then);
              if (s.else_ !== null) flat(s.else_);
              continue;
            }
            if (!allowed.has(s.kind)) {
              err(`seqExpr statement kind "${s.kind}" is not straight-line`, s.loc);
              continue;
            }
            if (s.kind === "block") {
              flat(s.body);
              continue;
            }
            checkStmt(s);
          }
        };
        flat(e.stmts);
        checkExpr(e.result);
        if (!typeEquals(e.result.type, e.type)) err(`seqExpr type must match its result`, e.loc);
        break;
      }
      case "dynDestrCheck": {
        checkExpr(e.value);
        if (e.value.type.kind !== "dyn" && e.value.type.kind !== "jsval") err("dynDestrCheck value must be dyn or jsval", e.loc);
        if (e.type.kind !== e.value.type.kind) err("dynDestrCheck must have its value's type", e.loc);
        break;
      }
      case "dynIterN": {
        checkExpr(e.value);
        if (e.value.type.kind !== "dyn" && e.value.type.kind !== "jsval") err("dynIterN value must be dyn or jsval", e.loc);
        if (e.type.kind !== e.value.type.kind) err("dynIterN must have its value's type", e.loc);
        if (!Number.isInteger(e.count) || e.count < 0) err("dynIterN count must be a non-negative integer", e.loc);
        break;
      }
      case "toBool":
        checkExpr(e.operand);
        if (
          e.operand.type.kind !== "f64" &&
          e.operand.type.kind !== "string" &&
          e.operand.type.kind !== "union" && e.operand.type.kind !== "bigint" &&
          !REF_TRUTHY_KINDS.has(e.operand.type.kind)
        ) {
          err(`toBool operand must be f64|string|union|ref, got ${e.operand.type.kind}`, e.loc);
        }
        if (e.operand.type.kind === "union") checkTruthyUnion(e.operand.type.unionId, e.loc);
        if (e.type.kind !== "bool") err("toBool must be bool", e.loc);
        break;
      case "logical":
        checkExpr(e.left);
        checkExpr(e.right);
        if (
          e.type.kind !== "f64" && e.type.kind !== "string" && e.type.kind !== "bool" &&
          e.type.kind !== "jsval" && e.type.kind !== "union" && e.type.kind !== "dyn"
        ) {
          err(`logical ${e.op} must be f64|string|bool|jsval|union|dyn, got ${e.type.kind}`, e.loc);
        }
        if (e.type.kind === "union") checkTruthyUnion(e.type.unionId, e.loc);
        expectType(e.left, e.type, `logical ${e.op} left`);
        expectType(e.right, e.type, `logical ${e.op} right`);
        break;
      case "unionEq": {
        checkExpr(e.left);
        checkExpr(e.right);
        if (!unions.has(e.unionId)) err(`unionEq of unknown union ${e.unionId}`, e.loc);
        const ut: IrType = { kind: "union", unionId: e.unionId };
        expectType(e.left, ut, "unionEq left");
        expectType(e.right, ut, "unionEq right");
        if (e.type.kind !== "bool") err("unionEq must be bool", e.loc);
        break;
      }
      case "strConcat":
        checkExpr(e.left);
        checkExpr(e.right);
        expectType(e.left, STRING, "strConcat left");
        expectType(e.right, STRING, "strConcat right");
        if (e.type.kind !== "string") err("strConcat must be string", e.loc);
        break;
      case "strEq":
      case "strCmp":
        checkExpr(e.left);
        checkExpr(e.right);
        expectType(e.left, STRING, `${e.kind} left`);
        expectType(e.right, STRING, `${e.kind} right`);
        if (e.type.kind !== "bool") err(`${e.kind} must be bool`, e.loc);
        break;
      case "ternary":
        checkExpr(e.cond);
        checkExpr(e.then);
        checkExpr(e.else_);
        expectType(e.cond, BOOL, "ternary condition");
        expectType(e.then, e.type, "ternary then-branch");
        expectType(e.else_, e.type, "ternary else-branch");
        if (e.type.kind === "void") err("ternary must not be void", e.loc);
        break;
  }
}
