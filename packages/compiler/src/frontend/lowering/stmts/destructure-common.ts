/* Helpers shared by destructuring declarations and assignments: pattern
 * binding types, pattern key names and static string sources. The nullish
 * source checks and their texts are destructure-nullish.ts. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { IrType } from "../../../ir/nodes.js";

/** The type a pattern element binds at — the checker's type of the bound
   * identifier, or of the nested pattern itself (its implied type). Null
   * when the type has no static mapping (the caller fences). */
  export function patternBindingType(L: Lowerer, name: ts.BindingName): IrType | null {
    return L.mapTypeOf(L.typeOf(name));
  }

/** The STATIC property name of a destructuring key: identifiers spell
   * themselves, string/numeric-literal keys and COMPUTED keys fold through
   * foldedStringKeyOf — pure single-name expressions only (`{ [k]: v }`
   * where k's checker type spells one property name; tsc late-bound the
   * source's field under exactly that name, and pure keys make skipping
   * the evaluation exact). Null for runtime-valued keys — the callers
   * fence, or route island sources to the engine pattern. */
  export function patternKeyNameOf(L: Lowerer, prop: ts.PropertyName): string | null {
    if (ts.isIdentifier(prop) || ts.isPrivateIdentifier(prop)) return prop.text;
    if (ts.isComputedPropertyName(prop)) return L.foldedStringKeyOf(prop.expression);
    // A numeric-literal key spells JS's canonical ToPropertyKey form
    // directly (`{ 2: x }` names the field "2") — a pattern position is
    // not an expression, so the checker-type fold below does not apply.
    if (ts.isNumericLiteral(prop)) return String(Number(prop.text));
    if (ts.isStringLiteral(prop) || ts.isNoSubstitutionTemplateLiteral(prop)) {
      return L.foldedStringKeyOf(prop);
    }
    return null;
  }

/** True when the CHECKER types this expression as a string in every arm
   * (unions of string-likes included). The IR carries builtin IDENTITY
   * TOKENS as strings too (`globalThis.crypto` taken as a value in a JS
   * file, or a local that adopted such a value's carrier type), and those
   * must never reach the string-source destructuring lowerings — the
   * callers fence with the checker's own type name instead. */
  export function checkerStringSource(L: Lowerer, e: ts.Expression): boolean {
    const stringLike = (t: ts.Type): boolean => {
      if ((t.flags & ts.TypeFlags.StringLike) !== 0) return true;
      if (t.isUnionType()) return t.getTypes().every(stringLike);
      return false;
    };
    return stringLike(L.typeOf(e));
  }

/** True when a pattern over a STRING source lowers statically whole —
   * every element a form the chars-array/wrapper-read desugars carry.
   * Array patterns take positions, holes, defaults, rest (a nested rest
   * pattern must be an ARRAY pattern — it destructures the packed
   * string[]), and nested patterns, whose elements are single code
   * points and recurse through this same test. Object patterns take
   * `length` bindings — shorthand, renamed, or (dead-)defaulted.
   * Anything else — wrapper methods, computed keys, rest over the
   * wrapper — keeps the engine gate (--dynamic runs the real pattern;
   * a static build reports the dynamic-family choice). */
  export function staticStringPattern(L: Lowerer, pattern: ts.ArrayBindingPattern | ts.ObjectBindingPattern): boolean {
    if (ts.isArrayBindingPattern(pattern)) {
      return pattern.elements.every((el) => {
        if (ts.isOmittedExpression(el) || el.name === undefined) return true;
        if (el.dotDotDotToken) {
          // The rest binds string[]: identifier targets and nested ARRAY
          // patterns ride the array machinery; an object pattern over the
          // packed array keeps its fence.
          return ts.isIdentifier(el.name) || ts.isArrayBindingPattern(el.name);
        }
        if (ts.isIdentifier(el.name)) return true;
        return staticStringPattern(L, el.name);
      });
    }
    return pattern.elements.every((el) => {
      if (el.name === undefined) return true;
      if (el.dotDotDotToken || !ts.isIdentifier(el.name)) return false;
      const prop = el.propertyName ?? el.name;
      const propName = ts.isIdentifier(prop) || ts.isComputedPropertyName(prop) || ts.isStringLiteralLike(prop) || ts.isNumericLiteral(prop)
        ? patternKeyNameOf(L, prop as ts.PropertyName)
        : null;
      return propName === "length";
    });
  }

/** The fences the island's element-wise object path shares: no rest
   * (surplus packing over a handle) and no defaults (an engine undefined
   * test) — the static positions now take both through their own
   * machinery above. */
  export function checkBindingElement(L: Lowerer, el: ts.BindingElement, allowDefault = false): void {
    if (el.dotDotDotToken) {
      L.unsupported("SC1031", el, "rest elements in destructuring patterns over island sources");
    }
    if (el.initializer && !allowDefault) {
      L.unsupported("SC1031", el, "defaults in destructuring positions over island sources");
    }
  }
