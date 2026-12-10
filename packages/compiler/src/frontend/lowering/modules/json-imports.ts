/* JSON module default imports: each document baked into a module global at
 * build time, and how the program references the default-import bindings. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import { invalidJsonModuleDiag } from "../../../diagnostics/registry/process.js";
import { BOOL, DYN, IrExpr, IrGlobal, IrType, JSVAL, STRING, VOID, typeEquals } from "../../../ir/nodes.js";
import { PoisonError } from "../lower-errors.js";
import type { FileParts } from "./files.js";

  /** How every module references JSON default-import bindings, per
   * document (its aliased symbol): the cast targets (`d as T` gives T, an
   * element of a cast array literal `[d, other] as T[]` gives T's element
   * type, parentheses aside; null where the target maps to no type or the
   * array literal's cast is not to an array), and whether any reference is
   * NOT such a cast operand. One walk per Lowerer: every importer shares the
   * document's one global, so the answer covers them all. */
  interface JsonRefs { casts: (IrType | null)[]; other: boolean }

  const jsonRefsMemo = new WeakMap<Lowerer, Map<ts.Symbol, JsonRefs>>();

  function jsonRefs(L: Lowerer, parts: FileParts[]): Map<ts.Symbol, JsonRefs> {
    const memo = jsonRefsMemo.get(L);
    if (memo !== undefined) return memo;
    const out = new Map<ts.Symbol, JsonRefs>();
    jsonRefsMemo.set(L, out);
    const names = new Set<string>();
    for (const fp of parts) {
      for (const st of fp.sf.statements) {
        if (!ts.isImportDeclaration(st) || st.importClause?.name === undefined || !ts.isStringLiteral(st.moduleSpecifier)) continue;
        if (st.moduleSpecifier.text.endsWith(".json")) names.add(st.importClause.name.text);
      }
    }
    if (names.size === 0) return out;
    const visit = (n: ts.Node): void => {
      if (ts.isIdentifier(n)) {
        if (!names.has(n.text) || ts.isImportClause(n.parent)) return;
        const a = L.checker.getSymbolAtLocation(n);
        if (a === undefined || (a.flags & ts.SymbolFlags.Alias) === 0) return;
        const doc = L.checker.getAliasedSymbol(a);
        let refs = out.get(doc);
        if (refs === undefined) out.set(doc, (refs = { casts: [], other: false }));
        let up: ts.Node = n.parent;
        while (ts.isParenthesizedExpression(up)) up = up.parent;
        let elem = false;
        if (ts.isArrayLiteralExpression(up)) {
          elem = true;
          up = up.parent;
          while (ts.isParenthesizedExpression(up)) up = up.parent;
        }
        if (!ts.isAsExpression(up) && !ts.isTypeAssertion(up)) {
          refs.other = true;
          return;
        }
        const target = L.mapTypeOf(L.checker.getTypeFromTypeNode(up.type));
        refs.casts.push(target === null ? null : elem ? (target.kind === "array" ? target.elem : null) : target);
        return;
      }
      ts.forEachChild(n, visit);
    };
    for (const fp of parts) visit(fp.sf);
    return out;
  }

  /** A bakeable JSON document every reference of which is a cast operand
   * (`d as T`, `[d, …] as T[]`), at least one to a type other than its own
   * static type `own`: baked, each such cast would copy the record where
   * Node shares the one object (an S125 refusal). A document the program
   * also uses otherwise keeps its static record, as before. */
  function jsonOnlyCastElsewhere(L: Lowerer, parts: FileParts[], doc: ts.Symbol, own: IrType): boolean {
    const refs = jsonRefs(L, parts).get(doc);
    return refs !== undefined && !refs.other && refs.casts.some((want) => want === null || !typeEquals(want, own));
  }

