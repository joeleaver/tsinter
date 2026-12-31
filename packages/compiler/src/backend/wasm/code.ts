/* The instruction-level opcode knowledge, one method per instruction the
 * tier emits — shared by the emitter walk and the runtime-helper builders
 * (numfmt.ts). Declaration-level bytes live in ModuleBuilder; integer
 * encodings in ByteWriter. The instruction methods live in parts under
 * codeb/, and the settings they read in codeb/state.ts. */
import { ByteWriter } from "./bytes.js";
import { emission } from "./codeb/state.js";
import { installPart } from "../../partial-class/install-part.js";
import { codeControlPart } from "./codeb/control.js";
import { codeMemoryPart } from "./codeb/memory.js";
import { codeNumericPart } from "./codeb/numeric.js";
import { codeGcPart } from "./codeb/gc.js";

export class Code {
  readonly w = new ByteWriter();

  /** memarg: alignment exponent, then (multi-memory) the memory index
   * flagged by bit 6 when it is not 0, then the offset. */
  memarg(align: number, off: number, mem: number = emission.ourMem): void {
    if (mem === 0) {
      this.w.uleb(align);
    } else {
      this.w.uleb(align | 0x40);
      this.w.uleb(mem);
    }
    this.w.uleb(off);
  }

  bytes(): Uint8Array {
    return this.w.bytes();
  }

  /** The calls emitted since the last pending-exception check, by function
   * index (-1: through a reference), and where those of the node being
   * emitted begin (assembler/errors/runtime-calls.ts). Kept for the
   * program's own functions only (tracksCalls). */
  readonly openCalls: number[] = [];
  nodeFrom = 0;
  /** Can that node leave an exception pending by a call of its own? */
  nodeThrows = false;
  /** For each block, loop and `if` arm around the next instruction, the calls
   * open at its start: a check inside covers only those made since. */
  readonly armFrom: number[] = [];
  tracksCalls = false;

  /** A Code whose traps must not call the reporter (the reporter itself). */
  noTrapHook = false;
  /** Library mode's call-depth counter (SEMANTICS.md S142): code run
   * before every `return` of a user function's body. */
  returnHook: ((c: Code) => void) | null = null;
}

/* Code's methods that live in part files (codeb/, partial-class/install-part.ts). */
installPart(Code, codeControlPart);
installPart(Code, codeMemoryPart);
installPart(Code, codeNumericPart);
installPart(Code, codeGcPart);
