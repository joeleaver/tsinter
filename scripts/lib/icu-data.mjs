/* Reads resource bundles out of the ICU data that a Node binary carries
 * (the "common data" package its build links in, icudt<ver>l.dat), for the
 * generators that need ICU's own tables (gen-zone-links.mjs,
 * gen-zone-names.mjs): ICU's tables are then those of the pinned Node,
 * whatever the machine's own tzdata or ICU holds.
 *
 * Formats: ICU's udata.h (DataHeader, the common data ToC, "CmnD") and
 * uresdata.h (resource bundle format 2/3, "ResB"). Only what zoneinfo64.res
 * and its peers use is read; a pool bundle or an alias is refused. */
import { readFileSync } from "node:fs";

/* The common data package inside `bytes`: its first item whose header
 * says "CmnD" and whose ToC names icudt<major>l/ items. */
function findCommonData(bytes, major) {
  const want = Buffer.from(`icudt${major}l/`, "latin1");
  for (let at = bytes.indexOf("CmnD", 0, "latin1"); at >= 0; at = bytes.indexOf("CmnD", at + 1, "latin1")) {
    const start = at - 12; // DataHeader: headerSize u16, magic da 27, then UDataInfo whose dataFormat is at +12
    if (start < 0 || bytes[start + 2] !== 0xda || bytes[start + 3] !== 0x27) continue;
    if (bytes[start + 8] !== 0) continue; // isBigEndian
    const headerSize = bytes.readUInt16LE(start);
    const toc = start + headerSize;
    const count = bytes.readUInt32LE(toc);
    if (count === 0 || count > 100000) continue;
    const firstName = toc + bytes.readUInt32LE(toc + 4);
    if (bytes.subarray(firstName, firstName + want.length).equals(want)) return { toc, count };
  }
  throw new Error(`no ICU ${major} common data in this Node binary`);
}

/* item name (e.g. "zoneinfo64.res") -> its bytes, past its own DataHeader */
export function loadIcuItems(nodeBinary = process.execPath, major = process.versions.icu.split(".")[0]) {
  const bytes = readFileSync(nodeBinary);
  const { toc, count } = findCommonData(bytes, major);
  const prefix = `icudt${major}l/`;
  const items = new Map();
  for (let i = 0; i < count; i++) {
    const nameAt = toc + bytes.readUInt32LE(toc + 4 + i * 8);
    const dataAt = toc + bytes.readUInt32LE(toc + 8 + i * 8);
    const end = i + 1 < count ? toc + bytes.readUInt32LE(toc + 8 + (i + 1) * 8) : bytes.length;
    const name = bytes.toString("latin1", nameAt, bytes.indexOf(0, nameAt));
    if (name.startsWith(prefix)) items.set(name.slice(prefix.length), bytes.subarray(dataAt, end));
  }
  return items;
}

/* A resource bundle, parsed into plain values: tables are objects (key
 * order kept), arrays arrays, strings strings, ints numbers, int vectors
 * Int32Arrays, binaries Buffers. */
export function parseResB(item) {
  const headerSize = item.readUInt16LE(0);
  if (item.toString("latin1", 12, 16) !== "ResB") throw new Error("not a resource bundle");
  const fmt = item[16];
  if (fmt < 2) throw new Error(`resource bundle format ${fmt} is not read here`);
  const d = item.subarray(headerSize);
  const u32 = (i) => d.readUInt32LE(i * 4);
  const i32 = (i) => d.readInt32LE(i * 4);
  const indexLength = u32(1) & 0xff;
  const keysTop = u32(2);
  const top16 = indexLength > 6 ? u32(7) : keysTop;
  const attributes = indexLength > 5 ? u32(6) : 0;
  // URES_ATT_IS_POOL_BUNDLE 2, URES_ATT_USES_POOL_BUNDLE 4
  if (attributes & 6) throw new Error("a pool bundle, or a bundle using one, is not read here");
  const u16 = (i) => d.readUInt16LE(keysTop * 4 + i * 2);
  if (top16 < keysTop) throw new Error("bad 16-bit area");
  const key = (off) => d.toString("latin1", off, d.indexOf(0, off));
  const str16 = (off) => {
    let first = u16(off);
    let len;
    let at;
    if ((first & 0xfc00) !== 0xdc00) {
      let n = 0;
      while (u16(off + n) !== 0) n++;
      len = n;
      at = off;
    } else if (first < 0xdfef) {
      len = first & 0x3ff;
      at = off + 1;
    } else if (first < 0xdfff) {
      len = ((first - 0xdfef) << 16) | u16(off + 1);
      at = off + 2;
    } else {
      len = (u16(off + 1) << 16) | u16(off + 2);
      at = off + 3;
    }
    let s = "";
    for (let k = 0; k < len; k++) s += String.fromCharCode(u16(at + k));
    return s;
  };
  const res = (r) => {
    const type = r >>> 28;
    const off = r & 0x0fffffff;
    switch (type) {
      case 0: { // URES_STRING (v1)
        if (off === 0) return "";
        const len = i32(off);
        return d.toString("utf16le", off * 4 + 4, off * 4 + 4 + len * 2);
      }
      case 6: return str16(off); // URES_STRING_V2
      case 1: { // URES_BINARY
        if (off === 0) return Buffer.alloc(0);
        return d.subarray(off * 4 + 4, off * 4 + 4 + u32(off));
      }
      case 7: return (off << 4) >> 4; // URES_INT, 28-bit signed
      case 14: { // URES_INT_VECTOR
        if (off === 0) return new Int32Array(0);
        const n = u32(off);
        const v = new Int32Array(n);
        for (let k = 0; k < n; k++) v[k] = i32(off + 1 + k);
        return v;
      }
      case 8: { // URES_ARRAY
        if (off === 0) return [];
        const n = u32(off);
        const out = [];
        for (let k = 0; k < n; k++) out.push(res(u32(off + 1 + k)));
        return out;
      }
      case 9: { // URES_ARRAY16: 16-bit string resources
        const n = u16(off);
        const out = [];
        for (let k = 0; k < n; k++) out.push(str16(u16(off + 1 + k)));
        return out;
      }
      case 2: { // URES_TABLE: u16 count, u16 keys, pad, u32 items
        if (off === 0) return {};
        const base = off * 4;
        const n = d.readUInt16LE(base);
        const itemsAt = base + 2 + n * 2 + ((n & 1) === 0 ? 2 : 0);
        const out = {};
        for (let k = 0; k < n; k++) out[key(d.readUInt16LE(base + 2 + k * 2))] = res(d.readUInt32LE(itemsAt + k * 4));
        return out;
      }
      case 5: { // URES_TABLE16: u16 count, u16 keys, u16 string items
        const n = u16(off);
        const out = {};
        for (let k = 0; k < n; k++) out[key(u16(off + 1 + k))] = str16(u16(off + 1 + n + k));
        return out;
      }
      case 4: { // URES_TABLE32: i32 count, i32 keys, u32 items
        if (off === 0) return {};
        const n = i32(off);
        const out = {};
        for (let k = 0; k < n; k++) out[key(i32(off + 1 + k))] = res(u32(off + 1 + n + k));
        return out;
      }
      default:
        throw new Error(`resource type ${type} is not read here`);
    }
  };
  return res(u32(0));
}

