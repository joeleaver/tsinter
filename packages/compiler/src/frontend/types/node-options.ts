/* Node's option-bag records (and the child-process / FileHandle result
 * literals): recognized by declaration, with the slot type each member
 * maps to. */
import * as ts from "../ts7/adapter.js";
import { type IrType, arrayOf, bytesOf, DYN, F64, NULL_T, STRING, typeKey, UNDEFINED_T } from "../../ir/nodes.js";
import type { TypeMapperCtx } from "./mapper-ctx.js";
import { isDeclaredInAmbientModule } from "./provenance.js";
import { isArrayLikeMemberType } from "./array-like.js";
import { instanceTypeOf } from "./generic-forms.js";

/** The Node OPTION RECORDS: @types/node (or shipped-fallback) interfaces
 * that are pure input option bags — the program builds them (literals,
 * spreads, typed consts and parameters) and only a lowered call of the
 * module reads them; no Node API hands one back. Such an interface maps
 * as an ordinary structural record (the .d.ts provenance fence does not
 * apply), and so does any shape whose members come from one (`{
 * ...options, encoding: "utf8" }`, `Omit<ExecFileOptions, "shell">`).
 * Members whose declared type has no data representation get a slot
 * type from NODE_OPTION_MEMBER_SLOTS; the call lowerings read every
 * member at run time and fence the ones they do not implement by name
 * when present (lowering/child-options/). Keyed by ambient module. */
const NODE_OPTION_RECORDS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  [
    "child_process",
    new Set([
      "ProcessEnvOptions",
      "CommonOptions",
      "MessagingOptions",
      "CommonSpawnOptions",
      "SpawnOptions",
      "SpawnOptionsWithoutStdio",
      "SpawnOptionsWithStdioTuple",
      "SpawnSyncOptions",
      "SpawnSyncOptionsWithStringEncoding",
      "SpawnSyncOptionsWithBufferEncoding",
      "ExecOptions",
      "ExecOptionsWithStringEncoding",
      "ExecOptionsWithBufferEncoding",
      "ExecFileOptions",
      "ExecFileOptionsWithStringEncoding",
      "ExecFileOptionsWithBufferEncoding",
      "ExecFileOptionsWithOtherEncoding",
      "CommonExecOptions",
      "ExecSyncOptions",
      "ExecSyncOptionsWithStringEncoding",
      "ExecSyncOptionsWithBufferEncoding",
      "ExecFileSyncOptions",
      "ExecFileSyncOptionsWithStringEncoding",
      "ExecFileSyncOptionsWithBufferEncoding",
      "ForkOptions",
    ]),
  ],
  // events.Abortable: the `signal` member's base (ExecFileOptions,
  // MessagingOptions and ForkOptions extend it).
  ["events", new Set(["Abortable"])],
  // fs/promises FileHandle.read's settled value (lower-filehandle.ts).
  ["fs/promises", new Set(["FileReadResult"])],
]);

/** True when `d` is an interface declaration (or a member of one) listed
 * in NODE_OPTION_RECORDS, from a standard-library file. */
function isNodeOptionRecordDecl(d: ts.Node, ctx: TypeMapperCtx): boolean {
  const iface = ts.isInterfaceDeclaration(d) ? d : d.parent !== undefined && ts.isInterfaceDeclaration(d.parent) ? d.parent : null;
  if (iface === null || !ctx.isStdlibFile(iface.getSourceFile())) return false;
  for (const [mod, names] of NODE_OPTION_RECORDS) {
    if (names.has(iface.name.text) && isDeclaredInAmbientModule(iface, mod)) return true;
  }
  return false;
}

/** The option-record type itself: an interface reference listed in
 * NODE_OPTION_RECORDS (every declaration of the symbol is one). */
export function isNodeOptionRecordType(t: ts.Type, ctx: TypeMapperCtx): boolean {
  const sym = t.getSymbol();
  if (sym === undefined) return false;
  const decls = ctx.checker.declarationsOf(sym);
  return decls.length > 0 && decls.every((d) => isNodeOptionRecordDecl(d, ctx) || isChildResultLiteral(d, ctx) || isFhWriteResultLiteral(d, ctx));
}

