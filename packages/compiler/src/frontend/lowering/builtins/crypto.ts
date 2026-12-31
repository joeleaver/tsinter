/* node:crypto calls: composed hash chains, the module's functions and `randomInt`. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { own } from "../own.js";
import { locOf } from "../../program.js";
import { CRYPTO_CIPHERS, CRYPTO_CURVES, CRYPTO_HASHES } from "../crypto-tables.js";
import { constantValueOf } from "../exprs/literal-key.js";
import { droppableStatic } from "../exprs/operands.js";
import { evaluatedAround, foldedArgGuard } from "../exprs/literal-arg.js";
import { BOOL, BYTES_U8, F64, IrExpr, IrStmt, STRING, SrcLoc, arrayOf } from "../../../ir/nodes.js";
import { runsTestsOnly } from "../exprs/carried-tests.js";

/** The composed crypto pattern: `randomBytes(n).toString(enc)` lowers
   * as ONE string-producing libCall — the Buffer between the two calls
   * never exists at runtime. Only literal "hex"/"base64" encodings lower
   * (the runtime implements exactly those); everything else — including a
   * bare randomBytes(n) — fences with the Buffer story. Null when this
   * isn't a toString on a crypto.randomBytes call. */
  export function lowerCryptoComposedCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken || access.questionDotToken) return null;
    if (access.name.text === "digest") return lowerHashDigestChain(L, call, access);
    if (access.name.text !== "toString") return null;
    const recv = access.expression;
    if (!ts.isCallExpression(recv) || recv.questionDotToken) return null;
    if (!ts.isIdentifier(recv.expression)) return null;
    const bi = L.builtinImportOf(recv.expression);
    if (!bi || bi.module !== "crypto" || bi.member !== "randomBytes") return null;
    const loc = locOf(call);
    // Only the exact composed shape fuses — one size argument, one literal
    // "hex"/"base64" encoding. Anything else falls through (null): bare
    // randomBytes lowers to a real Buffer through the crypto table, and
    // the .toString rides the ordinary Buffer method lowering.
    if (recv.arguments.length !== 1) return null;
    const encNode = call.arguments[0];
    const encT = encNode ? L.typeOf(encNode) : undefined;
    if (
      call.arguments.length !== 1 ||
      !encT?.isStringLiteralType() ||
      (encT.value !== "hex" && encT.value !== "base64") ||
      // An encoding the text does not prove (S162 item 8) takes that
      // ordinary lowering too: it guards the name it really holds.
      constantValueOf(L, encNode!) !== encT.value
    ) {
      return null;
    }
    const size = L.lowerExprExpecting(recv.arguments[0]!, F64);
    const enc = L.lowerExprExpecting(encNode!, STRING);
    return { kind: "libCall", fn: "crypto.randomBytesToString", args: [size, enc], type: STRING, loc };
  }

/** The names the runtime hashes right, lower-case (Node folds case): it
 * takes a four-letter name for SHA-1 and any other for SHA-256, so the
 * longer spellings of SHA-1 are not here. */
const HASH_ALGORITHMS = ["sha256", "sha1", "sha-256", "sha2-256", "rsa-sha256"];

