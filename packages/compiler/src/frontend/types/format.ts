/* formatIrType: an IR type written as TypeScript-like text for diagnostics,
 * with its expansion and length caps. */
import { type IrType, ITERATOR_SLOT, VOID, accessorSlotProp, bytesElemCtorName } from "../../ir/nodes.js";
import { ShapeRegistry, UnionRegistry } from "./registries.js";

/** Human-readable rendering of an IrType for diagnostics (records expand to
 * their canonical field list, unions to their arms; `checker.typeToString`
 * can't — it never sees IR types). `seen` breaks recursive shapes/unions:
 * a back-reference renders as "..." instead of expanding forever. */
/* The printer re-expands a shape at every occurrence (sibling occurrences
 * print in full: the messages read as TS spells the type), so a shape
 * reachable by many paths — a recursive group the mapper now maps whole,
 * an AST's node interfaces — would print once per path (the same
 * exponential the mapper had, `RangeError: Invalid string length`). One
 * top-level request expands at most FORMAT_EXPANSION_CAP records and
 * unions (the rest print as `…`) and its text is cut at
 * FORMAT_LENGTH_CAP; every smaller type prints exactly as before. */
const FORMAT_EXPANSION_CAP = 2000;

const FORMAT_LENGTH_CAP = 4000;

let formatDepth = 0;

let formatExpansions = 0;

export function formatIrType(t: IrType, shapes: ShapeRegistry, unions: UnionRegistry, seen: Set<string> = new Set()): string {
  if (formatDepth === 0) formatExpansions = 0;
  formatDepth++;
  try {
    const text = formatIrTypeInner(t, shapes, unions, seen);
    return formatDepth === 1 && text.length > FORMAT_LENGTH_CAP ? `${text.slice(0, FORMAT_LENGTH_CAP)}…` : text;
  } finally {
    formatDepth--;
  }
}

