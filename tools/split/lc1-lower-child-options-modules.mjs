/* Unit LC1's module table (tools/split/lc1-lower-child-options.mjs): each
 * module of frontend/lowering/child-options/ (no extension) → its header
 * comment and the top-level declarations of lower-child-options.ts it
 * holds (a variable statement is named by its declarators joined with
 * commas). A module writes its declarations in their original order. The
 * original file's header (the reader's design) heads shared.ts, the
 * readers' shared plumbing. */
export const MODULES = {
  "shared": {
    header:
      "child_process option records as run-time VALUES (WasmGC lanes).\n" +
      " *\n" +
      " * An options argument that is not a plain literal — a typed const or\n" +
      " * parameter (`ExecFileOptions`, `SpawnOptions`, ... — types.ts's\n" +
      " * NODE_OPTION_RECORDS), a spread with overrides (`{ ...options, encoding:\n" +
      " * \"utf8\" }`), a nullable record (`options?: ExecFileOptions | null`) —\n" +
      " * lowers to the record value itself, and an interned helper reads each\n" +
      " * member at run time: the supported ones drive the call, the documented\n" +
      " * no-ops are skipped, and an unsupported member that is PRESENT (not\n" +
      " * undefined) ends the program by name (SEMANTICS.md S122). Members a call\n" +
      " * family ignores in Node (execFile passes only cwd, env, gid, shell,\n" +
      " * signal, uid, windowsHide and windowsVerbatimArguments to its child) are\n" +
      " * ignored here too.\n" +
      " *\n" +
      " * The promisified execFile also builds its rejection here, at the IR\n" +
      " * level, with Node's properties (SEMANTICS.md S134): a command failure is\n" +
      " * \"Command failed: <cmd>\\n<stderr>\" with code (the exit status, or null),\n" +
      " * killed, signal, cmd, stdout and stderr; a spawn failure is \"spawn <file>\n" +
      " * <CODE>\" with errno, code, syscall, path, spawnargs, cmd, stdout and\n" +
      " * stderr. The members ride the error's dynamic value (dyn.keySet), and\n" +
      " * the exec-error member reads (lowerExecErrorMember) read them back.\n" +
      " *\n" +
      " * This module: the plumbing every reader shares (the lifted-body\n" +
      " * builder Fn, the IR shorthands, the S122 fence optionFence, the arm\n" +
      " * dispatch onArms, optionsRecordOf) and the options argument as a\n" +
      " * run-time value (isRuntimeOptionsArg, lowerOptionsValue); the readers\n" +
      " * are the other modules of this directory.",
    decls: [
      "ERROR_T", "siteKey", "Fn", "str", "num", "bool", "ref", "cat", "strEq", "and", "or", "assign", "ifs",
      "lib", "dynOf", "unitDyn", "optionFence", "armsOf", "ArmHandler", "onArms", "optionsRecordOf",
      "isRuntimeOptionsArg", "lowerOptionsValue",
    ],
  },
  "exec-file-norm": {
    header:
      "The promisified execFile's options reader: the normalized options\n" +
      " * record every %execFileAsync helper takes (execNormShape, and\n" +
      " * execNormLiteral for the literal path) and the interned run-time\n" +
      " * reader of one options type (execFileNormHelper, with the members it\n" +
      " * reads in execFileMemberStmts).",
    decls: ["execNormShape", "execNormLiteral", "execFileMemberStmts", "execFileNormHelper"],
  },
  "exec-file-async": {
    header:
      "The promisified execFile's settlement: the interned async helper\n" +
      " * (execFileAsyncValueHelper — the options read, the child, and Node's\n" +
      " * resolution or rejection with its properties, SEMANTICS.md S134), the\n" +
      " * result fields' output representations (outKindOf, outValue), and the\n" +
      " * call over an options value (execFileAsyncValueCall).",
    decls: ["OutKind", "outKindOf", "outValue", "execFileAsyncValueHelper", "execFileAsyncValueCall", "unionOf"],
  },
  "spawn": {
    header:
      "spawn over an options value: the members spawn reads\n" +
      " * (spawnMemberStmts), the interned reader (spawnValueHelper) and its\n" +
      " * call (spawnValueCall).",
    decls: ["spawnMemberStmts", "spawnValueHelper", "spawnValueCall"],
  },
  "exec-sync": {
    header:
      "execSync / execFileSync over an options value: the members they read\n" +
      " * as the cp.execSync arguments (execSyncMemberStmts), the interned\n" +
      " * reader (execSyncValueHelper) and its call (execSyncValueCall).",
    decls: ["execSyncMemberStmts", "execSyncValueHelper", "execSyncValueCall"],
  },
  "encoding": {
    header:
      "An explicit `encoding: undefined` on the async exec options\n" +
      " * (SEMANTICS.md S134 (b)): the object-literal check\n" +
      " * (checkedExecEncodingLiteral), the scan that refuses later writes of\n" +
      " * such a key (refuseEncodingWrites), and the execFile reader's\n" +
      " * present-key test (encodingKeyPresent).",
    decls: [
      "ASYNC_EXEC_OPTION_RECORDS", "mayBeUndefined", "isAsyncExecEncodingDecl", "checkedExecEncodingLiteral",
      "encodingPresentHelper", "scannedEncodingWrites", "refuseEncodingWrites", "encodingKeyPresent",
    ],
  },
  "exec-error": {
    header:
      "The exec error's own member reads (cmd, killed, code, signal, stdout,\n" +
      " * stderr), off the error's dynamic value: lowerExecErrorMember and its\n" +
      " * interned helper.",
    decls: ["EXEC_ERROR_MEMBERS", "isExecErrorMember", "lowerExecErrorMember", "execErrMemberHelper"],
  },
};

/* Modules that stay over eslint.config.mjs's SIZE_CEILING, and why: none
 * (the largest declaration, execFileAsyncValueHelper, is 223 lines). */
export const OVERSIZE_REASONS = {};
