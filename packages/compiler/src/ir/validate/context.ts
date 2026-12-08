/* CheckCx: what the check segments read of validateFunction. */
import type {
  IrClassDef,
  IrExpr,
  IrFunction,
  IrGlobal,
  IrModule,
  IrRecordShape,
  IrStmt,
  IrType,
  IrUnionDef,
  SrcLoc,
} from "../nodes.js";

/** What the check segments (ir/validate/expr-*.ts, libcall-*.ts, stmt-*.ts)
 * read of validateFunction's parameters and bindings: one per function
 * validated, built once every binding it lists holds its final value (none
 * is ever reassigned). */
export interface CheckCx {
  fn: IrFunction;
  functions: Map<string, IrFunction>;
  ffiByName: Map<string, NonNullable<IrModule["ffiImports"]>[number]>;
  classes: Map<string, IrClassDef>;
  records: Map<string, IrRecordShape>;
  unions: Map<string, IrUnionDef>;
  globals: Map<string, IrGlobal>;
  undefSlots: boolean;
  locals: Map<string, IrFunction["locals"][number]>;
  err: (message: string, loc: SrcLoc) => number;
  isStrictSubclass: (sub: string, sup: string) => boolean;
  hierarchy: Set<string>;
  expectType: (expr: IrExpr, want: IrType, what: string) => void;
  checkTruthyUnion: (unionId: string, loc: SrcLoc) => void;
  activeChains: Map<string, IrType>;
  checkExpr: (e: IrExpr) => void;
  checkStmt: (s: IrStmt) => void;
}