/** The composed hash chain — `createHash("sha256").update(data).digest("hex")`
   * — fused into ONE libCall: the Hash handle never materializes (no Hash
   * type exists in the value model), exactly the randomBytesToString
   * stance. Both import spellings reach here (the named `createHash(...)`
   * and the namespace `crypto.createHash(...)`). Once the chain is
   * recognized, the narrow forms FENCE with pointed hints instead of
   * falling to the generic member fence: sha256 is the lowered algorithm,
   * one string- or Buffer-typed update, hex digests. Null when the callee
   * isn't this chain at all (other Hash-typed code lands on the ordinary
   * Hash.<member> fences). */
  function lowerHashDigestChain(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    const updateCall = access.expression;
    if (!ts.isCallExpression(updateCall) || updateCall.questionDotToken) return null;
    const updAccess = updateCall.expression;
    if (
      !ts.isPropertyAccessExpression(updAccess) ||
      updAccess.questionDotToken ||
      updAccess.name.text !== "update"
    ) {
      return null;
    }
    const chCall = updAccess.expression;
    if (!ts.isCallExpression(chCall) || chCall.questionDotToken) return null;
    const callee = chCall.expression;
    const bi = ts.isIdentifier(callee)
      ? L.builtinImportOf(callee)
      : ts.isPropertyAccessExpression(callee)
        ? L.builtinMemberOf(callee)
        : null;
    if (!bi || bi.module !== "crypto" || bi.member !== "createHash") return null;
    const loc = locOf(call);
    const algT = chCall.arguments.length === 1 ? L.typeOf(chCall.arguments[0]!) : undefined;
    if (!algT?.isStringLiteralType() || (algT.value !== "sha256" && algT.value !== "sha1")) {
      L.noLowering(
        "createHash with this algorithm",
        chCall,
        'sha256 and sha1 are the lowered algorithms: createHash("sha256") ' +
          "(sha1 exists for the RFC 6455 Sec-WebSocket-Accept hash)",
      );
    }
    // (Whoever adds `update(data, inputEncoding)`: Node reads the bytes at
    // the update call, after BOTH its arguments evaluated, so the encoding's
    // evaluation may still write to them. Do not copy the bytes before it;
    // guardedHashDigest's copy is for DIGEST's encoding, which evaluates
    // after update has run.)
    if (updateCall.arguments.length !== 1) {
      L.noLowering(
        `Hash.update with ${updateCall.arguments.length} arguments`,
        updateCall,
        "one string or Buffer argument is the lowered update (input encodings have no lowering)",
      );
    }
    const encT = call.arguments.length === 1 ? L.typeOf(call.arguments[0]!) : undefined;
    if (!encT?.isStringLiteralType() || (encT.value !== "hex" && encT.value !== "base64")) {
      L.noLowering(
        "Hash.digest with this encoding",
        call,
        'hex and base64 are the lowered digests: .digest("hex") (the bare Buffer digest has no lowering)',
      );
    }
    const algNode = chCall.arguments[0]!;
    const encNode = call.arguments[0]!;
    if (constantValueOf(L, algNode) !== algT.value || constantValueOf(L, encNode) !== encT.value) {
      return guardedHashDigest(L, algNode, algT.value, updateCall.arguments[0]!, encNode, encT.value, loc);
    }
    // alg and enc are proven literals, so lowering them out of source
    // position observes nothing; the data lowers between them in its own
    // source order.
    const alg = L.lowerExprExpecting(algNode, STRING);
    // The data picks the runtime entry by its static type, the
    // fileURLToPath convention: strings hash their UTF-8 bytes (Node's
    // default input encoding), Buffers/typed arrays hash their bytes.
    const { fn, data } = lowerHashData(L, updateCall.arguments[0]!);
    const enc = L.lowerExprExpecting(encNode, STRING);
    return { kind: "libCall", fn, args: [alg, data, enc], type: STRING, loc };
  }

/** Hash.update's argument, and the runtime entry its static type picks. */
  function lowerHashData(L: Lowerer, dataNode: ts.Expression): { fn: "crypto.hashDigestBytes" | "crypto.hashDigestStr"; data: IrExpr } {
    const dataIr = L.mapTypeOf(L.typeOf(dataNode));
    if (dataIr?.kind === "bytes") return { fn: "crypto.hashDigestBytes", data: L.lowerExpr(dataNode) };
    if (dataIr?.kind === "string") return { fn: "crypto.hashDigestStr", data: L.lowerExprExpecting(dataNode, STRING) };
    L.noLowering(
      `Hash.update of '${dataIr ? L.fmt(dataIr) : L.checker.typeToString(L.typeOf(dataNode))}' values`,
      dataNode,
      "string and Buffer/Uint8Array inputs are the lowered update forms",
    );
  }

/** The hash chain whose algorithm or encoding the text does not prove
   * (SEMANTICS.md S162 item 8): the runtime tells the two of each apart by
   * length, so any other name would silently hash or encode as one of
   * them. Each step runs where Node runs it: createHash refuses its name
   * before the data evaluates, update takes the bytes before the encoding
   * does (a copy, where evaluating the encoding could write to them), and
   * digest looks at the encoding last. */
  function guardedHashDigest(L: Lowerer, algNode: ts.Expression, algName: string, dataNode: ts.Expression,
    encNode: ts.Expression, encName: string, loc: SrcLoc): IrExpr {
    const algGuard = foldedArgGuard(L, algNode, algName, HASH_ALGORITHMS, "the algorithm of createHash");
    const alg = algGuard?.value ?? L.lowerExprExpecting(algNode, STRING);
    const { fn, data } = lowerHashData(L, dataNode);
    const encGuard = foldedArgGuard(L, encNode, encName, ["hex", "base64"], "the encoding of Hash.digest");
    const enc = encGuard?.value ?? L.lowerExprExpecting(encNode, STRING);
    const encRuns = encGuard !== null && encGuard.bind.some((s) => !runsTestsOnly(s) && (s.kind !== "varDecl" || s.init === null || !droppableStatic(s.init)));
    const taken: IrExpr = data.type.kind === "bytes" && encRuns ? { kind: "bytesNew", source: data, bytesKind: "internal", type: data.type, loc } : data;
    const { stmts, before } = evaluatedAround(L, [taken], encGuard?.bind ?? [], [], loc);
    const all: IrStmt[] = [...(algGuard?.bind ?? []), ...(algGuard?.check ?? []), ...stmts, ...(encGuard?.check ?? [])];
    return { kind: "seqExpr", stmts: all, result: { kind: "libCall", fn, args: [alg, before[0]!, enc], type: STRING, loc }, type: STRING, loc };
  }

