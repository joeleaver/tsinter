/* Assembler part: String.prototype.replace's GetSubstitution, the
 * `$`-rules of a replacement template over one exec() result.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrType, arrayOf, STRING } from "../../../../ir/nodes.js";
import { Code } from "../../code.js";
import { I32, type ValType } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const stringsSubstitutionPart = {
  /** GetSubstitution (ECMA-262 21.2.5.11), transcribed directly from
   * quickjs.c's own js_string___GetSubstitution (packages/runtime/
   * vendor/quickjs-ng/quickjs.c:46945-47051) — not reconstructed from
   * spec prose. Scans `template` for `$`-rules, pushing each literal
   * span or substituted piece onto a growable string[] (this.vecs' own
   * newLen/pushOne, the SAME infra split()'s own case already uses),
   * then join("")s them into one result. matchStart/matchEnd/
   * captureOut/captureCount/groupNames all come from ONE already-
   * completed exec() call — this function only READS them, never
   * calls exec() itself, so it is shared by both replace's per-match
   * loop and any other future caller with a completed match in hand.
   *
   * $<name> RESOLUTION, the one rule the C reference's flat captures-
   * array signature hides: a genuine ES2025 duplicate-named-group
   * pattern (`(?<n>x)|(?<n>y)`, exercised by 2609's own "14px 9em"
   * case) can have TWO capture indices sharing one name; Node's own
   * `groups` object resolves to whichever one PARTICIPATED (measured
   * directly against live Node: "14px 9em".replace(/(?<n>\d+)px|(?<n>
   * \d+)em/g, "[$<n>]") -> "[14] [9]", never blank) — the SAME "find
   * the SET candidate among n possible indices" search P1's own
   * backRefCompare already uses for \k<name> (its own doc comment),
   * mirrored here for $<name>. An UNDECLARED name (no groupNames entry
   * matches at all) substitutes EMPTY, not literal — measured directly
   * too ("a".replace(/(?<x>a)/, "[$<x>][$<nope>]") -> "[a][]"): the
   * pattern HAS named groups (so $< is not a blanket literal), the
   * name just isn't a key on the `groups` object, and JS property
   * lookup answers `undefined` -> empty, same as a real nonparticipating
   * group. Literal fallback for `$<...>` is ONLY for a pattern with NO
   * named groups at all (groupNames itself null) or an UNTERMINATED
   * $<name (no closing >) — never for a merely-unknown name. */
  getSubstitutionHelper(): number {
    if (this.getSubstitutionField !== null) return this.getSubstitutionField;
    const strRefT = this.strRef;
    const capRefT: ValType = { kind: "ref", nullable: true, typeIndex: this.regexInterp.capType };
    const gnRefT: ValType = { kind: "ref", nullable: true, typeIndex: this.regex.strArrType };
    const vecInfo = this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!;
    const vecRefT = this.vecs.vecRef(vecInfo);
    const idx = this.mb.declareFunc(
      this.mb.funcType([strRefT, I32, I32, capRefT, I32, gnRefT, strRefT], [strRefT]),
      "%w.re.getSubstitution",
    );
    this.getSubstitutionField = idx;
    const SUBJECT = 0;
    const MATCH_START = 1;
    const MATCH_END = 2;
    const CAPTURE_OUT = 3;
    const CAPTURE_COUNT = 4;
    const GROUP_NAMES = 5;
    const TEMPLATE = 6;
    const PIECES = 7;
    const LEN = 8;
    const I = 9;
    const J = 10;
    const CH = 11;
    const CONSUMED = 12;
    const K = 13;
    const C1 = 14;
    const K1 = 15;
    const GI = 16;
    const NAME_END = 17;
    const NAME_STR = 18;
    const START = 19; // capture start (both digit- and name-rule resolution); the matching end offset is read inline where needed, never stashed in its own local
    const c = new Code();

    c.localGet(TEMPLATE);
    c.arrayLen();
    c.localSet(LEN);
    // Board #291 fast path: a template with no '$' before its last
    // character has no rule to dispatch (a trailing lone '$' is literal —
    // the main loop's own stop condition below), so the substitution IS
    // the template: answer it without building and joining a pieces
    // vector once per match. Strings are immutable; sharing is unobservable.
    c.i32Const(0);
    c.localSet(J);
    c.block();
    c.loop();
    c.localGet(J);
    c.i32Const(1);
    c.i32Add();
    c.localGet(LEN);
    c.i32GeS();
    c.ifVoid();
    c.localGet(TEMPLATE);
    c.return_();
    c.end();
    c.localGet(TEMPLATE);
    c.localGet(J);
    c.arrayGetU(this.strType);
    c.i32Const(0x24); // '$'
    c.i32Eq();
    c.brIf(1);
    c.localGet(J);
    c.i32Const(1);
    c.i32Add();
    c.localSet(J);
    c.br(0);
    c.end();
    c.end();

    c.f64Const(0);
    c.call(this.vecs.newLen(vecInfo));
    c.localSet(PIECES);
    c.i32Const(0);
    c.localSet(I);

    // Main scan loop: find the next '$', handle its rule, repeat.
    c.block();
    c.loop();
    {
      // J = indexOf('$', I) — a raw char scan (the SAME shape as the
      // reference's own string_indexof_char, not a general substring
      // search: this is a single-character probe).
      c.localGet(I);
      c.localSet(J);
      c.block();
      c.loop();
      c.localGet(J);
      c.localGet(LEN);
      c.i32GeS();
      c.brIf(1); // J >= LEN: stop, not found
      c.localGet(TEMPLATE);
      c.localGet(J);
      c.arrayGetU(this.strType);
      c.i32Const(0x24); // '$'
      c.i32Eq();
      c.brIf(1); // found
      c.localGet(J);
      c.i32Const(1);
      c.i32Add();
      c.localSet(J);
      c.br(0);
      c.end(); // inner loop
      c.end(); // inner block

      // Not found, OR '$' is the LAST character (nothing to dispatch
      // on): stop the main loop — the trailing literal flush after it
      // handles both cases identically (concat(rp, i, rp.len)).
      c.localGet(J);
      c.localGet(LEN);
      c.i32GeS();
      c.localGet(J);
      c.i32Const(1);
      c.i32Add();
      c.localGet(LEN);
      c.i32GeS();
      c.i32Or();
      c.brIf(1);

      // Flush template[I, J) as a literal piece (may be empty — skip
      // the push when so, matching concat's own no-op on a zero span).
      c.localGet(J);
      c.localGet(I);
      c.i32GtS();
      c.ifVoid();
      c.localGet(PIECES);
      c.localGet(TEMPLATE);
      c.localGet(I);
      c.f64ConvertI32S();
      c.localGet(J);
      c.f64ConvertI32S();
      c.call(this.strs.slice());
      c.call(this.vecs.pushOne(vecInfo));
      c.end();

      // Read the rule character right after '$'; default CONSUMED is
      // past both '$' and this character — every rule below either
      // keeps that or extends it further.
      c.localGet(TEMPLATE);
      c.localGet(J);
      c.i32Const(1);
      c.i32Add();
      c.arrayGetU(this.strType);
      c.localSet(CH);
      c.localGet(J);
      c.i32Const(2);
      c.i32Add();
      c.localSet(CONSUMED);

      c.localGet(CH);
      c.i32Const(0x24); // '$'
      c.i32Eq();
      c.ifVoid();
      {
        c.localGet(PIECES);
        this.pushStrLitInto(c, "$");
        c.call(this.vecs.pushOne(vecInfo));
        c.localGet(CONSUMED);
        c.localSet(I);
      }
      c.else_();
      c.localGet(CH);
      c.i32Const(0x26); // '&'
      c.i32Eq();
      c.ifVoid();
      {
        c.localGet(PIECES);
        c.localGet(SUBJECT);
        c.localGet(MATCH_START);
        c.f64ConvertI32S();
        c.localGet(MATCH_END);
        c.f64ConvertI32S();
        c.call(this.strs.slice());
        c.call(this.vecs.pushOne(vecInfo));
        c.localGet(CONSUMED);
        c.localSet(I);
      }
      c.else_();
      c.localGet(CH);
      c.i32Const(0x60); // '`'
      c.i32Eq();
      c.ifVoid();
      {
        c.localGet(PIECES);
        c.localGet(SUBJECT);
        c.f64Const(0);
        c.localGet(MATCH_START);
        c.f64ConvertI32S();
        c.call(this.strs.slice());
        c.call(this.vecs.pushOne(vecInfo));
        c.localGet(CONSUMED);
        c.localSet(I);
      }
      c.else_();
      c.localGet(CH);
      c.i32Const(0x27); // "'"
      c.i32Eq();
      c.ifVoid();
      {
        c.localGet(PIECES);
        c.localGet(SUBJECT);
        c.localGet(MATCH_END);
        c.f64ConvertI32S();
        c.localGet(SUBJECT);
        c.arrayLen();
        c.f64ConvertI32S();
        c.call(this.strs.slice());
        c.call(this.vecs.pushOne(vecInfo));
        c.localGet(CONSUMED);
        c.localSet(I);
      }
      c.else_();
      c.localGet(CH);
      c.i32Const(0x30); // '0'
      c.i32GeU();
      c.localGet(CH);
      c.i32Const(0x3a); // '9'+1
      c.i32LtU();
      c.i32And();
      c.ifVoid();
      {
        // Digit rule — one digit, with a validated two-digit lookahead.
        c.localGet(CH);
        c.i32Const(0x30);
        c.i32Sub();
        c.localSet(K);
        c.localGet(CONSUMED);
        c.localGet(LEN);
        c.i32LtS();
        c.ifVoid();
        c.localGet(TEMPLATE);
        c.localGet(CONSUMED);
        c.arrayGetU(this.strType);
        c.localSet(C1);
        c.localGet(C1);
        c.i32Const(0x30);
        c.i32GeU();
        c.localGet(C1);
        c.i32Const(0x3a);
        c.i32LtU();
        c.i32And();
        c.ifVoid();
        c.localGet(K);
        c.i32Const(10);
        c.i32Mul();
        c.localGet(C1);
        c.i32Const(0x30);
        c.i32Sub();
        c.i32Add();
        c.localSet(K1);
        c.localGet(K1);
        c.i32Const(1);
        c.i32GeS();
        c.localGet(K1);
        c.localGet(CAPTURE_COUNT);
        c.i32LtS();
        c.i32And();
        c.ifVoid();
        c.localGet(K1);
        c.localSet(K);
        c.localGet(CONSUMED);
        c.i32Const(1);
        c.i32Add();
        c.localSet(CONSUMED);
        c.end(); // k1 in-range
        c.end(); // c1 is a digit
        c.end(); // consumed < len

        c.localGet(K);
        c.i32Const(1);
        c.i32GeS();
        c.localGet(K);
        c.localGet(CAPTURE_COUNT);
        c.i32LtS();
        c.i32And();
        c.ifVoid();
        {
          c.localGet(PIECES);
          c.localGet(CAPTURE_OUT);
          c.localGet(K);
          c.i32Const(2);
          c.i32Mul();
          c.arrayGet(this.regexInterp.capType);
          c.localSet(START);
          c.localGet(START);
          c.i32Const(-1);
          c.i32Eq();
          c.ifResult(strRefT);
          this.pushStrLitInto(c, "");
          c.else_();
          c.localGet(SUBJECT);
          c.localGet(START);
          c.f64ConvertI32S();
          c.localGet(CAPTURE_OUT);
          c.localGet(K);
          c.i32Const(2);
          c.i32Mul();
          c.i32Const(1);
          c.i32Add();
          c.arrayGet(this.regexInterp.capType);
          c.f64ConvertI32S();
          c.call(this.strs.slice());
          c.end();
          c.call(this.vecs.pushOne(vecInfo));
        }
        c.else_();
        {
          // norep: out of range (or 0) — the '$' plus digit(s) literally.
          c.localGet(PIECES);
          c.localGet(TEMPLATE);
          c.localGet(J);
          c.f64ConvertI32S();
          c.localGet(CONSUMED);
          c.f64ConvertI32S();
          c.call(this.strs.slice());
          c.call(this.vecs.pushOne(vecInfo));
        }
        c.end();
        // Both the in-range and norep arms above consume exactly
        // through CONSUMED (the norep arm's own literal span ALSO ends
        // there — it only differs in what gets pushed, not how far the
        // scan advances).
        c.localGet(CONSUMED);
        c.localSet(I);
      }
      c.else_();
      c.localGet(CH);
      c.i32Const(0x3c); // '<'
      c.i32Eq();
      c.localGet(GROUP_NAMES);
      c.refIsNull();
      c.i32Eqz();
      c.i32And();
      c.ifVoid();
      {
        // $<name> — find the closing '>' from CONSUMED (right after '<').
        c.localGet(CONSUMED);
        c.localSet(NAME_END);
        c.block();
        c.loop();
        c.localGet(NAME_END);
        c.localGet(LEN);
        c.i32GeS();
        c.brIf(1); // unterminated: NAME_END lands at LEN
        c.localGet(TEMPLATE);
        c.localGet(NAME_END);
        c.arrayGetU(this.strType);
        c.i32Const(0x3e); // '>'
        c.i32Eq();
        c.brIf(1); // found
        c.localGet(NAME_END);
        c.i32Const(1);
        c.i32Add();
        c.localSet(NAME_END);
        c.br(0);
        c.end();
        c.end();

        c.localGet(NAME_END);
        c.localGet(LEN);
        c.i32GeS();
        c.ifVoid();
        {
          // Unterminated $<name — norep: literal "$<".
          c.localGet(PIECES);
          c.localGet(TEMPLATE);
          c.localGet(J);
          c.f64ConvertI32S();
          c.localGet(CONSUMED);
          c.f64ConvertI32S();
          c.call(this.strs.slice());
          c.call(this.vecs.pushOne(vecInfo));
          c.localGet(CONSUMED);
          c.localSet(I);
        }
        c.else_();
        {
          c.localGet(TEMPLATE);
          c.localGet(CONSUMED);
          c.f64ConvertI32S();
          c.localGet(NAME_END);
          c.f64ConvertI32S();
          c.call(this.strs.slice());
          c.localSet(NAME_STR);
          // Scan groupNames (length CAPTURE_COUNT-1, entry k names
          // capture index k+1) for a match, preferring a PARTICIPATING
          // duplicate over a nonparticipating one — backRefCompare's
          // own "find the SET candidate" shape, mirrored per this
          // function's own doc comment.
          c.i32Const(-1);
          c.localSet(K); // -1: no matching name found at all
          c.i32Const(0);
          c.localSet(GI);
          c.block();
          c.loop();
          c.localGet(GI);
          c.localGet(CAPTURE_COUNT);
          c.i32Const(1);
          c.i32Sub();
          c.i32GeS();
          c.brIf(1); // GI >= captureCount-1: done scanning
          c.localGet(GROUP_NAMES);
          c.localGet(GI);
          c.arrayGet(this.regex.strArrType);
          c.localGet(NAME_STR);
          c.call(this.strEqHelper());
          c.ifVoid();
          {
            c.localGet(CAPTURE_OUT);
            c.localGet(GI);
            c.i32Const(1);
            c.i32Add();
            c.i32Const(2);
            c.i32Mul();
            c.arrayGet(this.regexInterp.capType);
            c.localSet(START);
            c.localGet(START);
            c.i32Const(-1);
            c.i32Eq();
            c.ifVoid();
            {
              // Nonparticipating candidate: remember only if nothing
              // else has been remembered yet (a LATER duplicate might
              // still be the participating one).
              c.localGet(K);
              c.i32Const(-1);
              c.i32Eq();
              c.ifVoid();
              c.localGet(GI);
              c.i32Const(1);
              c.i32Add();
              c.localSet(K);
              c.end();
            }
            c.else_();
            {
              // Participating: definitive, stop scanning.
              c.localGet(GI);
              c.i32Const(1);
              c.i32Add();
              c.localSet(K);
              c.br(3); // out of both the name-scan loop and its block
            }
            c.end();
          }
          c.end();
          c.localGet(GI);
          c.i32Const(1);
          c.i32Add();
          c.localSet(GI);
          c.br(0);
          c.end(); // name-scan loop
          c.end(); // name-scan block

          c.localGet(PIECES);
          c.localGet(K);
          c.i32Const(-1);
          c.i32Eq();
          c.ifResult(strRefT);
          this.pushStrLitInto(c, "");
          c.else_();
          c.localGet(CAPTURE_OUT);
          c.localGet(K);
          c.i32Const(2);
          c.i32Mul();
          c.arrayGet(this.regexInterp.capType);
          c.localSet(START);
          c.localGet(START);
          c.i32Const(-1);
          c.i32Eq();
          c.ifResult(strRefT);
          this.pushStrLitInto(c, "");
          c.else_();
          c.localGet(SUBJECT);
          c.localGet(START);
          c.f64ConvertI32S();
          c.localGet(CAPTURE_OUT);
          c.localGet(K);
          c.i32Const(2);
          c.i32Mul();
          c.i32Const(1);
          c.i32Add();
          c.arrayGet(this.regexInterp.capType);
          c.f64ConvertI32S();
          c.call(this.strs.slice());
          c.end();
          c.end();
          c.call(this.vecs.pushOne(vecInfo));

          c.localGet(NAME_END);
          c.i32Const(1);
          c.i32Add();
          c.localSet(I);
        }
        c.end(); // unterminated / found
      }
      c.else_();
      {
        // norep: everything else ('$' followed by a char no rule
        // claims, or '<' with no named groups at all) — literal.
        c.localGet(PIECES);
        c.localGet(TEMPLATE);
        c.localGet(J);
        c.f64ConvertI32S();
        c.localGet(CONSUMED);
        c.f64ConvertI32S();
        c.call(this.strs.slice());
        c.call(this.vecs.pushOne(vecInfo));
        c.localGet(CONSUMED);
        c.localSet(I);
      }
      c.end(); // '<' dispatch
      c.end(); // digit dispatch
      c.end(); // "'" dispatch
      c.end(); // '`' dispatch
      c.end(); // '&' dispatch
      c.end(); // '$' dispatch

      // INVARIANT: every one of the seven branches above sets I on its
      // OWN exit path before falling out here — the four single-char
      // rules and the digit rule's own two arms all set I = CONSUMED;
      // the $<name> rule sets I = CONSUMED (unterminated) or I =
      // NAME_END + 1 (found, past the closing '>'); the final norep
      // sets I = CONSUMED too. Nothing further to do here.
    }
    c.br(0);
    c.end(); // main loop
    c.end(); // main block

    // Flush the remainder of the template literally.
    c.localGet(I);
    c.localGet(LEN);
    c.i32LtS();
    c.ifVoid();
    c.localGet(PIECES);
    c.localGet(TEMPLATE);
    c.localGet(I);
    c.f64ConvertI32S();
    c.localGet(LEN);
    c.f64ConvertI32S();
    c.call(this.strs.slice());
    c.call(this.vecs.pushOne(vecInfo));
    c.end();

    c.localGet(PIECES);
    this.pushStrLitInto(c, "");
    c.call(this.vecs.join(vecInfo, strRefT));

    this.mb.setBody(
      // Indices 7-19: PIECES(vecRefT), LEN/I/J/CH/CONSUMED/K/C1/K1/GI/
      // NAME_END(I32 x10), NAME_STR(strRefT), START(I32) — MUST match
      // the const declarations above position for position, since
      // setBody assigns this array to locals 7.. in order.
      idx,
      [vecRefT, I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, strRefT, I32],
      c.bytes(),
    );
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    getSubstitutionHelper: (typeof stringsSubstitutionPart)["getSubstitutionHelper"];
  }
}
