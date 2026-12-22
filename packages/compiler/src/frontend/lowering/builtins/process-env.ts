/* `process.env`: its reads, value types and snapshots. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import { BOOL, F64, IrExpr, IrFunction, IrStmt, IrType, STRING, SrcLoc, arrayOf, typeEquals } from "../../../ir/nodes.js";

/** True iff `node` is THE ambient `process.env` object itself (the
   * receiver of an env read). */
  export function isProcessEnv(L: Lowerer, node: ts.Expression): boolean {
    return ts.isPropertyAccessExpression(node) && L.stdlibGlobalMember(node, "process") === "env";
  }

/** The interned `string | undefined` union — the type every env read
   * produces (withUndefinedArm interns [string, undefined] in canonical
   * order, so the string arm's tag is 0 and the undefined arm's is 1,
   * program-wide). */
  export function envValueType(L: Lowerer): IrType {
    return L.withUndefinedArm(STRING);
  }

/** `process.env.NAME` → the process.envGet intrinsic with a literal key
   * (the element form lands in lowerElementAccess). getenv(3) at runtime:
   * present wraps the string arm, absent yields the interned
   * undefined-arm instance. Null for non-env receivers. */
  export function lowerProcessEnvGet(L: Lowerer, expr: ts.PropertyAccessExpression): IrExpr | null {
    if (expr.questionDotToken) return null;
    if (!L.isProcessEnv(expr.expression)) return null;
    const loc = locOf(expr);
    const key: IrExpr = { kind: "strLit", value: expr.name.text, type: STRING, loc: locOf(expr.name) };
    return { kind: "libCall", fn: "process.envGet", args: [key], type: L.envValueType(), loc };
  }

/** A key asked of `process.env`'s snapshot record (run-time `in`, own-key
   * tests), as the name the environment holds it under (GH #867); any other
   * receiver's key unchanged. */
  export function envNameOf(L: Lowerer, receiver: ts.Expression, key: IrExpr): IrExpr {
    if (!L.isProcessEnv(receiver)) return key;
    return { kind: "libCall", fn: "process.envName", args: [key], type: STRING, loc: key.loc };
  }

/** In a module that never writes the environment, puts each envName's own
   * argument back in its place: there is nothing to convert, and the module
   * is the one it was without the node. */
  export function dropUnwrittenEnvNames(functions: IrFunction[]): void {
    let written = false;
    const uses: { holder: Record<string, unknown>; key: string }[] = [];
    const visit = (holder: Record<string, unknown>): void => {
      for (const [key, v] of Object.entries(holder)) {
        if (v === null || typeof v !== "object") continue;
        const node = v as Record<string, unknown>;
        if (node["kind"] === "libCall") {
          const fn = node["fn"];
          if (fn === "process.envSet" || fn === "process.envUnset") written = true;
          if (fn === "process.envName") uses.push({ holder, key });
        }
        visit(node);
      }
    };
    for (const f of functions) visit(f as unknown as Record<string, unknown>);
    if (written) return;
    for (const { holder, key } of uses) holder[key] = (holder[key] as { args: IrExpr[] }).args[0];
  }

/** The interned `%env.snapshot` helper behind `process.env` as a VALUE: a
   * fresh `{ [k: string]: string | undefined }` record built over environ —
   * envPairs hands the [k0, v0, k1, v1, ...] strings in environ order and
   * the helper keyed-writes each pair into the record's overflow map (JS
   * own-key order follows insertion, exactly Node's Object.keys order over
   * process.env). The target shape must be a pure index-signature record
   * whose value slot is the `string | undefined` union (what ProcessEnv
   * maps to); anything else answers null and the caller keeps its fence. */
  export function envSnapshotHelper(L: Lowerer, shapeId: string, loc: SrcLoc): string | null {
    const shape = L.shapes.get(shapeId);
    if (!shape || shape.tuple || shape.fields.length > 0 || !shape.indexValue) return null;
    const iv = shape.indexValue;
    if (!typeEquals(iv, L.envValueType())) return null;
    if (iv.kind !== "union") return null;
    const strTag = L.armTag(iv.unionId, STRING);
    if (strTag < 0) return null;
    const key = `env.snapshot:${shapeId}`;
    const existing = L.widthHelpers.get(key);
    if (existing) return existing;
    const name = `%env.snapshot.${L.widthHelpers.size}`;
    L.widthHelpers.set(key, name);
    const recT: IrType = { kind: "record", shapeId };
    const pairsT = arrayOf(STRING);
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
    const pairAt = (offset: number): IrExpr => ({
      kind: "arrayGet",
      arr: ref("ps.0", pairsT),
      index:
        offset === 0
          ? ref("i.0", F64)
          : { kind: "bin", op: "+", left: ref("i.0", F64), right: num(offset), type: F64, loc },
      type: STRING,
      loc,
    });
    const body: IrStmt[] = [
      {
        kind: "varDecl",
        localId: "ps.0",
        init: { kind: "libCall", fn: "process.envPairs", args: [], type: pairsT, loc },
        loc,
      },
      {
        kind: "varDecl",
        localId: "out.0",
        init: { kind: "recordLit", fields: [], type: recT, loc },
        loc,
      },
      {
        kind: "for",
        init: { kind: "varDecl", localId: "i.0", init: num(0), loc },
        cond: {
          kind: "bin",
          op: "<",
          left: ref("i.0", F64),
          right: { kind: "arrIntrinsic", method: "length", receiver: ref("ps.0", pairsT), args: [], type: F64, loc },
          type: BOOL,
          loc,
        },
        update: {
          kind: "assign",
          localId: "i.0",
          value: { kind: "bin", op: "+", left: ref("i.0", F64), right: num(2), type: F64, loc },
          loc,
        },
        body: [
          {
            kind: "recordKeySet",
            obj: ref("out.0", recT),
            shapeId,
            key: pairAt(0),
            value: { kind: "unionWrap", unionId: iv.unionId, tag: strTag, value: pairAt(1), type: iv, loc },
            loc,
          },
        ],
        loc,
      },
      { kind: "return", value: ref("out.0", recT), loc },
    ];
    L.liftedFns.push({
      name,
      params: [],
      returnType: recT,
      locals: [
        { id: "ps.0", name: "ps", type: pairsT, mutable: false },
        { id: "out.0", name: "out", type: recT, mutable: false },
        { id: "i.0", name: "i", type: F64, mutable: true },
      ],
      body,
      loc,
    });
    return name;
  }
