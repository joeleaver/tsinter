/* Lowerer part: presence and clone bookkeeping: optional and required field flags,
 * checked shapes made optional, sloppy writes, the clone functions'
 * sources, the runtime fences' locations and the presence tests.
 *
 * Installed on Lowerer.prototype by installPart (lowerer.ts). */
import { isJsSourceFileName } from "../../shared.js";
import * as ts from "../../ts7/adapter.js";
import {
  type IrExpr,
  type IrFunction,
  type IrType,
  type SrcLoc,
  BOOL,
  FN_PROTO_ASYNC,
  FN_PROTO_GENERATOR,
  FN_PROTO_SRC_TS,
  UNDEFINED_T,
} from "../../../ir/nodes.js";
import { isNodeEsmFile } from "../../program.js";
import { droppableStatic } from "../exprs/operands.js";
import { provenKey } from "../exprs/literal-key.js";
import { foldedStringKeyOf } from "../exprs/object-literal-keys.js";
import { syntacticFnName } from "../fn-names.js";
import type { Lowerer } from "../lowerer.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const lwPresencePart = {
  /** Marks `test` (a negated undefined-arm `unionIsTag` over a read of
   * `field`) as the own-key presence question for that field: kept when
   * the field is optional, answered `true` when it is required — a
   * required field is an own key whatever it holds. Returns `test`. */
  markPresence(test: IrExpr, shapeId: string, field: string): IrExpr {
    this.presenceTests.set(test, { shapeId, field });
    return test;
  },

  /** A `false` literal that becomes `true` when `field` turns out to be
   * required — the branch that keeps a required field's key while it
   * holds undefined (Object.values/entries, whose guarded push narrows the
   * value past undefined). */
  requiredFieldFlag(shapeId: string, field: string, loc: SrcLoc): IrExpr {
    const flag: IrExpr = { kind: "boolLit", value: false, type: BOOL, loc };
    this.presenceTests.set(flag, { shapeId, field, required: true });
    return flag;
  },

  /** Board #178: a record built by checking a dynamic or island value
   * (`dynCheck`, `jsExit`) may lack a required undefined-armed field's
   * key — the source simply did not have it, and the slot then holds
   * undefined. Every such field of every shape a check can build (nested
   * ones included) counts as optional, so its key is reported exactly
   * while it holds a value (SEMANTICS.md S091 (c)). */
  markCheckedShapesOptional(roots: unknown): void {
    const seenNodes = new Set<unknown>();
    const seenTypes = new Set<string>();
    const markType = (t: IrType): void => {
      switch (t.kind) {
        case "record": {
          if (seenTypes.has(`r:${t.shapeId}`)) return;
          seenTypes.add(`r:${t.shapeId}`);
          const shape = this.shapes.get(t.shapeId);
          if (!shape) return;
          for (const f of shape.fields) {
            if (f.type.kind === "union" && this.armTag(f.type.unionId, UNDEFINED_T) >= 0) f.optional = true;
            markType(f.type);
          }
          if (shape.indexValue) markType(shape.indexValue);
          return;
        }
        case "union": {
          if (seenTypes.has(`u:${t.unionId}`)) return;
          seenTypes.add(`u:${t.unionId}`);
          for (const a of this.unions.get(t.unionId)?.arms ?? []) markType(a);
          return;
        }
        case "array":
          markType(t.elem);
          return;
        case "set":
          markType(t.elem);
          return;
        case "map":
          markType(t.key);
          markType(t.value);
          return;
        case "promise":
          markType(t.inner);
          return;
        case "func":
          for (const p of t.params) markType(p);
          markType(t.ret);
          return;
        default:
          return;
      }
    };
    const visit = (n: unknown): void => {
      if (n === null || typeof n !== "object" || seenNodes.has(n)) return;
      seenNodes.add(n);
      if (Array.isArray(n)) {
        for (const item of n) visit(item);
        return;
      }
      const rec = n as { kind?: unknown; type?: IrType };
      if ((rec.kind === "dynCheck" || rec.kind === "jsExit") && rec.type !== undefined) markType(rec.type);
      for (const v of Object.values(n as Record<string, unknown>)) visit(v);
    };
    visit(roots);
  },

  /** GH #86 review (WasmGC lanes): JS ignores a write to a primitive
   * receiver in sloppy code and throws in strict code, so a dynamic write
   * records which its source is: ES modules, a 'use strict' prologue (the
   * file's or an enclosing function's) and class bodies are strict; a
   * CommonJS source otherwise is sloppy. The flag rides the IR node's own
   * loc, so every lowering of a keyed write is covered at one place. */
  markSloppyWrites(roots: unknown): void {
    const hasDirective = (stmts: readonly ts.Statement[]): boolean => {
      for (const st of stmts) {
        if (!ts.isExpressionStatement(st) || !ts.isStringLiteral(st.expression)) return false;
        if (st.expression.text === "use strict") return true;
      }
      return false;
    };
    const infos = new Map<string, { strict: boolean; ranges: [number, number][] }>();
    const infoOf = (file: string): { strict: boolean; ranges: [number, number][] } | null => {
      const hit = infos.get(file);
      if (hit !== undefined) return hit;
      const sf = this.program.getSourceFile(file);
      if (sf === undefined) return null;
      const info = { strict: isNodeEsmFile(sf) || hasDirective(sf.statements), ranges: [] as [number, number][] };
      if (!info.strict) {
        ts.walkPreorder(sf, (n) => {
          if (ts.isClassDeclaration(n) || ts.isClassExpression(n)) {
            info.ranges.push([n.pos, n.end]);
          } else if (ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n) || ts.isGetAccessorDeclaration(n) || ts.isSetAccessorDeclaration(n) || ts.isConstructorDeclaration(n)) {
            const body = n.body;
            if (body !== undefined && ts.isBlock(body) && hasDirective(body.statements)) info.ranges.push([n.pos, n.end]);
          }
          return undefined;
        });
      }
      infos.set(file, info);
      return info;
    };
    const seen = new Set<unknown>();
    const visit = (n: unknown): void => {
      if (n === null || typeof n !== "object" || seen.has(n)) return;
      seen.add(n);
      if (Array.isArray(n)) {
        for (const item of n) visit(item);
        return;
      }
      const rec = n as { kind?: unknown; fn?: unknown; op?: unknown; loc?: SrcLoc; sloppy?: boolean };
      if (((rec.kind === "libCall" && (rec.fn === "dyn.keySet" || rec.fn === "om.delete" || rec.fn === "om.deleteDyn")) || (rec.kind === "jsOp" && (rec.op === "setProp" || rec.op === "setIdx"))) && rec.loc !== undefined) {
        const info = infoOf(rec.loc.file);
        const at = rec.loc.start;
        if (info !== null && !info.strict && !info.ranges.some(([a, b]) => a <= at && at < b)) rec.sloppy = true;
      }
      for (const v of Object.values(n as Record<string, unknown>)) visit(v);
    };
    visit(roots);
  },

  /** GH #86 review: Node's `structuredClone(fn)` throws a DataCloneError
   * quoting the function's source text, so a module that clones dynamic
   * values stamps each function boxed by name of its IR function with that
   * text (the IR function's span; `export` is not part of a function's
   * text). Other modules pay nothing. */
  stampCloneFunctionSources(functions: IrFunction[]): void {
    // (and a module building a class over a dynamic base: V8's "Class
    // extends value <source> is not a constructor" renders the function's
    // source text — om/dyn-class.ts dynClass)
    const irText = JSON.stringify(functions, (k, v) => (k === "loc" ? undefined : v));
    const clones = irText.includes('"dyn.structuredClone"') || irText.includes('"om.dynClass"');
    const byName = new Map(functions.map((f) => [f.name, f]));
    // the function-like nodes of a file, by start: does each own
    // `prototype` (1 yes, 2 no), plus GH #156's kind bits — FN_PROTO_ASYNC
    // and FN_PROTO_GENERATOR, what inspect's `[AsyncFunction: f]` /
    // `[GeneratorFunction: f]` / `[AsyncGeneratorFunction: f]` header reads
    const kinds = new Map<string, Map<number, number>>();
    const lengths = new Map<string, number>();
    const spans = new Map<string, [number, number]>();
    const defNames = new Map<string, string>();
    const kindsOf = (file: string): Map<number, number> => {
      const hit = kinds.get(file);
      if (hit !== undefined) return hit;
      const m = new Map<number, number>();
      kinds.set(file, m);
      const sf = this.program.getSourceFile(file);
      if (sf === undefined) return m;
      ts.walkPreorder(sf, (n) => {
        if (ts.isArrowFunction(n) || ts.isMethodDeclaration(n) || ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n)) {
          const async = (ts.getModifiers(n) ?? []).some((x) => x.kind === ts.SyntaxKind.AsyncKeyword);
          const gen = !ts.isArrowFunction(n) && n.asteriskToken !== undefined;
          // Node: ordinary functions and every generator own `prototype`;
          // arrows, methods and async functions do not.
          const proto = gen || (!async && !ts.isArrowFunction(n) && !ts.isMethodDeclaration(n)) ? 1 : 2;
          // Keyed by the function's start and also by its name's and its
          // body's starts: an IR function (a generator's body, for one) may
          // span from either, and each position belongs to this function
          // alone. The definition's own span is kept for its source text.
          const keys = [n.getStart(sf)];
          { const nm = (n as { name?: ts.Node }).name; if (nm !== undefined) keys.push(nm.getStart(sf)); }
          if (n.body !== undefined) keys.push(n.body.getStart(sf));
          for (const key of keys) {
            m.set(key, proto | (async ? FN_PROTO_ASYNC : 0) | (gen ? FN_PROTO_GENERATOR : 0));
            spans.set(`${file}:${key}`, [n.getStart(sf), n.end]);
          }
          // Node's `f.length`: the parameters before the first one with a
          // default or a rest (`this` is no parameter; TypeScript's `?`
          // erases and counts).
          let len = 0;
          for (const p of n.parameters) {
            if (ts.isIdentifier(p.name) && p.name.text === "this") continue;
            if (p.initializer !== undefined || p.dotDotDotToken !== undefined) break;
            len++;
          }
          for (const key of keys) lengths.set(`${file}:${key}`, len);
          // GH #246: the name Node gives this definition where its syntax
          // alone fixes it (its own name, else SetFunctionName's at a
          // variable binding or a literal key) — a closure boxed where it
          // is created is that definition's fresh function.
          // A computed key counts only where the text proves its value: its
          // literal type may name another (S162). One that is not proven
          // names its function where the member is built (fn-names.ts
          // namedByKey, namedByCheckedKey), so the proof asked for here is
          // a safety net: a member they miss gets no name, not a wrong one.
          const nm = syntacticFnName(n, (e) => {
            const key = foldedStringKeyOf(this, e);
            return key !== null && provenKey(this, e, key) ? key : null;
          });
          // (`() => () => 1`: the body's start, which the outer one claimed, is
          // the inner one's own.)
          if (nm === null) defNames.delete(`${file}:${keys[0]}`);
          else for (const key of keys) defNames.set(`${file}:${key}`, nm);
        }
        return undefined;
      });
      return m;
    };
    // a binding every write of which is one closure holds that function
    const boundFn = new Map<string, string | null>();
    const seenW = new Set<unknown>();
    const writes = (n: unknown): void => {
      if (n === null || typeof n !== "object" || seenW.has(n)) return;
      seenW.add(n);
      if (Array.isArray(n)) {
        for (const item of n) writes(item);
        return;
      }
      const rec = n as { kind?: unknown; localId?: unknown; init?: { kind?: unknown; fnName?: unknown } | null; value?: { kind?: unknown; fnName?: unknown } };
      if ((rec.kind === "varDecl" || rec.kind === "assign") && typeof rec.localId === "string") {
        const v = rec.kind === "varDecl" ? rec.init : rec.value;
        if (rec.kind !== "varDecl" || v !== null) {
          const name = v?.kind === "closure" && typeof v.fnName === "string" ? v.fnName : null;
          const had = boundFn.get(rec.localId);
          boundFn.set(rec.localId, had === undefined || had === name ? name : null);
        }
      }
      for (const v of Object.values(n as Record<string, unknown>)) writes(v);
    };
    // A function-typed PARAMETER of a function only ever called directly,
    // every call passing a closure there: its candidates (a compiled
    // package's per-call-site instance reading its callback's `length` gets
    // Node's length, never the completed signature's count). One candidate
    // is that function; several stamp the length they agree on.
    // (keyed by function then local: a parameter's local id is its own
    // function's, and per-call-site instances share spellings like `f.0`)
    const paramFns = new Map<string, Set<string>>();
    const paramBound = new Map<string, string>();
    const pkey = (fn: string, local: string): string => `${fn}\u0000${local}`;
    let curFn = "";
    // func-typed parameters of each function, by local id
    const funcParams = new Map<string, Map<string, IrType>>();
    {
      // Pass 1: closure bindings (a local or module global every write of
      // which is one closure).
      const bindKey = (fn: string, local: string): string => (local.startsWith("%g.") ? `\u0000${local}` : pkey(fn, local));
      const localBind = new Map<string, string | null>();
      const binds = (n: unknown): void => {
        if (n === null || typeof n !== "object") return;
        if (Array.isArray(n)) {
          for (const item of n) binds(item);
          return;
        }
        const rec = n as { kind?: unknown; localId?: unknown; init?: { kind?: unknown; fnName?: unknown } | null; value?: { kind?: unknown; fnName?: unknown } };
        if ((rec.kind === "varDecl" || rec.kind === "assign") && typeof rec.localId === "string") {
          const v = rec.kind === "varDecl" ? rec.init : rec.value;
          if (rec.kind !== "varDecl" || v !== null) {
            const name = v?.kind === "closure" && typeof v.fnName === "string" ? v.fnName : null;
            const k = bindKey(curFn, rec.localId);
            const had = localBind.get(k);
            localBind.set(k, had === undefined || had === name ? name : null);
          }
        }
        for (const v of Object.values(n as Record<string, unknown>)) binds(v);
      };
      for (const f of functions) {
        curFn = f.name;
        binds(f.body);
      }
      // Pass 2: what each direct call passes.
      const argNames = new Map<string, (Set<string> | null)[]>();
      // (a function also taken as a value has callers this walk cannot see)
      const asValue = new Set<string>();
      const calls = (n: unknown): void => {
        if (n === null || typeof n !== "object") return;
        if (Array.isArray(n)) {
          for (const item of n) calls(item);
          return;
        }
        const rec = n as { kind?: unknown; callee?: unknown; fnName?: unknown; args?: { kind?: unknown; fnName?: unknown; localId?: unknown }[] };
        if (rec.kind === "closure" && typeof rec.fnName === "string") asValue.add(rec.fnName);
        if (rec.kind === "call" && typeof rec.callee === "string" && Array.isArray(rec.args)) {
          const had = argNames.get(rec.callee);
          const next = rec.args.map((arg, i) => {
            const prev = had === undefined ? new Set<string>() : had[i] ?? null;
            if (prev === null) return null;
            const nm = arg?.kind === "closure" && typeof arg.fnName === "string"
              ? arg.fnName
              : arg?.kind === "varRef" && typeof arg.localId === "string"
                ? localBind.get(bindKey(curFn, arg.localId)) ?? null
                : null;
            if (nm === null) return null;
            prev.add(nm);
            return prev;
          });
          argNames.set(rec.callee, next);
        }
        for (const v of Object.values(n as Record<string, unknown>)) calls(v);
      };
      for (const f of functions) {
        curFn = f.name;
        calls(f.body);
        const fp = new Map<string, IrType>();
        for (const p of f.params) if (p.type.kind === "func") fp.set(p.localId, p.type);
        if (fp.size > 0) funcParams.set(f.name, fp);
      }
      for (const f of functions) {
        const sets = argNames.get(f.name);
        if (sets === undefined || asValue.has(f.name)) continue;
        f.params.forEach((p, i) => {
          const set = sets[i];
          if (p.type.kind !== "func" || set === null || set === undefined || set.size === 0) return;
          if (set.size === 1) paramBound.set(pkey(f.name, p.localId), [...set][0]!);
          else paramFns.set(pkey(f.name, p.localId), set);
        });
      }
    }
    // Does a function type take a parameter that may be omitted (an
    // undefined-armed slot: a default or a `?`)? Only then can Node's
    // length differ from the declared count.
    const omittable = (t: IrType): boolean =>
      t.kind === "func" && t.params.some((pt) => pt.kind === "union" && (this.unions.get(pt.unionId)?.arms ?? []).some((a) => a.kind === "undefinedT"));
    writes(functions);
    const seen = new Set<unknown>();
    const visit = (n: unknown): void => {
      if (n === null || typeof n !== "object" || seen.has(n)) return;
      seen.add(n);
      if (Array.isArray(n)) {
        for (const item of n) visit(item);
        return;
      }
      const rec = n as { kind?: unknown; value?: { kind?: unknown; fnName?: unknown; localId?: unknown }; srcText?: string; fnProto?: number; fnLength?: number };
      if ((rec.kind === "dynFrom" || rec.kind === "jsMarshal") && (rec.value?.kind === "closure" || rec.value?.kind === "varRef")) {
        const fnName = rec.value.kind === "closure"
          ? rec.value.fnName
          : paramBound.get(pkey(curFn, rec.value.localId as string)) ??
            // (a parameter's local id is its own function's: the module-wide
            // binding table can only confuse it with another function's)
            (funcParams.get(curFn)?.has(rec.value.localId as string) === true ? undefined : boundFn.get(rec.value.localId as string));
        const loc0 = typeof fnName === "string" ? byName.get(fnName)?.loc : undefined;
        // Only an IR function whose span starts at a function-like node is
        // that function's definition (a call-time fence stub, `%fn_islfence`,
        // spans the reference it stands for and carries its definition's
        // facts itself, boxFactsOf).
        const k = loc0 === undefined ? undefined : kindsOf(loc0.file).get(loc0.start);
        const loc = k === undefined ? undefined : loc0;
        const cands = fnName === undefined && rec.value.kind === "varRef" ? paramFns.get(pkey(curFn, rec.value.localId as string)) : undefined;
        const ptype = rec.value.kind === "varRef" ? funcParams.get(curFn)?.get(rec.value.localId as string) : undefined;
        if (fnName === undefined && cands === undefined && ptype !== undefined && omittable(ptype) && rec.fnLength === undefined) {
          // A callback parameter whose function this pass cannot name: the
          // declared count can differ from Node's length, so reading the
          // box's length stops by name.
          rec.fnLength = -1;
        }
        if (cands !== undefined) {
          const lens = [...cands].map((nm) => {
            const l0 = byName.get(nm)?.loc;
            return l0 !== undefined && kindsOf(l0.file).get(l0.start) !== undefined ? lengths.get(`${l0.file}:${l0.start}`) : undefined;
          });
          if (lens.every((l) => l !== undefined && l === lens[0])) rec.fnLength = lens[0]!;
          // Callers whose functions Node gives different lengths: the box
          // cannot carry the right one; reading its length stops by name.
          else rec.fnLength = -1;
        }
        if (loc !== undefined && k !== undefined) {
          rec.fnProto = k;
          // GH #246: a function boxed right where it is created (a literal
          // member, an argument) carries its definition's name, as in Node,
          // and so does a binding every write of which is that one function
          // (`let late; late = () => 1`) or a parameter only ever passed it;
          // a box already named by its site keeps that name.
          // (or by the run-time key it was written under, namedByKey)
          const r2 = rec as { fnName?: string; fnNameKey?: unknown };
          if (r2.fnName === undefined && r2.fnNameKey === undefined) {
            const nm = defNames.get(`${loc.file}:${loc.start}`);
            if (nm !== undefined) r2.fnName = nm;
          }
          const len = lengths.get(`${loc.file}:${loc.start}`);
          if (len !== undefined) rec.fnLength = len;
          // The source text: Node's own `String(f)` (a JavaScript source,
          // whose text Node echoes verbatim) and its DataCloneError quote.
          // A TypeScript function's text is not what Node echoes (Node
          // prints its type-stripped form), so only a cloning module
          // carries one (SEMANTICS.md S019).
          const js = isJsSourceFileName(loc.file);
          const span = spans.get(`${loc.file}:${loc.start}`);
          const text = (clones || js) && span !== undefined ? this.program.getSourceFile(loc.file)?.text.slice(span[0], span[1]) : undefined;
          if (text !== undefined && text !== "") {
            rec.srcText = text.replace(/^export\s+(default\s+)?/, "");
            if (!js) rec.fnProto = (rec.fnProto ?? 0) | FN_PROTO_SRC_TS;
          }
        }
      }
      for (const v of Object.values(n as Record<string, unknown>)) visit(v);
    };
    for (const f of functions) {
      curFn = f.name;
      visit(f);
    }
  },

  /** GH #86: a runtime fence ENDS the program with its diagnostic on
   * stderr (no user code can catch it), so every fence's text names its
   * place the way a compile diagnostic would: `<message> [SC#### at
   * <file>:<line>]`. Most lowering sites render that already; the rest
   * (the S119 hole fences, the destructuring fence, util's `[SC####]`
   * ones) get it here, from the statement's own loc. SC9002 (the
   * checker-proved-unreachable trap) is never rendered. */
  locateRuntimeFences(roots: unknown): void {
    const seen = new Set<unknown>();
    const located = / \[SC\d+ at [^\]]+\]$/;
    const visit = (n: unknown): void => {
      if (n === null || typeof n !== "object" || seen.has(n)) return;
      seen.add(n);
      if (Array.isArray(n)) {
        for (const item of n) visit(item);
        return;
      }
      const rec = n as { kind?: unknown; code?: unknown; message?: unknown; loc?: SrcLoc };
      if (rec.kind === "runtimeFence" && typeof rec.code === "string" && rec.code !== "SC9002" && typeof rec.message === "string" && !located.test(rec.message) && rec.loc !== undefined && !("line" in rec && rec.line !== undefined)) {
        const sf = this.program.getSourceFile(rec.loc.file);
        if (sf !== undefined) {
          const line = ts.getLineAndCharacterOfPosition(sf, rec.loc.start).line + 1;
          const tag = ` [${rec.code}]`;
          const at = ` [${rec.code} at ${rec.loc.file}:${line}]`;
          (rec as { message: string }).message = rec.message.endsWith(tag) ? rec.message.slice(0, -tag.length) + at : rec.message + at;
        }
        return;
      }
      for (const v of Object.values(n as Record<string, unknown>)) visit(v);
    };
    visit(roots);
  },

  /** Answers every marked presence test against the final optional
   * flags: a required field's test becomes `true` (its read is a pure one
   * at every marking site, so it drops; otherwise it still runs). */
  resolvePresenceTests(roots: unknown): void {
    if (this.presenceTests.size === 0) return;
    const seen = new Set<unknown>();
    const visit = (n: unknown): void => {
      if (n === null || typeof n !== "object" || seen.has(n)) return;
      seen.add(n);
      if (Array.isArray(n)) {
        for (const item of n) visit(item);
        return;
      }
      const mark = this.presenceTests.get(n as IrExpr);
      if (mark !== undefined) {
        this.presenceTests.delete(n as IrExpr);
        const f = this.shapes.get(mark.shapeId)?.fields.find((x) => x.name === mark.field);
        if (mark.required === true) {
          (n as { value: boolean }).value = f !== undefined && f.optional !== true;
          return;
        }
        if (f !== undefined && f.optional !== true) {
          const node = n as Record<string, unknown>;
          const original = { ...node } as IrExpr;
          const loc = original.loc;
          const yes: IrExpr = { kind: "boolLit", value: true, type: BOOL, loc };
          for (const k of Object.keys(node)) delete node[k];
          Object.assign(
            node,
            droppableStatic(original)
              ? yes
              : { kind: "logical", op: "||", left: original, right: yes, type: BOOL, loc },
          );
          return;
        }
      }
      for (const v of Object.values(n as Record<string, unknown>)) visit(v);
    };
    visit(roots);
  },
} satisfies ThisType<Lowerer> & PartMethods;

declare module "../lowerer.js" {
  interface Lowerer {
    markPresence: (typeof lwPresencePart)["markPresence"];
    requiredFieldFlag: (typeof lwPresencePart)["requiredFieldFlag"];
    markCheckedShapesOptional: (typeof lwPresencePart)["markCheckedShapesOptional"];
    markSloppyWrites: (typeof lwPresencePart)["markSloppyWrites"];
    stampCloneFunctionSources: (typeof lwPresencePart)["stampCloneFunctionSources"];
    locateRuntimeFences: (typeof lwPresencePart)["locateRuntimeFences"];
    resolvePresenceTests: (typeof lwPresencePart)["resolvePresenceTests"];
  }
}