/* ICU's zone data (zoneinfo64.res): every zone id ICU knows, in ICU's
 * order, each either a link (`target`: the id of the zone whose rules it
 * shares) or a zone with its transitions and its types' offsets. */
export function icuZoneinfo(items = loadIcuItems()) {
  const z = parseResB(items.get("zoneinfo64.res"));
  const zones = new Map();
  z.Names.forEach((id, i) => {
    const e = z.Zones[i];
    if (typeof e === "number") {
      zones.set(id, { target: z.Names[e] });
      return;
    }
    // transitions: transPre32 (high, low pairs), trans, transPost32 (pairs)
    const trans = [];
    const pairs = (v) => {
      for (let k = 0; v && k < v.length; k += 2) trans.push(v[k] * 2 ** 32 + (v[k + 1] >>> 0));
    };
    pairs(e.transPre32);
    for (const t of e.trans ?? []) trans.push(t);
    pairs(e.transPost32);
    zones.set(id, {
      trans,
      typeMap: e.typeMap ?? Buffer.alloc(0),
      typeOffsets: e.typeOffsets, // raw, dst pairs (seconds); type 0 before the first transition
      finalRule: e.finalRule,
      finalRaw: e.finalRaw,
      finalYear: e.finalYear,
    });
  });
  const data = (id) => {
    const e = zones.get(id);
    return e.target !== undefined ? zones.get(e.target) : e;
  };
  /* ICU's raw (standard) offset of zone `id` at POSIX second t, seconds
   * east: OlsonTimeZone's, the final rule's past the final year */
  const rawAt = (id, t) => {
    const e = data(id);
    const finalStart = e.finalRule !== undefined ? Date.UTC(e.finalYear, 0, 1) / 1000 : Infinity;
    if (e.finalRule !== undefined && t >= finalStart && (e.trans.length === 0 || t >= e.trans[e.trans.length - 1])) return e.finalRaw;
    let type = 0;
    for (let k = 0; k < e.trans.length && e.trans[k] <= t; k++) type = e.typeMap[k];
    return e.typeOffsets[type * 2];
  };
  /* rawAt at each of `secs` (ascending POSIX seconds), in one pass */
  const rawSeries = (id, secs) => {
    const e = data(id);
    const finalStart = e.finalRule !== undefined ? Date.UTC(e.finalYear, 0, 1) / 1000 : Infinity;
    const lastTrans = e.trans.length === 0 ? -Infinity : e.trans[e.trans.length - 1];
    const out = new Array(secs.length);
    let k = 0;
    let type = 0;
    for (let i = 0; i < secs.length; i++) {
      const t = secs[i];
      if (i > 0 && t < secs[i - 1]) throw new Error("rawSeries: instants out of order");
      while (k < e.trans.length && e.trans[k] <= t) type = e.typeMap[k++];
      out[i] = e.finalRule !== undefined && t >= finalStart && t >= lastTrans ? e.finalRaw : e.typeOffsets[type * 2];
    }
    return out;
  };
  return { version: z.TZVersion, ids: z.Names, zones, rawAt, rawSeries };
}
