/* Assembler part: the lazy builders of text: URLs, querystring, IDNA,
 * URI coding, dates, string decoding, case mapping, collation and
 * regular expressions.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrType, arrayOf, STRING, F64 as IR_F64 } from "../../../../ir/nodes.js";
import { UrlBuilder } from "../../url.js";
import { UrlEngine } from "../../url-whatwg.js";
import { QsBuilder } from "../../querystring.js";
import { IdnaBuilder } from "../../url-idna.js";
import { UriBuilder } from "../../uri.js";
import { DateBuilder } from "../../date.js";
import { A } from "../../asm.js";
import { CasingBuilder } from "../../casing.js";
import { CollationBuilder } from "../../collation.js";
import { RegexBuilder } from "../../regex-value.js";
import { RegexStateBuilder } from "../../regex-state.js";
import { RegexInterpreterBuilder } from "../../regex-interpreter.js";
import { RegexCompilerBuilder } from "../../regex-compiler.js";
import { StrdecBuilder } from "../../strdec.js";
import { EXC_STR } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartAccessors } from "../../../../partial-class/install-part.js";

export const buildersTextPart = {
  /** increment 23 P3, rider 2's own builder (a fresh file, per the lead's
   * ruling: the force-emit testability paid for itself twice already this
   * increment). */
  get url(): UrlBuilder {
    this.urlField ??= new UrlBuilder(this.mb, {
      strRef: () => this.strRef,
      strType: () => this.strType,
      lit: (c, s) => this.pushStrLitInto(c, s),
      // NO `emitUnwind()` here (the SAME gotcha builders/async.ts's own
      // `setUncaughtError` documents): url.ts's own functions are
      // hand-built via `mb.declareFunc`/`mb.setBody`, never walked as an
      // IrFunction, so `this.fn` is whatever UNRELATED function happens
      // to be "current" at module-build time — `emitUnwind`'s own
      // placeholder-push reads `this.fn.fn.returnType`, the wrong type
      // entirely. `emitSetCellError` alone has no such dependency (pure
      // globals + the passed `c`); url.ts pushes its OWN return-type-
      // correct placeholder and `return_`s itself, right where it is
      // already about to for every other may-throw site in that file.
      setCellError: (c, className, name, pushMessage, codeLit) =>
        this.emitSetCellError(c, className, name, pushMessage, codeLit),
    });
    return this.urlField;
  },

  /** INC-29 U3: the WHATWG URL engine (url-whatwg.ts, Node's ada) and
   * its domain-to-ASCII (url-idna.ts). */
  get urlEngine(): UrlEngine {
    this.urlEngineField ??= new UrlEngine(this.mb, {
      strRef: () => this.strRef,
      strType: () => this.strType,
      lit: (c, s) => this.pushStrLitInto(c, s),
      setCellError: (c, className, name, pushMessage, codeLit) => this.emitSetCellError(c, className, name, pushMessage, codeLit),
      excKind: () => this.exc().kindG,
      decodeUriComponent: () => this.uri.decodeUriComponentHelper(),
      resolve1: () => this.urlResolve1Fn(),
      strVec: () => this.strVecInfo(),
      strVecVec: () => this.vecInfoFor(arrayOf(arrayOf(STRING)) as IrType & { kind: "array" }, undefined)!,
      idnaToAscii: () => this.idna.toAsciiFn(),
    });
    return this.urlEngineField;
  },

  /** node:querystring (querystring.ts, Node's lib/querystring.js). */
  get qs(): QsBuilder {
    this.qsField ??= new QsBuilder(this.mb, {
      strRef: () => this.strRef,
      strType: () => this.strType,
      url: () => this.urlEngine,
      lit: (c, s) => this.pushStrLitInto(c, s),
      setCellError: (c, className, name, pushMessage, codeLit) => this.emitSetCellError(c, className, name, pushMessage, codeLit),
      excKind: () => this.exc().kindG,
      f64ToStr: () => this.f64ToStrHelper(),
      dyn: () => this.dyn,
    });
    return this.qsField;
  },

  get idna(): IdnaBuilder {
    this.idnaField ??= new IdnaBuilder(this.mb, () => this.urlEngine.B8);
    return this.idnaField;
  },

  /** INC-25 pass P5's own builder (uri.ts) — the "str.*" URI-codec/
   * base64 family, a structurally new subsystem (CP1 §8), distinct from
   * url.ts's file-URL parser above despite both throwing the tier's
   * "no URIError class, throw by literal name" shape. */
  get uri(): UriBuilder {
    this.uriField ??= new UriBuilder(this.mb, {
      strRef: () => this.strRef,
      strType: () => this.strType,
      lit: (c, s) => this.pushStrLitInto(c, s),
      throwError: (c, className, name, pushMessage) => this.emitSetCellError(c, className, name, pushMessage, null),
      hexVal: () => this.url.hexValHelper(),
      dynRef: () => this.dyn.dynRef(),
      dynToStr: () => this.dyn.toStr(),
    });
    return this.uriField;
  },

  /** INC-25 pass P6's own builder (date.ts) — `date.toISOString` /
   * `date.parseGetTime` / `date.utc`'s shared civil-calendar arithmetic
   * and the parser's own two grammars. `intl.numFormatEnUs` and
   * `perf.now` are NOT here — they follow `toExponentialHelper`'s own
   * precedent (private emitter.ts methods, sharing numfmt.ts's d2d /
   * ensureRyuTables, and a 3-instruction inline for perf.now — CP1 §(j)). */
  get date(): DateBuilder {
    this.dateField ??= new DateBuilder(this.mb, {
      strRef: () => this.strRef,
      strType: () => this.strType,
      tzCall: () => this.tzCallFunc,
      namedTrap: (c, message) => {
        const exc = this.exc();
        this.pushStrLitInto(c, message);
        c.globalSet(exc.refG);
        c.i32Const(EXC_STR);
        c.globalSet(exc.kindG);
        c.call(this.reportUncaughtHelper());
      },
    });
    return this.dateField;
  },

  get strdec(): StrdecBuilder {
    this.strdecField ??= new StrdecBuilder(this.mb, {
      strRef: () => this.strRef,
      strEq: () => this.strEqHelper(),
      pushStrLit: (c, value) => this.pushStrLitInto(c, value),
      bytesType: () => this.bytesB.bytesType(),
      allocBytes: (c, kind) => this.bytesB.alloc(c, kind),
      bufType: () => this.bytesB.bufType(),
      toStr: (enc) => this.bytesB.toStrHelper(enc),
    });
    return this.strdecField;
  },

  /** ECMA Default Case Conversion (casing.ts) — self-contained over
   * mb + strType alone, no cross-builder deps (unlike strs above, it
   * needs no vecStr-style injection). */
  get casing(): CasingBuilder {
    this.casingField ??= new CasingBuilder(this.mb, this.strType);
    return this.casingField;
  },

  /** localeCompare's root collation (collation.ts): its tables enter the
   * module only when a program compares. */
  get collation(): CollationBuilder {
    this.collationField ??= new CollationBuilder(this.mb, this.strType, (c, m) => this.emitNamedTrap(c, m));
    return this.collationField;
  },

  /** The regex VALUE struct + literal interning (regex-value.ts, P1's
   * own dormant builder — P2's first wiring step per the recorded
   * scoping ruling). Self-contained over mb + strType, matching
   * casing's own shape. */
  get regex(): RegexBuilder {
    this.regexField ??= new RegexBuilder(this.mb, this.strType);
    return this.regexField;
  },

  /** The regex INTERPRETER (regex-interpreter.ts, P1's own dormant
   * engine) — exec()'s own home. Shares ONE CasingBuilder instance
   * with `casing` above via the injectedCasing constructor param (P1's
   * own dedup ruling, MEASURED at 978 bytes of duplicated code
   * avoided — regex-interpreter.ts's own constructor doc). */
  get regexInterp(): RegexInterpreterBuilder {
    // this.regex.bcType FIRST (forces RegexBuilder's construction if it
    // hasn't happened yet) — the interpreter must accept the SAME
    // nominal bytecode array type the builder's %w.re.Regex struct
    // stores, or a struct.get'd bytecode ref fails WasmGC validation
    // against the interpreter's own self-built type. See
    // RegexInterpreterBuilder's own injectedBcType doc comment.
    this.regexInterpField ??= new RegexInterpreterBuilder(this.mb, this.strType, this.casing, this.regex.bcType, this.strViewsLive);
    return this.regexInterpField;
  },

  /** Board #301: the stateful regex methods (regex-state.ts). */
  get regexState(): RegexStateBuilder {
    if (this.regexStateField === null) {
      const rowVec = this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!;
      const rowsVec = this.vecInfoFor(arrayOf(arrayOf(STRING)) as IrType & { kind: "array" }, undefined)!;
      const numVec = this.vecInfoFor(arrayOf(IR_F64) as IrType & { kind: "array" }, undefined)!;
      this.regexStateField = new RegexStateBuilder({
        mb: this.mb,
        strT: this.strType,
        re: this.regex,
        interp: this.regexInterp,
        vecs: this.vecs,
        rowVec,
        rowsVec,
        numVec,
        ...(this.undefSlots ? { undefCaps: true } : {}),
        slice: () => this.strs.slice(),
        join: () => this.vecs.join(rowVec, this.strRef),
        getSubstitution: () => this.getSubstitutionHelper(),
        indexOf: () => this.strs.indexOf(),
        ...(this.strViewsLive
          ? {
              views: {
                span: () => this.slices.span(),
                window: (a: A, x: number, b: number, off: number, len: number) => this.slices.window(a, x, b, off, len),
              },
            }
          : {}),
      });
    }
    return this.regexStateField;
  },

  /** Unit P1: the run-time RegExp compiler (regex-compiler.ts), built only
   * when a `new RegExp` argument does not fold at compile time. It shares
   * the regex value's types and the interpreter's canonicalize. */
  get regexCompiler(): RegexCompilerBuilder {
    this.regexCompilerField ??= new RegexCompilerBuilder(this.mb, this.strType, this.regex, () => this.regexInterp.regexCanonicalize());
    return this.regexCompilerField;
  },
} satisfies ThisType<Assembler> & PartAccessors;

declare module "../../emitter.js" {
  interface Assembler {
    readonly url: (typeof buildersTextPart)["url"];
    readonly urlEngine: (typeof buildersTextPart)["urlEngine"];
    readonly qs: (typeof buildersTextPart)["qs"];
    readonly idna: (typeof buildersTextPart)["idna"];
    readonly uri: (typeof buildersTextPart)["uri"];
    readonly date: (typeof buildersTextPart)["date"];
    readonly strdec: (typeof buildersTextPart)["strdec"];
    readonly casing: (typeof buildersTextPart)["casing"];
    readonly collation: (typeof buildersTextPart)["collation"];
    readonly regex: (typeof buildersTextPart)["regex"];
    readonly regexInterp: (typeof buildersTextPart)["regexInterp"];
    readonly regexState: (typeof buildersTextPart)["regexState"];
    readonly regexCompiler: (typeof buildersTextPart)["regexCompiler"];
  }
}