function formatIrTypeInner(t: IrType, shapes: ShapeRegistry, unions: UnionRegistry, seen: Set<string>): string {
  switch (t.kind) {
    case "f64":
      return "number";
    case "string":
      return "string";
    case "bool":
      return "boolean";
    case "dyn":
      return "unknown";
    case "caught":
      // What tsc calls the binding; the fence messages carry the real story.
      return "unknown";
    case "void":
      return "void";
    case "undefinedT":
      return "undefined";
    case "nullT":
      return "null";
    case "array": {
      // Union/func elements need the parens TS syntax would ("(number |
      // string)[]" — without them the [] reads as binding to the last arm).
      const elem = formatIrType(t.elem, shapes, unions, seen);
      return t.elem.kind === "union" || t.elem.kind === "func" ? `(${elem})[]` : `${elem}[]`;
    }
    case "bytes":
      // The u8 kind reads as Uint8Array (Buffer maps here too — one
      // runtime representation; the message stays honest either way).
      return bytesElemCtorName(t.elem);
    case "arraybuffer":
      return "ArrayBuffer";
    case "map":
      return `${t.weak === true ? "WeakMap" : "Map"}<${formatIrType(t.key, shapes, unions, seen)}, ${formatIrType(t.value, shapes, unions, seen)}>`;
    case "set":
      return `${t.weak === true ? "WeakSet" : "Set"}<${formatIrType(t.elem, shapes, unions, seen)}>`;
    case "func":
      // A spelled rest (restAbi, types.ts) prints its last parameter as
      // the rest it is: a typed rest's array or tuple (GH #725), or the
      // island rest's engine array (`unknown[]`/`any[]`, and a tuple rest
      // whose elements only the engine holds).
      return `(${t.params
        .map((p, i) => {
          if (t.restAbi === undefined || i !== t.params.length - 1) return formatIrType(p, shapes, unions, seen);
          return t.restAbi === "jsval" ? "...any[]" : `...${formatIrType(p, shapes, unions, seen)}`;
        })
        .join(", ")}) => ${formatIrType(t.ret, shapes, unions, seen)}`;
    case "object":
      // Runtime-provided error classes carry '%'-prefixed IR names
      // ("%Error") so user classes can never collide; diagnostics show the
      // source-level name.
      return t.className.startsWith("%") ? t.className.slice(1) : t.className;
    case "classval":
      // The static side, in TS's own spelling.
      return `typeof ${t.className.startsWith("%") ? t.className.slice(1) : t.className}`;
    case "record": {
      const shape = shapes.get(t.shapeId);
      if (!shape) return `{ /* unknown shape ${t.shapeId} */ }`;
      if (seen.has(t.shapeId)) return "..."; // the recursive knot
      if (++formatExpansions > FORMAT_EXPANSION_CAP) return "…";
      seen.add(t.shapeId);
      try {
        if (shape.tuple) {
          const byIndex = [...shape.fields].sort((a, b) => Number(a.name) - Number(b.name));
          return `[${byIndex.map((f) => formatIrType(f.type, shapes, unions, seen)).join(", ")}]`;
        }
        const members = shape.fields.filter((f) => f.added !== true).map((f) => {
          // Accessor slots print in TS's accessor spelling, not the
          // reserved '%'-field encoding.
          const slot = accessorSlotProp(f.name);
          if (slot && f.type.kind === "func") {
            return slot.kind === "get"
              ? `get ${slot.prop}(): ${formatIrType(f.type.ret, shapes, unions, seen)}`
              : `set ${slot.prop}(${formatIrType(f.type.params[0] ?? VOID, shapes, unions, seen)})`;
          }
          // An iterable record's iterator slot prints as its TS member.
          if (f.name === ITERATOR_SLOT && f.internal === true && f.type.kind === "func") {
            return `[Symbol.iterator](): ${formatIrType(f.type.ret, shapes, unions, seen)}`;
          }
          return `${f.name}: ${formatIrType(f.type, shapes, unions, seen)}`;
        });
        if (shape.indexValue) {
          members.push(`[key: string]: ${formatIrType(shape.indexValue, shapes, unions, seen)}`);
        }
        if (members.length === 0) return "{}";
        return `{ ${members.join("; ")} }`;
      } finally {
        seen.delete(t.shapeId); // sibling occurrences still expand
      }
    }
    case "union": {
      const def = unions.get(t.unionId);
      if (!def) return `/* union ${t.unionId} */`;
      if (seen.has(t.unionId)) return "..."; // the recursive knot
      if (++formatExpansions > FORMAT_EXPANSION_CAP) return "…";
      seen.add(t.unionId);
      try {
        return def.arms.map((a) => formatIrType(a, shapes, unions, seen)).join(" | ");
      } finally {
        seen.delete(t.unionId);
      }
    }
    case "jsval":
      return "any";
    case "regex":
      return "RegExp";
    case "url":
      return "URL";
    case "searchParams":
      return "URLSearchParams";
    case "symbol":
      return "symbol";
    case "bigint":
      return "bigint";
    case "stats":
      return "Stats";
    case "spawnRes":
      return "SpawnSyncReturns";
    case "child":
      return "ChildProcess";
    case "netServer":
      return "Server";
    case "netSocket":
      return "Socket";
    case "http2Session":
      return "Http2Session";
    case "http2Stream":
      return "Http2Stream";
    case "dgramSocket":
      return "dgram.Socket";
    case "testCtx":
      return "TestContext";
    case "httpReq":
      return "IncomingMessage";
    case "httpRes":
      return "ServerResponse";
    case "httpClientReq":
      return "ClientRequest";
    case "secureCtx":
      return "SecureContext";
    case "fsWatcher":
      return "FSWatcher";
    case "fileHandle":
      return "FileHandle";
    case "childStream":
      return "Readable";
    case "procStream":
      return "WriteStream";
    case "promise":
      return `Promise<${formatIrType(t.inner, shapes, unions, seen)}>`;
    case "generator":
      return `Generator<${formatIrType(t.yieldT, shapes, unions, seen)}, ${formatIrType(t.retT, shapes, unions, seen)}, ${formatIrType(t.nextT, shapes, unions, seen)}>`;
    case "voidResult":
    case "voidValue":
      return "void";
    default: {
      const _exhaustive: never = t;
      void _exhaustive;
      throw new Error("unreachable");
    }
  }
}
