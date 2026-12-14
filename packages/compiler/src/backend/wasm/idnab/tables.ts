/* IdnaBuilder part: the tables' globals, unpacking every table into
 * its GC array, and reading one entry.
 *
 * Installed on IdnaBuilder.prototype by installPart (url-idna.ts). */
import { type A, type X } from "../asm.js";
import { I32 } from "../module.js";
import { urlTableBytes } from "../url-tables.js";
import { TABLES } from "./table-specs.js";
import type { IdnaBuilder } from "../url-idna.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const idnaTablesPart = {
  /* ── tables ───────────────────────────────────────────────────────── */

  tableGlobal(name: string): { g: number; off: number; bytes: number; len: number; type: number } {
    let t = this.globals.get(name);
    if (t === undefined) {
      const spec = TABLES[name]!;
      const bytes = urlTableBytes(spec.b64);
      const len = spec.pack === "u8" ? bytes.length : spec.pack === "u24" ? bytes.length / 3 : spec.pack === "u32" ? bytes.length / 4 : (bytes.length / 258) * 257;
      const type = this.arrType(spec.pack);
      const g = this.mb.addGlobal(this.ref(type), true, (w) => {
        w.u8(0xd0);
        w.sleb(type);
      });
      t = { g, off: this.mb.internData(bytes), bytes: bytes.length, len, type };
      this.globals.set(name, t);
    }
    return t;
  },

  /** Unpack every table (on the first non-ASCII or "xn--" host). */
  initFn(): number {
    return this.fn("init", [], [], (f, $) => {
      const RAW = f.local(this.bRef);
      const I = f.local(I32);
      const first = this.tableGlobal("mapStart");
      const raw = (k: X): X => $.agetU(this.B8, $.l(RAW), k);
      $.if($.isNull($.g(first.g)), () => {
        for (const name of Object.keys(TABLES)) {
          const t = this.tableGlobal(name);
          const pack = TABLES[name]!.pack;
          if (pack === "u8" || pack === "u32") {
            $.c.i32Const(t.off);
            $.c.i32Const(t.len);
            $.c.arrayNewData(t.type, 0);
            $.c.globalSet(t.g);
            continue;
          }
          $.c.i32Const(t.off);
          $.c.i32Const(t.bytes);
          $.c.arrayNewData(this.B8, 0);
          $.c.localSet(RAW);
          $.gput(t.g, $.anew(t.type, $.i(t.len)));
          if (pack === "u24") {
            $.for(I, $.i(0), $.i(t.len), () => {
              const at = (k: number): X => raw($.add($.mul($.l(I), $.i(3)), $.i(k)));
              $.aset(t.type, $.g(t.g), $.l(I), $.or(at(0), $.or($.shl(at(1), $.i(8)), $.shl(at(2), $.i(16)))));
            });
          } else {
            // rowdelta: per 257-entry row, a u16 then 256 byte deltas
            $.for(I, $.i(0), $.i(t.len), () => {
              const row = (): X => this.div($, $.l(I), $.i(257));
              const col = (): X => this.rem($, $.l(I), $.i(257));
              const base = (): X => $.mul(row(), $.i(258));
              $.if($.not(col()), () => {
                $.aset(t.type, $.g(t.g), $.l(I), $.or(raw(base()), $.shl(raw($.add(base(), $.i(1))), $.i(8))));
              }, () => {
                $.aset(t.type, $.g(t.g), $.l(I), $.add($.agetU(t.type, $.g(t.g), $.sub($.l(I), $.i(1))), raw($.add(base(), $.add(col(), $.i(1))))));
              });
            });
          }
        }
      });
    });
  },

  tget($: A, name: string, i: X): X {
    const t = this.tableGlobal(name);
    const pack = TABLES[name]!.pack;
    return pack === "u24" || pack === "u32" ? $.aget(t.type, $.g(t.g), i) : $.agetU(t.type, $.g(t.g), i);
  },
} satisfies ThisType<IdnaBuilder> & PartMethods;

declare module "../url-idna.js" {
  interface IdnaBuilder {
    tableGlobal: (typeof idnaTablesPart)["tableGlobal"];
    initFn: (typeof idnaTablesPart)["initFn"];
    tget: (typeof idnaTablesPart)["tget"];
  }
}
