/* lowerObjectStaticCall: the Object.* static calls. Each member's lowering
 * lives in a sibling: object-static-is.ts, object-static-create.ts,
 * object-static-assign.ts, object-static-define.ts (defineProperties) and
 * object-static-keys.ts (keys/values/entries); their shared helpers are in
 * object-static-helpers.ts. */
import { lowerObjectIntegrity } from "../lower-integrity.js";
import { lowerArrayExtrasDefine } from "../array-extras/define.js";
import { lowerRecordAttrsDefine } from "../record-attrs/define.js";
import * as ts from "../../ts7/adapter.js";
import { lowerObjModelStatic } from "../objmodel/statics.js";
import type { Lowerer } from "../lowerer.js";
import type { IrExpr } from "../../../ir/nodes.js";
import { lowerHasOwnCall } from "./has-own.js";
import { lowerObjectIs } from "./object-static-is.js";
import { lowerObjectCreate } from "./object-static-create.js";
import { lowerObjectAssign } from "./object-static-assign.js";
import { lowerObjectDefineProperties } from "./object-static-define.js";
import { lowerObjectKeysValuesEntries } from "./object-static-keys.js";

  export function lowerObjectStaticCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken || access.questionDotToken) return null;
    if (!L.isStdlibGlobal(access.expression, "Object")) return null;
    return lowerObjectStaticMember(L, call, access.name.text);
  }

  /** A call of the static `Object.<member>`, however its callee spells it
   * (static-alias.ts calls it through a constant). Null: no lowering. */
  export function lowerObjectStaticMember(L: Lowerer, call: ts.CallExpression, member: string): IrExpr | null {
    {
      // Units U3 + U4: the object model over a dynamic operand.
      const om = lowerObjModelStatic(L, call, member);
      if (om !== null) return om;
    }
    {
      // SEMANTICS.md S156: the integrity statics over a typed operand.
      const ti = lowerObjectIntegrity(L, call, member);
      if (ti !== null) return ti;
    }
    {
      // Object.defineProperty onto an array or tuple (array-extras/).
      const xd = lowerArrayExtrasDefine(L, call, member);
      if (xd !== null) return xd;
    }
    {
      // Object.defineProperty onto an index-signature record (record-attrs/).
      const rd = lowerRecordAttrsDefine(L, call, member);
      if (rd !== null) return rd;
    }
    // Object.is — the spec's SameValue (object-static-is.ts).
    if (member === "is") return lowerObjectIs(L, call);
    // Object.create — the null-prototype dictionary (object-static-create.ts).
    if (member === "create") return lowerObjectCreate(L, call);
    // Object.assign (object-static-assign.ts).
    if (member === "assign") return lowerObjectAssign(L, call);
    // Object.defineProperties over a checked-dynamic target
    // (object-static-define.ts).
    if (member === "defineProperties" && call.arguments.length === 2 &&
        !call.arguments.some((a) => ts.isSpreadElement(a))) {
      return lowerObjectDefineProperties(L, call);
    }
    // `Object.hasOwn(r, k)` over a RECORD receiver: a record's own-key set
    // is its declared field list, so membership is a compare chain against
    // the field names (interned per shape). Undefined-armed (optional)
    // fields answer by their runtime tag — the explicit-undefined-is-absent
    // stance: an omitted optional field holds the undefined arm and reads
    // as NOT own, exactly Node's absent key (an EXPLICIT `k: undefined`
    // diverges — documented next to the child-env/JSON rule). Tuple,
    // index-signature (overflow membership lives in the runtime map), and
    // accessor-carrying shapes keep the SC2020 fence; non-record receivers
    // do too.
    if (member === "hasOwn" && call.arguments.length === 2 && !call.arguments.some((a) => ts.isSpreadElement(a))) {
      return lowerHasOwnCall(L, call, call.arguments[0]!, call.arguments[1]!);
    }
    if (member !== "keys" && member !== "values" && member !== "entries") return null;
    return lowerObjectKeysValuesEntries(L, call, member);
  }
