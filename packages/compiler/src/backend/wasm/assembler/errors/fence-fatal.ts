/* Assembler part: GH #86's runtime fence, which ends the program with
 * `tsinter: unsupported: <message>`, and the site tag a fence's code
 * carries.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { EXPORT_FENCED, FD_STDERR } from "../../abi.js";
import { Code } from "../../code.js";
import { I32, type ValType } from "../../module.js";
import { LIB_CODE_FENCE } from "../consts/library.js";
import { FENCE_FATAL_PREFIX } from "../consts/limits.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";
import type { IrExpr } from "../../../../ir/nodes.js";

/** A line fence's piece of text (IR runtimeFence.parts). */
type FencePart = string | { held: IrExpr; text: string };

export const errorsFenceFatalPart = {
  /** %w.err.fence(message) — GH #86: a RUNTIME FENCE (a construct this
   * build cannot run, reached) ends the program. Prints `tsinter:
   * unsupported: <message>` to fd 2 and traps: no try/catch, finally,
   * promise reaction, 'uncaughtException' or 'exit' listener runs after it
   * (a trap is uncatchable in this tier — it emits no exception-handling
   * opcodes, abi.ts — and unlike reportUncaughtHelper this never drains
   * the exit listeners). The trap is the tier's exit 1, as for a stack
   * overflow (SEMANTICS.md S117 (b)). Never returns.
   *
   * A program module also exports `_fenced` (abi.ts), answering 1 once the
   * fence's line is out: a host that prints its own text for a trap (the
   * wasm-native runner's `RuntimeError: unreachable`, S117 (d)) asks it
   * and stays quiet, so a fence's one line is all stderr gets (GH #585).
   * A library module reports a fence through its failure code instead
   * (libFailureBegins) and grows no export. */
  fenceFatalHelper(): number {
    if (this.fenceFatalFunc !== null) return this.fenceFatalFunc;
    const strRef: ValType = { kind: "ref", nullable: true, typeIndex: this.strType };
    const idx = this.mb.declareFunc(this.mb.funcType([strRef], []), "%w.err.fence");
    this.fenceFatalFunc = idx;
    const c = this.fenceBody((x, stage) => {
      x.localGet(0);
      x.call(stage);
    });
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** %w.err.fenceAt(recipe, line) — the fence of a helper shared by
   * several sites (IR runtimeFence.line). Its text up to the line is a
   * list of pieces (runtimeFence.parts, then ` [<code> at `, then
   * `<file>:`), numbered once per program as a recipe (fenceAtRecipe):
   * a site passes two small numbers, and a piece several recipes share
   * (S162's tail, the file) has its text once in the program (GH #751).
   * A held piece is the string the site leaves in fenceHeldGlobal first.
   * The line the calling site passed (a positive integer) is written
   * after it in decimal, then `]`. No string is built: the pieces go to
   * fd 2 one after the other. The body is built last (lateBuilds), once
   * every recipe is known. */
  fenceAtHelper(): number {
    if (this.fenceAtFunc !== null) return this.fenceAtFunc;
    const idx = this.mb.declareFunc(this.mb.funcType([I32, I32], []), "%w.err.fenceAt");
    this.fenceAtFunc = idx;
    const build = (): void => {
      this.fenceAtBuilt = true;
      this.mb.setBody(idx, [I32], this.fenceAtBody().bytes());
    };
    if (this.lateBuildsDone) build();
    else this.lateBuilds.push(build);
    return idx;
  },

  /** The held piece of the line fence about to run (fenceAtHelper), made
   * once, by the first fence that has one. */
  fenceHeldGlobal(): number {
    if (this.fenceHeldG !== null) return this.fenceHeldG;
    const strType = this.strType;
    this.fenceHeldG = this.mb.addGlobal({ kind: "ref", nullable: true, typeIndex: strType }, true, (w) => {
      w.u8(0xd0); // ref.null
      w.sleb(strType);
    });
    return this.fenceHeldG;
  },

  /** The number of the recipe `pieces` (fenceAtHelper), made on first
   * use; null stands for the held piece. */
  fenceAtRecipe(pieces: readonly (string | null)[]): number {
    const list = pieces.filter((p) => p !== "");
    const key = JSON.stringify(list);
    const hit = this.fenceAtRecipes.get(key);
    if (hit !== undefined) return hit.index;
    if (this.fenceAtBuilt) throw new Error("emitter bug: a line fence's recipe made after %w.err.fenceAt was built");
    const index = this.fenceAtRecipes.size;
    this.fenceAtRecipes.set(key, { index, pieces: list });
    return index;
  },

  /** %w.err.fenceAt's body: the recipe's text, then the line and `]`.
   * A recipe's text is staged in runs: two neighbouring pieces are one
   * run where each meets no other neighbour on that side in any recipe
   * (S162's tail and the file's tag, in a one-file program), so a run's
   * bytes are shared wherever it recurs (internData). A run is staged
   * straight from the data segment: a fence runs once, so no literal is
   * pooled. */
  fenceAtBody(): Code {
    const recipes = [...this.fenceAtRecipes.values()];
    type Piece = string | null; // null: the held piece
    const after = new Map<Piece, Set<Piece | undefined>>();
    const before = new Map<Piece, Set<Piece | undefined>>();
    const meet = (m: Map<Piece, Set<Piece | undefined>>, p: Piece, q: Piece | undefined): void => {
      m.set(p, (m.get(p) ?? new Set()).add(q));
    };
    for (const { pieces } of recipes) {
      pieces.forEach((p, i) => {
        meet(after, p, pieces[i + 1]); // undefined: the recipe's end
        meet(before, p, pieces[i - 1]);
      });
    }
    const joined = (p: Piece, q: Piece): boolean => {
      const a = after.get(p)!;
      const b = before.get(q)!;
      return a.size === 1 && a.has(q) && b.size === 1 && b.has(p);
    };
    const LINE = 1, POW = 2; // params 0..1, then the local
    return this.fenceBody((x, stage, putc) => {
      const run = (text: string): void => {
        const units = new Uint8Array(text.length * 2);
        for (let i = 0; i < text.length; i++) {
          units[i * 2] = text.charCodeAt(i) & 0xff;
          units[i * 2 + 1] = text.charCodeAt(i) >> 8;
        }
        x.i32Const(this.mb.internData(units));
        x.i32Const(text.length);
        x.arrayNewData(this.strType, 0);
        x.call(stage);
      };
      // A run: literal text, or the held piece (null), staged as it is.
      const stageRun = (text: string | null): void => {
        if (text !== null) return run(text);
        x.globalGet(this.fenceHeldGlobal());
        x.call(stage);
      };
      const stageRecipe = (pieces: readonly Piece[]): void => {
        let text = pieces[0]!;
        for (let i = 1; i < pieces.length; i++) {
          const p = pieces[i]!;
          if (text !== null && p !== null && joined(pieces[i - 1]!, p)) {
            text += p;
            continue;
          }
          stageRun(text);
          text = p;
        }
        stageRun(text);
      };
      if (recipes.length === 1) stageRecipe(recipes[0]!.pieces);
      else this.tableInto(x, recipes.length, 0, (_c, i) => stageRecipe(recipes[i]!.pieces));
      // POW = the largest power of ten <= LINE (1 for 0 and below)
      x.i32Const(1);
      x.localSet(POW);
      x.block();
      x.loop();
      x.localGet(POW);
      x.i32Const(10);
      x.i32Mul();
      x.localGet(LINE);
      x.i32GtS();
      x.brIf(1);
      x.localGet(POW);
      x.i32Const(10);
      x.i32Mul();
      x.localSet(POW);
      x.br(0);
      x.end();
      x.end();
      // each digit, highest first
      x.loop();
      x.i32Const(0x30);
      x.localGet(LINE);
      x.localGet(POW);
      x.i32DivU();
      x.i32Add();
      x.call(putc);
      x.localGet(LINE);
      x.localGet(POW);
      x.i32RemU();
      x.localSet(LINE);
      x.localGet(POW);
      x.i32Const(10);
      x.i32DivU();
      x.localTee(POW);
      x.brIf(0);
      x.end();
      x.i32Const(0x5d); // ]
      x.call(putc);
    });
  },

  /** Onto `c`, code that runs `arm(c, i)` for the value `i` (0 <= i < n)
   * of local `sel`, then goes on after it: a br_table into n nested
   * blocks, each arm ending in a branch past the others. */
  tableInto(c: Code, n: number, sel: number, arm: (c: Code, i: number) => void): void {
    c.block(); // the exit, also the table's default
    for (let i = 0; i < n; i++) c.block();
    c.localGet(sel);
    c.brTable(Array.from({ length: n }, (_, i) => i), n);
    for (let i = 0; i < n; i++) {
      c.end(); // arm i's block: n - 1 - i blocks, then the exit, are left
      arm(c, i);
      if (i < n - 1) c.br(n - 1 - i);
    }
    c.end();
  },

  /** The body every fence helper shares: `tsinter: unsupported: `, what
   * `middle` writes (with the output helpers' stage and putc), a newline
   * on fd 2, then the trap. */
  fenceBody(middle: (c: Code, stage: number, putc: number) => void): Code {
    const out = this.ensureHelpers();
    const c = new Code();
    if (this.lib !== null) this.libFailureBegins(c, LIB_CODE_FENCE);
    this.pushStrLitInto(c, FENCE_FATAL_PREFIX);
    c.call(out.stage);
    middle(c, out.stage, out.putc);
    c.i32Const(0x0a);
    c.call(out.putc);
    c.i32Const(FD_STDERR);
    c.call(out.flush);
    if (this.lib === null) {
      c.i32Const(1);
      c.globalSet(this.fencedFlag());
    }
    c.unreachable();
    return c;
  },

  /** The flag a program module's `_fenced` export answers (made once). */
  fencedFlag(): number {
    if (this.fencedGlobal !== null) return this.fencedGlobal;
    const fenced = this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41); // i32.const 0
      w.sleb(0);
    });
    this.fencedGlobal = fenced;
    const read = this.mb.declareFunc(this.mb.funcType([], [I32]), "%w.fenced");
    const r = new Code();
    r.globalGet(fenced);
    this.mb.setBody(read, [], r.bytes());
    this.mb.exportFunc(EXPORT_FENCED, read);
    return fenced;
  },

  /** GH #86: end the program at a runtime fence — `pushMessage` leaves the
   * fence's text (a flat string) on `c`'s stack; `codeLit`, when the text
   * does not already carry it, is appended as ` [SC####]`. Emits the
   * helper call and an `unreachable`, so whatever the caller emits next
   * (the unwind a catchable throw would have taken) is dead code the
   * validator accepts. */
  emitFenceFatal(c: Code, pushMessage: (c: Code) => void, codeLit: string | null = null): void {
    pushMessage(c);
    // every fence names its code: a named "not supported yet" refusal is
    // SC1090's; "" marks a text that already carries `[<code> …]`
    const code = codeLit ?? "SC1090";
    if (code !== "") {
      this.pushStrLitInto(c, ` [${code}]`);
      c.call(this.concatHelper());
    }
    c.call(this.fenceFatalHelper());
    c.unreachable();
  },

  /** The literal-message form of emitFenceFatal, into the current
   * function — the runtimeFence statement's (its message is pre-rendered
   * with its code and place by the lowerer). */
  emitFenceFatalLit(message: string): void {
    this.emitFenceFatal(this.fn.code, (c) => this.pushStrLitInto(c, message), "");
  },

  /** A runtime fence whose line only the run knows (IR runtimeFence.line,
   * an f64 on the stack after `pushLine`): `message [code at file:line]`,
   * the message given in its pieces (IR runtimeFence.parts). */
  emitFenceFatalAt(parts: readonly FencePart[], code: string, file: string, pushLine: () => void, pushHeld: (e: IrExpr) => void): void {
    const c = this.fn.code;
    const pieces = parts.map((p) => (typeof p === "string" ? p : null));
    const held = parts.find((p) => typeof p !== "string");
    if (held !== undefined) {
      pushHeld(held.held);
      c.globalSet(this.fenceHeldGlobal());
    }
    c.i32Const(this.fenceAtRecipe([...pieces, ` [${code} at `, `${file}:`]));
    pushLine();
    c.i32TruncSatF64S();
    c.call(this.fenceAtHelper());
    c.unreachable();
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    fenceFatalHelper: (typeof errorsFenceFatalPart)["fenceFatalHelper"];
    emitFenceFatal: (typeof errorsFenceFatalPart)["emitFenceFatal"];
    emitFenceFatalLit: (typeof errorsFenceFatalPart)["emitFenceFatalLit"];
    emitFenceFatalAt: (typeof errorsFenceFatalPart)["emitFenceFatalAt"];
    fenceAtHelper: (typeof errorsFenceFatalPart)["fenceAtHelper"];
    fenceAtRecipe: (typeof errorsFenceFatalPart)["fenceAtRecipe"];
    fenceHeldGlobal: (typeof errorsFenceFatalPart)["fenceHeldGlobal"];
    fenceAtBody: (typeof errorsFenceFatalPart)["fenceAtBody"];
    tableInto: (typeof errorsFenceFatalPart)["tableInto"];
    fenceBody: (typeof errorsFenceFatalPart)["fenceBody"];
    fencedFlag: (typeof errorsFenceFatalPart)["fencedFlag"];
  }
}
