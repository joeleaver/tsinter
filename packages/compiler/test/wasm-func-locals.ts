/* Reading a module's declared locals per function, by name, for the S156
 * cost-nothing tests (wasm-typed-integrity-crossing.test.ts): a view arm
 * that a module never needs must not add its scratch local. */

/** The number of locals (parameters excluded) each function whose name
 * (from the name section) satisfies `match` declares, keyed by name. */
export function funcLocals(bytes: Buffer, match: (name: string) => boolean): Map<string, number> {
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
  const name = (): string => {
    const n = u32();
    const s = bytes.toString("utf8", pos, pos + n);
    pos += n;
    return s;
  };
  const valType = (): void => {
    const t = bytes[pos++]!;
    if (t === 0x63 || t === 0x64) u32(); // (ref null? ht): a heap type index or code
  };
  const limits = (): void => {
    const flags = bytes[pos++]!;
    u32();
    if (flags & 1) u32();
  };
  let importedFuncs = 0;
  const localCounts: number[] = [];
  const names = new Map<number, string>();
  while (pos < bytes.length) {
    const id = bytes[pos++]!;
    const size = u32();
    const end = pos + size;
    if (id === 2) {
      const n = u32();
      for (let i = 0; i < n; i++) {
        name();
        name();
        const kind = bytes[pos++]!;
        if (kind === 0) {
          u32();
          importedFuncs++;
        } else if (kind === 1) {
          valType();
          limits();
        } else if (kind === 2) limits();
        else if (kind === 3) {
          valType();
          pos++;
        } else if (kind === 4) {
          pos++;
          u32();
        } else throw new Error(`wasm-func-locals: import kind ${kind}`);
      }
    } else if (id === 10) {
      const n = u32();
      for (let i = 0; i < n; i++) {
        const bodySize = u32();
        const bodyEnd = pos + bodySize;
        let locals = 0;
        const groups = u32();
        for (let g = 0; g < groups; g++) {
          locals += u32();
          valType();
        }
        localCounts.push(locals);
        pos = bodyEnd;
      }
    } else if (id === 0 && name() === "name") {
      while (pos < end) {
        const sub = bytes[pos++]!;
        const subSize = u32();
        const subEnd = pos + subSize;
        if (sub === 1) {
          const n = u32();
          for (let i = 0; i < n; i++) {
            const index = u32();
            names.set(index, name());
          }
        }
        pos = subEnd;
      }
    }
    pos = end;
  }
  const out = new Map<string, number>();
  for (const [index, fnName] of names) {
    const local = localCounts[index - importedFuncs];
    if (local !== undefined && match(fnName)) out.set(fnName, local);
  }
  return out;
}