/** The promisified exec family's settled value as @types/node spells it:
 * the type literal `{ stdout: ...; stderr: ... }` inside child_process's
 * `__promisify__` signatures — a data record the lowering builds. */
function isChildResultLiteral(d: ts.Node, ctx: TypeMapperCtx): boolean {
  if (d.kind !== ts.SyntaxKind.TypeLiteral || !ctx.isStdlibFile(d.getSourceFile())) return false;
  const members = (d as ts.TypeLiteralNode).members;
  return (
    members.length === 2 &&
    members.every((m) => ts.isPropertySignature(m) && ts.isIdentifier(m.name) && (m.name.text === "stdout" || m.name.text === "stderr")) &&
    isDeclaredInAmbientModule(d as ts.Declaration, "child_process")
  );
}

/** FileHandle.write's settled value as @types/node spells it: the type
 * literal `{ bytesWritten: number; buffer: ... }` inside fs/promises — a
 * data record the lowering builds (lower-filehandle.ts). */
function isFhWriteResultLiteral(d: ts.Node, ctx: TypeMapperCtx): boolean {
  if (d.kind !== ts.SyntaxKind.TypeLiteral || !ctx.isStdlibFile(d.getSourceFile())) return false;
  const members = (d as ts.TypeLiteralNode).members;
  return (
    members.length === 2 &&
    members.every((m) => ts.isPropertySignature(m) && ts.isIdentifier(m.name) && (m.name.text === "bytesWritten" || m.name.text === "buffer")) &&
    isDeclaredInAmbientModule(d as ts.Declaration, "fs/promises")
  );
}

/** A member every declaration of which sits in a Node option record. */
export function isNodeOptionMember(p: ts.Symbol, ctx: TypeMapperCtx): boolean {
  const decls = ctx.checker.declarationsOf(p);
  return decls.length > 0 && decls.every((d) => isNodeOptionRecordDecl(d, ctx));
}

/** Slot types for option-record members whose declared types have no data
 * representation: `signal` (an AbortSignal — an engine handle, which as a
 * record field would absorb the whole record into the engine) holds a
 * dynamic value, `stdio` (StdioOptions admits Stream objects) holds the
 * string or array-of-(string | number | null | undefined) data forms,
 * and `input` (string | ArrayBufferView) holds a string or a Uint8Array.
 * A value outside the slot (a Stream in a stdio tuple) is refused where
 * it is written. */
export function nodeOptionMemberSlot(name: string, ctx: TypeMapperCtx): IrType | null {
  const union = (arms: IrType[]): IrType => {
    const sorted = [...arms].sort((a, b) => (typeKey(a) < typeKey(b) ? -1 : 1));
    return { kind: "union", unionId: ctx.unions.intern(sorted) };
  };
  switch (name) {
    case "signal":
      return DYN;
    case "stdio":
      return union([STRING, arrayOf(union([STRING, F64, NULL_T, UNDEFINED_T])), UNDEFINED_T]);
    case "input":
      return union([STRING, bytesOf("u8"), UNDEFINED_T]);
    default:
      return null;
  }
}

/** A record field, index-signature value or tuple element typed exactly
 * `unknown` or `object` on the one-world lanes: the slot keeps the
 * checked-dynamic slot type (DYN) — the shape needs a slot, and DYN and
 * jsval are one runtime value (the same \$dyn reference, shared: storing a
 * dynamic value there copies nothing). `any` members keep unit H's
 * absorb (the whole composite is the island value). A member typed the
 * standard library's `ArrayLike<T>` (optional, or with a null arm) keeps
 * the same slot (array-like.ts). Inside a generic instance the
 * member's type is the bound one (instanceTypeOf): `{ a: T }` with
 * T = unknown is the record its caller passes. */
export function slotOfMember<T extends IrType | null>(declaredTs: ts.Type, mapped: T, ctx: TypeMapperCtx): T | IrType {
  if (ctx.sharedDynamic !== true || mapped === null || mapped.kind !== "jsval") return mapped;
  const memberTs = instanceTypeOf(declaredTs, ctx);
  if ((memberTs.flags & (ts.TypeFlags.Unknown | ts.TypeFlags.NonPrimitive)) !== 0) return DYN;
  if (isArrayLikeMemberType(memberTs, ctx)) return DYN;
  return mapped;
}