/** JSON module default imports (`import pkg from "../package.json"`):
   * the document is DATA known at build time, so the binding bakes into a
   * record global — the checker's structural type for the module (thanks
   * to resolveJsonModule) maps to a record shape, the JSON text parses in
   * the compiler, and comptimeValueToIr turns the value into literal IR
   * assigned in the importing module's %init prelude (evaluation order:
   * imports before the importer's body, like npm bindings). Two importers
   * of the same document share one global (keyed by the ALIASED symbol).
   * Shapes outside the bakeable surface (null-valued fields, mixed
   * arrays, ...) report the standard unsupported-type diagnostic at the
   * import site. Preflight already fenced named/namespace JSON imports
   * and kept .json files out of the module order. */
  export function collectJsonImports(L: Lowerer, parts: FileParts[]): void {
    for (const fp of parts) {
      for (const stmt of fp.sf.statements) {
        if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
        const clause = stmt.importClause;
        if (clause !== undefined && clause.phaseModifier !== ts.SyntaxKind.TypeKeyword && clause.namedBindings !== undefined && ts.isNamedImports(clause.namedBindings)) {
          // NAMED imports from a JSON module: Node refuses the program at
          // link time (a JSON module exports only `default` — preflight's
          // link check compiles the program to that SyntaxError), so no
          // read of these bindings ever runs. They get typed storage that
          // is never written, only so the rest of the program lowers.
          for (const el of clause.namedBindings.elements) {
            if (el.isTypeOnly) continue;
            const sym = L.checker.getSymbolAtLocation(el.name);
            if (!sym || !(sym.flags & ts.SymbolFlags.Alias)) continue;
            const t = L.checker.getAliasedSymbol(sym);
            if (!L.checker.declarationsOf(t)[0]?.getSourceFile().fileName.endsWith(".json") || L.globalsBySymbol.has(t)) continue;
            const mapped = L.mapTypeOf(L.typeOf(el.name));
            if (!mapped) continue;
            const g: IrGlobal = { id: `%g.json.${L.globalsList.length}.${el.name.text}`, name: el.name.text, type: mapped, mutable: false };
            L.globalsBySymbol.set(t, g);
            L.globalsList.push(g);
          }
        }
        if (!clause?.name || clause.phaseModifier === ts.SyntaxKind.TypeKeyword) continue;
        const nameSym = L.checker.getSymbolAtLocation(clause.name);
        if (!nameSym || !(nameSym.flags & ts.SymbolFlags.Alias)) continue;
        const target = L.checker.getAliasedSymbol(nameSym);
        const jsonSf = L.checker.declarationsOf(target)[0]?.getSourceFile();
        if (!jsonSf || !jsonSf.fileName.endsWith(".json")) continue;
        try {
          const tsType = L.typeOf(clause.name);
          const staticType = L.mapTypeOf(tsType);
          // A document with no static representation (an array of
          // differently-keyed objects types as a union of records; a null
          // field; ...) is, on the WasmGC lanes' one dynamic world, the
          // dynamic value JSON.parse makes of its text — what Node's JSON
          // module evaluates to: every key, in the document's order, one
          // object shared by every importer (the run-once loader below).
          // Its uses follow the dynamic value's rules (S128, S041).
          // A bakeable document the program only ever casts, at least once
          // to ANOTHER type (`a0 as T`, or an element of `[a0, a1] as T[]` —
          // paperclip's generated app-definition list mixes single-shape
          // documents with the rest), would be a typed copy of the baked
          // record where Node shares the one object: it is the dynamic
          // value too.
          const unbakeable = !staticType || !L.comptimeBakeable(staticType);
          const asDynamic = L.sharedDynamic && !L.engine && (unbakeable || jsonOnlyCastElsewhere(L, parts, target, staticType!));
          if (!asDynamic && unbakeable) {
            L.badType(clause.name, tsType);
          }
          const mapped: IrType = asDynamic ? JSVAL : staticType!;
          // The binding IS that dynamic value, whatever structural type the
          // checker spelled for the document: like a `const` typed `any`,
          // every expression rooted at it answers `any` to the lowering
          // (Lowerer.typeOf), so `doc as T` takes the dynamic value's rules
          // (S128: a contained slot is the value itself, every key kept)
          // and never a typed width copy of the checker's document type.
          if (asDynamic) {
            L.dynJsonImportSyms.add(nameSym);
            L.dynJsonTargets.add(target);
          }
          // tsgo tolerates JSON shapes strict JSON.parse rejects (a leading
          // `//` comment — importAttributes11), so no SC0001 guarantees a
          // clean document: a failing parse gates at the import statement
          // (Node refuses to import the module at runtime too).
          let parsed: unknown;
          try {
            parsed = JSON.parse(jsonSf.text);
          } catch (e) {
            L.pushDiag(invalidJsonModuleDiag(
              jsonSf.fileName,
              e instanceof Error ? e.message : String(e),
              locOf(stmt),
            ));
            throw new PoisonError();
          }
          if (asDynamic) L.dynJsonDocs.set(target, parsed);
          let loader = L.jsonLoaderOf.get(target);
          if (loader === undefined) {
            // (Held as the island type, `jsval` — what a binding typed `any`
            // holds on these lanes; dyn and jsval are one representation.)
            const value: IrExpr = asDynamic
              ? { kind: "jsMarshal", value: { kind: "libCall", fn: "json.parse", args: [{ kind: "strLit", value: jsonSf.text, type: STRING, loc: locOf(stmt) }], type: DYN, loc: locOf(stmt) }, type: JSVAL, loc: locOf(stmt) }
              : L.comptimeValueToIr(parsed, mapped, "$", clause.name);
            const n = L.globalsList.length;
            let g = L.globalsBySymbol.get(target);
            if (!g) {
              g = {
                id: `%g.json.${n}`,
                name: clause.name.text,
                type: mapped,
                mutable: false,
              };
              L.globalsBySymbol.set(target, g);
              L.globalsList.push(g);
            }
            // Run-once, like a module's %init: the first request evaluates
            // the module; later ones (other importers) share its object.
            const loaded: IrGlobal = { id: `%g.json.${n}%loaded`, name: "%loaded", type: BOOL, mutable: true };
            L.globalsList.push(loaded);
            loader = `%json.load.${n}`;
            const loc = locOf(stmt);
            L.liftedFns.push({
              name: loader,
              params: [],
              returnType: VOID,
              locals: [],
              body: [
                {
                  kind: "if",
                  cond: { kind: "varRef", localId: loaded.id, type: BOOL, loc },
                  then: [{ kind: "return", value: null, loc }],
                  else_: null,
                  loc,
                },
                { kind: "assign", localId: loaded.id, value: { kind: "boolLit", value: true, type: BOOL, loc }, loc },
                { kind: "assign", localId: g.id, value, loc },
              ],
              loc,
            });
            L.jsonLoaderOf.set(target, loader);
            L.jsonLoadedFlagOf.set(target, { flag: loaded, importer: fp.sf });
          }
          L.jsonInitActions.set(stmt, [
            { kind: "exprStmt", expr: { kind: "call", callee: loader, args: [], type: VOID, loc: locOf(stmt) }, loc: locOf(stmt) },
          ]);
        } catch (e) {
          if (!(e instanceof PoisonError)) throw e;
          // diagnostic already recorded; uses of the binding poison too
        }
      }
    }
  }
