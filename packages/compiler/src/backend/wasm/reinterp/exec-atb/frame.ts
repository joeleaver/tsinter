/* The frame of %w.re.execAt's body (execAt, reinterp/exec-at.ts): its Code and its locals. execAt
 * builds it once and hands it to each step in exec-atb/ in turn; the closures the forms steps
 * return join it for the steps after that read them. Passed explicitly, never a module-level
 * singleton. */
import type { Code } from "../../code.js";

/** The shared state of execAt's steps: the parameters and locals in setBody's order, and the
 * Code. */
export interface ExecFrame {
  /** Param 0: the compiled bytecode (bc array). */
  readonly BYTECODE: number;
  /** Param 1: the subject string. */
  readonly SUBJECT: number;
  /** Param 2: the index the match starts at. */
  readonly START_INDEX: number;
  /** Param 3: the caller-owned capture array. */
  readonly CAPTURE_OUT: number;
  /** Local 4: the bytecode pc. */
  readonly PC: number;
  /** Local 5: the subject position. */
  readonly CPTR: number;
  /** Local 6: the backtrack stack pointer. */
  readonly SP: number;
  /** Local 7: the backtrack base. */
  readonly BP: number;
  /** Local 8: the backtrack stack. */
  readonly STACK: number;
  /** Local 9: whether the body is /u or /v. */
  readonly IS_UNICODE: number;
  /** Local 10: the opcode being dispatched. */
  readonly OPCODE: number;
  /** Local 11: an operand. */
  readonly VAL: number;
  /** Local 12: a character read from the subject. */
  readonly C_CHAR: number;
  /** Local 13: the subject position after a read. */
  readonly NEW_CPTR: number;
  /** Local 14: a capture slot index. */
  readonly IDX: number;
  /** Local 15: the backtrack target pc. */
  readonly PC1: number;
  /** Local 16: noMatch's return-0 flag. */
  readonly SHOULD_RETURN0: number;
  /** Local 17: save_reset's last capture index. */
  readonly RESET_END: number;
  /** Local 18: a count (ranges, back-reference length). */
  readonly N: number;
  /** Local 19: a range table position. */
  readonly TABLE_POS: number;
  /** Local 20: a test's result. */
  readonly MATCHED: number;
  /** Local 21: the \s range table. */
  readonly SPACE_TABLE: number;
  /** Local 22: the \S range table. */
  readonly NOT_SPACE_TABLE: number;
  /** Local 23: a first side-result (word boundary: the char before). */
  readonly V1: number;
  /** Local 24: a second side-result (word boundary: the char at). */
  readonly V2: number;
  /** Local 25: the body's capture count. */
  readonly CAPTURE_COUNT: number;
  /** Local 26: a register number. */
  readonly REG: number;
  /** Local 27: a loop split's limit operand. */
  readonly LIMIT: number;
  /** Local 28: a loop's new counter. */
  readonly NEW_COUNTER: number;
  /** Local 29: a loop index. */
  readonly I: number;
  /** Local 30: a back-reference capture's start. */
  readonly CAP_START: number;
  /** Local 31: a back-reference capture's end. */
  readonly CAP_END: number;
  /** Local 32: a candidate group's start capture. */
  readonly S0: number;
  /** Local 33: a candidate group's end capture. */
  readonly S1: number;
  /** Local 34: pc past the search prelude's `any`, or -1. */
  readonly PRELUDE_PC: number;
  /** Local 35: whether a back-reference sits inside a group it names. */
  readonly SELF_REF: number;
  /** The body under construction. */
  readonly c: Code;
  /** Local 36 (windowed only): the window's begin. */
  readonly WIN_BEGIN: number;
  /** Local 37 (windowed only): the window's end. */
  readonly WIN_END: number;
}

/** The closures failForms returns (each emits only when called). */
export interface FailForms {
  readonly unwindToType: (compareType: number, continueOnEqual: boolean) => void;
  readonly gotoNoMatch: (continueLoopDepth: number) => void;
  readonly failIf: (pushCondition: () => void, continueLoopDepth: number) => void;
  readonly failIfMidPair: (continueLoopDepth: number) => void;
}

/** The closures charForms returns (each emits only when called). */
export interface CharForms {
  readonly emitTestChar: (is32: boolean, ignoreCase: boolean) => ((continueLoopDepth: number) => void);
}

/** The closures captureForms returns (each emits only when called). */
export interface CaptureForms {
  readonly emitSaveCapture: (offsetBit: 0 | 1) => (() => void);
  readonly emitSaveReset: () => void;
}

/** The closures splitForms returns (each emits only when called). */
export interface SplitForms {
  readonly pushSplitEntry: (isNextFirst: boolean) => void;
  readonly emitSplit: (isNextFirst: boolean) => (() => void);
  readonly emitGoto: () => void;
}

/** The closures matchForms returns (each emits only when called). */
export interface MatchForms {
  readonly emitIsLineTerminator: (cLocal: number) => void;
  readonly emitDotOrAny: (isAny: boolean) => ((continueLoopDepth: number) => void);
  readonly emitPrev: (continueLoopDepth: number) => void;
  readonly emitRangeTest: (is32: boolean, ignoreCase: boolean) => ((continueLoopDepth: number) => void);
  readonly emitSpaceTest: (isNotSpace: boolean) => ((continueLoopDepth: number) => void);
}

/** The closures assertionForms returns (each emits only when called). */
export interface AssertionForms {
  readonly emitLineStart: (isMultiline: boolean) => ((continueLoopDepth: number) => void);
  readonly emitLineEnd: (isMultiline: boolean) => ((continueLoopDepth: number) => void);
  readonly emitWordBoundary: (isBoundary: boolean, ignoreCase: boolean) => ((continueLoopDepth: number) => void);
}

/** The closures registerForms returns (each emits only when called). */
export interface RegisterForms {
  readonly emitSetI32: () => void;
  readonly emitLoop: () => void;
  readonly emitSetCharPos: () => void;
  readonly emitCheckAdvance: (continueLoopDepth: number) => void;
  readonly emitLoopSplit: (isNextFirst: boolean, checkAdvance: boolean) => ((continueLoopDepth: number) => void);
}

/** The closures lookaheadForms returns (each emits only when called). */
export interface LookaheadForms {
  readonly emitLookaheadPush: (isNegative: boolean) => (() => void);
  readonly emitLookaheadMatch: () => void;
  readonly emitNegativeLookaheadMatch: (continueLoopDepth: number) => void;
}

/** The closures backReferenceForms returns (each emits only when called). */
export interface BackReferenceForms {
  readonly emitBackReference: (isBackward: boolean, ignoreCase: boolean) => ((continueLoopDepth: number) => void);
}

/** The frame of the steps after failForms. */
export interface ExecFailFrame extends ExecFrame, FailForms {}

/** The frame of the steps that also reuse pushSplitEntry (splitForms) or emitIsLineTerminator
 * (matchForms). */
export interface ExecSharedFrame extends ExecFailFrame, Pick<SplitForms, "pushSplitEntry">, Pick<MatchForms, "emitIsLineTerminator"> {}
