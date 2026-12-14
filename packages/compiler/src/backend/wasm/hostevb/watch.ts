/* HostEvBuilder part: fs.watch's FSWatcher (G3): its struct, the watch
 * globals, start, close and one host event's emission.
 *
 * Installed on HostEvBuilder.prototype by installPart (hostev.ts). */
import { I32, type ValType } from "../module.js";
import { EV_HEADER_BYTES, WATCH_STOP, WATCH_EV_CHANGE, WATCH_EV_ERROR, UV_RENAME, UV_CHANGE } from "./abi.js";
import { W_HANDLE, W_CB, W_SHAPE, REF_EQ } from "./layout.js";
import type { HostEvBuilder } from "../hostev.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const hevWatchPart = {
  /* ── fs.watch (G3) ─────────────────────────────────────────────────── */

  /** type:fsWatcher — the module's own FSWatcher. */
  watcherType(): number {
    this.watchTField ??= this.mb.structType([
      { storage: I32, mutable: true },
      { storage: REF_EQ, mutable: false },
      { storage: I32, mutable: false },
    ]);
    return this.watchTField;
  },

  watcherRef(): ValType {
    return this.ref(this.watcherType());
  },

  wg(): { tab: number; open: number } {
    if (this.watchGField === null) {
      const tabT = this.watchTabT;
      this.watchGField = {
        tab: this.mb.addGlobal(this.ref(tabT), true, (w) => {
          w.u8(0xd0);
          w.sleb(tabT);
        }),
        open: this.mb.addGlobal(I32, true, (w) => {
          w.u8(0x41);
          w.sleb(0);
        }),
      };
    }
    return this.watchGField;
  },

  /** `%w.hev.watch(path, cb: eq, shape) -> watcher` — fs.watch: the start,
   * then the watcher in the handle table. A failed start leaves the pending
   * cell set and answers null (the caller's pending check unwinds). */
  watchHelper(): number {
    return this.fn("watch", [this.deps.strRef(), REF_EQ, I32], [this.watcherRef()], (f) => {
      const c = f.c;
      const PATH = 0;
      const CB = 1;
      const SHAPE = 2;
      const H = f.local(I32);
      const W = f.local(this.watcherRef());
      const NT = f.local(this.ref(this.watchTabT));
      const g = this.wg();
      c.localGet(PATH);
      c.call(this.deps.watchStart());
      c.localTee(H);
      c.i32Const(0);
      c.i32LtS();
      c.ifVoid();
      c.refNull(this.watcherType());
      c.return_();
      c.end();
      // A start answers a handle >= 1 or a failure.
      this.if_(c, () => {
        c.localGet(H);
        c.i32Eqz();
      }, () => this.trap(c));
      c.localGet(H);
      c.localGet(CB);
      c.localGet(SHAPE);
      c.structNew(this.watcherType());
      c.localSet(W);
      // The table, grown by copy to hold the handle.
      this.if_(c, () => {
        c.globalGet(g.tab);
        c.refIsNull();
      }, () => {
        c.i32Const(8);
        c.arrayNewDefault(this.watchTabT);
        c.globalSet(g.tab);
      });
      this.while_(c, () => {
        c.localGet(H);
        c.globalGet(g.tab);
        c.arrayLen();
        c.i32GeU();
      }, () => {
        c.globalGet(g.tab);
        c.arrayLen();
        c.i32Const(1);
        c.i32Shl();
        c.arrayNewDefault(this.watchTabT);
        c.localSet(NT);
        c.localGet(NT);
        c.i32Const(0);
        c.globalGet(g.tab);
        c.i32Const(0);
        c.globalGet(g.tab);
        c.arrayLen();
        c.arrayCopy(this.watchTabT, this.watchTabT);
        c.localGet(NT);
        c.globalSet(g.tab);
      });
      c.globalGet(g.tab);
      c.localGet(H);
      c.localGet(W);
      c.arraySet(this.watchTabT);
      c.globalGet(g.open);
      c.i32Const(1);
      c.i32Add();
      c.globalSet(g.open);
      c.localGet(W);
    });
  },

  /** `%w.hev.watchClose(watcher)` — FSWatcher.close: the watch stops once;
   * a closed watcher's close is a no-op. */
  watchCloseHelper(): number {
    return this.fn("watchClose", [this.watcherRef()], [], (f) => {
      const c = f.c;
      const W = 0;
      const H = f.local(I32);
      const g = this.wg();
      c.localGet(W);
      c.structGet(this.watcherType(), W_HANDLE);
      c.localTee(H);
      c.i32Eqz();
      c.ifVoid();
      c.return_();
      c.end();
      c.i32Const(WATCH_STOP);
      c.i32Const(0);
      c.i32Const(0);
      c.localGet(H);
      c.call(this.deps.watchCallFunc());
      // STOP answers 0; anything else is a host failure.
      c.ifVoid();
      this.trap(c);
      c.end();
      c.localGet(W);
      c.i32Const(0);
      c.structSet(this.watcherType(), W_HANDLE);
      c.globalGet(g.tab);
      c.localGet(H);
      c.refNull(this.watcherType());
      c.arraySet(this.watchTabT);
      c.globalGet(g.open);
      c.i32Const(1);
      c.i32Sub();
      c.globalSet(g.open);
    });
  },

  /** `%w.hev.watchEvent(base, kind, plen)` — one source-4 record: the
   * handle's watcher (a record for a handle the module does not hold is a
   * host failure — the host drops a handle's records at STOP), then the
   * event or the error. */
  watchEventHelper(): number {
    return this.fn("watchEvent", [I32, I32, I32], [], (f) => {
      const c = f.c;
      const BASE = 0;
      const KIND = 1;
      const PLEN = 2;
      const H = f.local(I32);
      const A = f.local(I32);
      const W = f.local(this.watcherRef());
      const NAME = f.local(this.deps.strRef());
      const I = f.local(I32);
      const CB = f.local(REF_EQ);
      const g = this.wg();
      this.loadU32(c, BASE, 4);
      c.localSet(H);
      this.loadU32(c, BASE, 16);
      c.localSet(A);
      this.if_(c, () => {
        c.globalGet(g.tab);
        c.refIsNull();
        c.localGet(H);
        c.i32Eqz();
        c.i32Or();
        this.loadU32(c, BASE, 20);
        c.i32Or();
        c.localGet(PLEN);
        c.i32Const(1);
        c.i32And();
        c.i32Or();
      }, () => this.trap(c));
      this.if_(c, () => {
        c.localGet(H);
        c.globalGet(g.tab);
        c.arrayLen();
        c.i32GeU();
      }, () => this.trap(c));
      c.globalGet(g.tab);
      c.localGet(H);
      c.arrayGet(this.watchTabT);
      c.localTee(W);
      c.refIsNull();
      c.ifVoid();
      this.trap(c);
      c.end();
      this.if_(c, () => {
        c.localGet(KIND);
        c.i32Const(WATCH_EV_ERROR);
        c.i32Eq();
      }, () => {
        // The filename (UTF-16 code units), null when the event had none.
        this.if_(c, () => c.localGet(PLEN), () => {
          c.localGet(PLEN);
          c.i32Const(1);
          c.i32ShrU();
          c.arrayNewDefault(this.deps.strType());
          c.localSet(NAME);
          this.while_(c, () => {
            c.localGet(I);
            c.localGet(PLEN);
            c.i32Const(1);
            c.i32ShrU();
            c.i32LtU();
          }, () => {
            c.localGet(NAME);
            c.localGet(I);
            c.localGet(BASE);
            c.i32Const(EV_HEADER_BYTES);
            c.i32Add();
            c.localGet(I);
            c.i32Const(1);
            c.i32Shl();
            c.i32Add();
            c.i32Load16U();
            c.arraySet(this.deps.strType());
            c.localGet(I);
            c.i32Const(1);
            c.i32Add();
            c.localSet(I);
          });
        });
        // A failure status (the carrier); the handle closes, then 'error'.
        this.if_(c, () => {
          c.localGet(A);
          c.i32Const(0);
          c.i32GeS();
        }, () => this.trap(c));
        c.localGet(W);
        c.call(this.watchCloseHelper());
        c.localGet(A);
        c.localGet(NAME);
        c.call(this.deps.watchError());
        c.call(this.deps.reportUncaught());
        c.return_();
      });
      this.if_(c, () => {
        c.localGet(KIND);
        c.i32Const(WATCH_EV_CHANGE);
        c.i32Ne();
        c.localGet(A);
        c.i32Const(UV_RENAME | UV_CHANGE);
        c.i32And();
        c.i32Eqz();
        c.i32Or();
      }, () => this.trap(c));
      c.localGet(W);
      c.structGet(this.watcherType(), W_CB);
      c.localSet(CB);
      // emit('change', eventType, filename): the one listener, if any.
      this.if_(c, () => {
        c.localGet(W);
        c.structGet(this.watcherType(), W_SHAPE);
        c.i32Const(1);
        c.i32Eq();
      }, () => {
        const pair = this.deps.voidClos();
        c.localGet(CB);
        c.refCast(pair.clos);
        c.localGet(CB);
        c.refCast(pair.clos);
        c.structGet(pair.clos, 0);
        c.callRef(pair.fn);
        this.deathCheck(c);
      });
      this.if_(c, () => {
        c.localGet(W);
        c.structGet(this.watcherType(), W_SHAPE);
        c.i32Const(2);
        c.i32Eq();
      }, () => {
        const pair = this.deps.strClos();
        this.if_(c, () => {
          c.localGet(A);
          c.i32Const(UV_RENAME);
          c.i32And();
        }, () => {
          this.deps.pushStrLit(c, "rename");
          c.localSet(NAME);
        }, () => {
          this.deps.pushStrLit(c, "change");
          c.localSet(NAME);
        });
        c.localGet(CB);
        c.refCast(pair.clos);
        c.localGet(NAME);
        c.localGet(CB);
        c.refCast(pair.clos);
        c.structGet(pair.clos, 0);
        c.callRef(pair.fn);
        this.deathCheck(c);
      });
      this.deps.checkpoint(c);
    });
  },
} satisfies ThisType<HostEvBuilder> & PartMethods;

declare module "../hostev.js" {
  interface HostEvBuilder {
    watcherType: (typeof hevWatchPart)["watcherType"];
    watcherRef: (typeof hevWatchPart)["watcherRef"];
    wg: (typeof hevWatchPart)["wg"];
    watchHelper: (typeof hevWatchPart)["watchHelper"];
    watchCloseHelper: (typeof hevWatchPart)["watchCloseHelper"];
    watchEventHelper: (typeof hevWatchPart)["watchEventHelper"];
  }
}
