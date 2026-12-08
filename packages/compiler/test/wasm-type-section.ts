/* Reading a module's type section, for the S156 layout tests
 * (wasm-typed-integrity*.test.ts). */

/** The mutable-i32 struct fields of a module's type section, one entry
 * per field ("i32-mut"; other fields "other"). */
export function readTypes(bytes: Buffer): string[] {
  let pos = 8;
  const u32 = (): number => {
    let result = 0;
    let shift = 0;
    for (;;) {
      const b = bytes[pos++]!;
      result |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) return result >>> 0;
      shift += 7;
    }
  };
  const valType = (): void => {
    const t = bytes[pos++]!;
    if (t === 0x63 || t === 0x64) u32(); // (ref null? ht): a heap type index or code
  };
  const out: string[] = [];
  while (pos < bytes.length) {
    const id = bytes[pos++]!;
    const size = u32();
    const end = pos + size;
    if (id !== 1) {
      pos = end;
      continue;
    }
    const subType = (): void => {
      let form = bytes[pos++]!;
      if (form === 0x50 || form === 0x4f) {
        const n = u32();
        for (let i = 0; i < n; i++) u32();
        form = bytes[pos++]!;
      }
      if (form === 0x5f) {
        const n = u32();
        for (let i = 0; i < n; i++) {
          const storage = bytes[pos]!;
          valType();
          const mutable = bytes[pos++]!;
          out.push(storage === 0x7f && mutable === 1 ? "i32-mut" : "other");
        }
      } else if (form === 0x5e) {
        valType();
        pos++;
      } else if (form === 0x60) {
        const np = u32();
        for (let i = 0; i < np; i++) valType();
        const nr = u32();
        for (let i = 0; i < nr; i++) valType();
      } else {
        throw new Error(`readTypes: unknown composite type form 0x${form.toString(16)}`);
      }
    };
    const count = u32();
    for (let i = 0; i < count; i++) {
      if (bytes[pos] === 0x4e) {
        pos++;
        const n = u32();
        for (let j = 0; j < n; j++) subType();
      } else {
        subType();
      }
    }
    pos = end;
  }
  return out;
}