/** The node:crypto introspection statics — build-time constants of the
   * compiled runtime, baked at the call site (the http2.constants stance
   * extended to calls): getFips() answers 0 (no FIPS provider can ever
   * load into a compiled binary — Node's own answer for a non-FIPS
   * build), and getCiphers()/getHashes()/getCurves() answer Node v24's
   * name lists as fresh string[] literals. The lists are INTROSPECTION
   * data (Node's contract is "names the provider recognizes"); the
   * operations behind the names keep their per-member fences — a program
   * that probes the list and then constructs a cipher fences at the
   * construction site, never here. Null for other members (the dispatch
   * keeps trying). */
  export function lowerCryptoModuleCall(L: Lowerer, expr: ts.CallExpression,
    bi: { module: string; member: string },
    loc: SrcLoc,): IrExpr | null {
    if (bi.module !== "crypto") return null;
    if (bi.member === "randomInt") return lowerRandomIntCall(L, expr, loc);
    const LISTS: Record<string, readonly string[] | undefined> = {
      getCiphers: CRYPTO_CIPHERS,
      getHashes: CRYPTO_HASHES,
      getCurves: CRYPTO_CURVES,
    };
    const list = own(LISTS, bi.member);
    if (bi.member !== "getFips" && list === undefined) return null;
    if (expr.arguments.length !== 0) {
      L.noLowering(`crypto.${bi.member} with ${expr.arguments.length} arguments`, expr);
    }
    if (bi.member === "getFips") {
      return { kind: "numLit", value: 0, type: F64, loc };
    }
    return {
      kind: "arrayLit",
      elems: list!.map((s): IrExpr => ({ kind: "strLit", value: s, type: STRING, loc })),
      type: arrayOf(STRING),
      loc,
    };
  }

/** `crypto.randomInt(min, max)` with integer-literal bounds (paperclip's
   * worktree color): Node's own sampling — six CSPRNG bytes read big-endian,
   * redrawn while at or past the largest multiple of the range below
   * 2^48 - 1, then min + x % range. Bounds Node rejects, and the one-
   * argument and callback forms, refuse by name. */
  function lowerRandomIntCall(L: Lowerer, expr: ts.CallExpression, loc: SrcLoc): IrExpr {
    const lit = (e: ts.Expression | undefined): number | null => {
      if (e === undefined) return null;
      if (ts.isNumericLiteral(e)) return Number(e.text);
      if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(e.operand)) return -Number(e.operand.text);
      return null;
    };
    const min = lit(expr.arguments[0]);
    const max = lit(expr.arguments[1]);
    const RAND_MAX = 0xffff_ffff_ffff;
    if (
      expr.arguments.length !== 2 || min === null || max === null ||
      !Number.isSafeInteger(min) || !Number.isSafeInteger(max) || max <= min || max - min > RAND_MAX
    ) {
      L.noLowering("crypto.randomInt other than (min, max) integer literals Node accepts", expr);
    }
    const range = max! - min!;
    const randLimit = RAND_MAX - (RAND_MAX % range);
    const name = `%crypto.randomInt.${min}.${max}`;
    if (!L.liftedFns.some((f) => f.name === name)) {
      const n = (v: number): IrExpr => ({ kind: "numLit", value: v, type: F64, loc });
      const x: IrExpr = { kind: "varRef", localId: "x.0", type: F64, loc };
      L.liftedFns.push({
        name,
        params: [],
        returnType: F64,
        locals: [{ id: "x.0", name: "x", type: F64, mutable: true }],
        body: [
          { kind: "varDecl", localId: "x.0", init: n(0), loc },
          {
            kind: "while",
            cond: { kind: "boolLit", value: true, type: BOOL, loc },
            body: [
              {
                kind: "assign",
                localId: "x.0",
                value: {
                  kind: "bytesIntrinsic",
                  method: "readNumVar",
                  receiver: { kind: "libCall", fn: "crypto.randomBytes", args: [n(6)], type: BYTES_U8, loc },
                  args: [{ kind: "strLit", value: "ube", type: STRING, loc }, n(0), n(6)],
                  type: F64,
                  loc,
                },
                loc,
              },
              {
                kind: "if",
                cond: { kind: "bin", op: "<", left: x, right: n(randLimit), type: BOOL, loc },
                then: [{ kind: "return", value: { kind: "bin", op: "+", left: n(min!), right: { kind: "bin", op: "%", left: x, right: n(range), type: F64, loc }, type: F64, loc }, loc }],
                else_: null,
                loc,
              },
            ],
            loc,
          },
          { kind: "return", value: n(0), loc },
        ],
        loc,
      });
    }
    return { kind: "call", callee: name, args: [], type: F64, loc };
  }
