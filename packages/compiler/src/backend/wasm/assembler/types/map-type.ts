/* Assembler part: the tier's value representations: a type's wasm value
 * type, strict (mapType) and soft (mapTypeSoft).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { SrcLoc } from "../../../../ir/nodes.js";
import { F64, I32, type ValType } from "../../module.js";
import type { WType } from "../../smb/wir.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const typesMapTypePart = {
  /* ── types ──────────────────────────────────────────────────────────── */

  /** The tier's value representations: f64 as itself, bool as i32, string
   * as an array of UTF-16 code units (S002; nullable in binding positions
   * — a refcounted local is NULL until its first assign, and the
   * frontend's definite-assignment guarantee means no read observes it).
   * Everything else is unrepresented work.
   *
   * Takes the lowering's WType, not IrType: the resumable pass types
   * resume's parameter with its private `%frameBase`, which is a real
   * representation here (the promise runtime's frame handle) even though
   * no frontend IR spells it. */
  mapType(t: WType, loc: SrcLoc | undefined): ValType | null {
    switch (t.kind) {
      case "f64":
        return F64;
      // A process output stream as a value: its fd, a scalar (nodes.ts).
      case "procStream":
        return F64;
      case "bool":
        return I32;
      case "string":
        return this.strVal;
      case "array": {
        // Recursive: the ELEMENT representation is what can refuse.
        const info = this.vecInfoFor(t, loc);
        return info === null ? null : this.vecs.vecRef(info);
      }
      case "func": {
        const pair = this.closSigFor(t, loc, true, true);
        return pair === null ? null : { kind: "ref", nullable: true, typeIndex: pair.clos };
      }
      case "record": {
        const info = this.recordInfo(t.shapeId, loc, false);
        return info === null ? null : { kind: "ref", nullable: true, typeIndex: info.struct };
      }
      case "union":
        // Every union VALUE is a ref to the one shared base — refusal at
        // use taken to arms: holding/passing a union never needs an arm's
        // representation, so the gate sits on wrap/narrow/dispatch sites.
        return this.unions.baseRef();
      case "caught":
        // A catch binding: the immutable exception snapshot.
        return { kind: "ref", nullable: true, typeIndex: this.exc().caughtT };
      case "promise":
        // Every promise is the ONE runtime struct whatever its inner type
        // (promises.ts's header): the payload rides a tagged triple, so
        // the inner type is the READING side's business, never the
        // representation's.
        return this.proms.promRef();
      case "generator":
        // Unlike promise, ONE struct per CHANNEL TRIPLE — the value/sent/
        // return slots are statically typed, no tag (generators.ts's
        // header). Never fails (mapTypeSoft covers every channel type a
        // record field could, and out/state/frame/resume never do).
        return this.gens.genRef(this.gens.info(t));
      case "%frameBase":
        // The lowering's frame handle — resume's uniform parameter.
        return { kind: "ref", nullable: true, typeIndex: this.frameBaseType() };
      case "object": {
        // ONE door for every class. The five builtin errors resolve to
        // the shared errT and a user class rooted in one resolves to its
        // subtype of errT, so nothing above here distinguishes them.
        const info = this.classInfo(t.className, loc);
        return info === null ? null : this.classes.ref(info);
      }
      case "classval": {
        // INC-27 U2: a ctor-less class (one never MATERIALISED as a
        // value — a decorator-guarded class whose decorator throws
        // before any application is one shape; a class referenced only
        // as a TYPE, never constructed, is another) is not a hard
        // refusal here — soft=true, the LOCKSTEP requirement
        // mapTypeSoft's own arm below already honors: both return the
        // IDENTICAL ValType (noClassRef) for a ctor-less classval, never
        // "null (refuse) in one, a placeholder in the other". A class that reaches an
        // actual VALUE-construction site (emitClassObj, downcast,
        // newValue, instanceOfValue, the libCall arm) still calls
        // classValInfo with soft=false at THOSE five sites and still
        // refuses if IT ever sees a ctor-less class — which never
        // happens, because a class is only ever ctor-less when nothing
        // constructs it. NOTE: soft=true here also silences
        // classes.info's own refusal for ANY class reached only as a
        // TYPE at this position, not only the ctor-less case — measured
        // harmless (the census's claimed set gains exactly the ten
        // named programs, no other program is newly claimed, and every
        // VALUE-construction site above still refuses hard).
        const cv = this.classValInfo(t.className, loc, true);
        return cv === null ? this.noClassRef() : { kind: "ref", nullable: true, typeIndex: cv.objT };
      }
      case "dyn":
        // The checked-dynamic box (dyn.ts). Like unions and promises this
        // arm never fails — a dyn value is one struct whatever it holds,
        // so refusal moves to the sites that BUILD or READ a payload.
        return this.dyn.dynRef();
      case "jsval":
        // Increment 21's representation decision: jsval ≡ dyn on this
        // tier — there is no embedded engine, so an any-world value is an
        // ordinary dyn payload from birth (NUM/STR/OBJ/ARR/... ), never a
        // DK.JSVAL-tagged wrapper (dyn.ts:88–92's amended header). SAME
        // wasm type as "dyn" above, not a sibling struct — this is what
        // makes dynFromJsval free and lets jsval flow through every site
        // that already answers "dyn" (captures, record/array-of-jsval
        // element slots, the union/promise/caught arms' consistency
        // rule) with no separate representation question to ask.
        return this.dyn.dynRef();
      case "map":
      case "set": {
        // The KEY/VALUE representation is what can refuse (mapInfoFor).
        // A map/set never needs an SCC/rec-group span the way a self-
        // referential record does: it has no shapeId-keyed struct that
        // could point back at ITSELF the way a recursive record can.
        // Nothing here asserts what a genuinely nested map VALUE
        // (`Map<K, Map<K,V>>`) does, because that stays frontend-fenced
        // today (isSupportedMapValue has no map/set arm — measured, it
        // fails to type-check, never reaches this backend). An ARRAY of
        // maps/sets (`Map<K,V>[]`) is fenced too, THE SAME WAY — measured
        // directly (`Map<string, number>[]` hits SC2009: "elements have
        // no array representation yet"), despite mapTypeSoft's array-elem
        // list admitting map/set as element kinds; that admission is
        // dormant until the frontend fence lifts, not evidence of a live
        // path today. vecKeyFor's own map/set arms (review MAJOR-1) exist
        // for the case that DOES become reachable first — stage B's
        // overflow maps (`Record<string, Map<K,V>>` / `Record<string,
        // Set<T>>`, corpus 2559), which instantiate map/set as a VALUE
        // kind of the overflow store's own map, not of a user Map/Set —
        // so two differently-shaped such records don't collide.
        const info = this.mapInfoFor(t, loc, false);
        return info === null ? null : this.maps.mapRef(info);
      }
      case "bytes":
        // ONE struct for every elem kind (typedarrays.ts) — this arm
        // never fails; elem-kind-specific representation questions live
        // at the bytesIntrinsic/bytesNew method sites, not here.
        return this.bytesB.bytesRef();
      case "arraybuffer":
        // The storage array every view of it shares (docs/design/
        // arraybuffer.md): identity is the array's.
        return this.bytesB.abRef();
      case "regex":
        // ONE immutable interned struct whatever the pattern (regex-
        // value.ts's %w.re.Regex, §3.2) — never fails, mirroring bytes
        // just above and mapTypeSoft's OWN "regex" arm. THIS mapType (a
        // narrower, refusing-capable sibling of mapTypeSoft, private to
        // this file — not frontend/types.ts's mapType) is what locals/
        // params/map-values actually consult for "does this type have a
        // representation," so a value seen ONLY here (never through an
        // expr walk) — e.g. `matches(r: RegExp, ...)`'s own parameter,
        // or a `Map<string, RegExp>`'s value slot — needs this arm too;
        // mapTypeSoft's addition alone left this one still refusing
        // (the LOCKSTEP LAW's own recurring bug class, brief §1).
        return { kind: "ref", nullable: true, typeIndex: this.regex.regexType };
      // INC-26 P5 (CP1 delta 29286fa4 C-1 arm, brief §0.5/ruling(1)): the
      // stats struct's own ref, retiring BOTH `type:stats` (this arm
      // firing) and `expr:%async.settled:stats` (emitSettledPayload's own
      // call into mapType taking the refusing branch) at once — the SAME
      // code path, not two fixes. NEVER I32 (the bool-arm's own invariant
      // two arms up in mapTypeSoft: I32 out of that whole switch means
      // EITHER a genuine bool OR the unmappable placeholder — returning a
      // REF here keeps that guard intact without touching it).
      case "stats":
        return this.fs.statsRef();
      // INC-28 U1: child_process's result struct (childproc.ts) — never
      // fails, the same rule as stats; mapTypeSoft carries the same arm
      // (a captured or parameter spawnRes must not read the placeholder).
      case "spawnRes":
        return this.cp.spawnResRef();
      // INC-28 U2: the ChildProcess struct (childasync.ts) — never fails;
      // mapTypeSoft carries the same arm, and its array-element list
      // admits child (a ChildProcess[] must not soft-map to a placeholder).
      case "child":
        return this.cpa.childRef();
      // INC-28 U3: a piped child stream (childasync.ts) — never fails;
      // mapTypeSoft and its array-element list carry the same arm.
      case "childStream":
        return this.cpa.streamRef();
      // INC-29 U1: node:net's Socket and Server (net.ts) — never fail;
      // mapTypeSoft and its array-element list carry the same arms.
      case "netSocket":
        return this.net.sockRef();
      case "netServer":
        return this.net.srvRef();
      // INC-29 U2: node:http's IncomingMessage, ServerResponse and
      // ClientRequest (http.ts) — never fail in an http module.
      case "httpReq":
        return this.http.incRef();
      case "httpRes":
        return this.http.resRef();
      case "httpClientReq":
        return this.http.creqRef();
      // INC-27 U1: the $sym struct (symbols.ts) — ONE representation
      // whatever the symbol (registered or not, described or not), same
      // shape as bytes/promise/dyn/regex/stats just above: this arm
      // never fails. This arm's ABSENCE used to fall to the `default:`
      // below and refuse as `type:symbol`.
      case "symbol":
        return this.syms.symRef();
      // BigInt (bigint.ts): one struct for every value; never fails, and
      // mapTypeSoft and its array-element list carry the same arm.
      case "bigint":
        return this.big.bigRef();
      // INC-29 U3: the WHATWG URL and URLSearchParams (url-whatwg.ts) —
      // never fail; mapTypeSoft and its array-element list carry the same
      // arms.
      case "url":
        return this.urlEngine.urlRef();
      case "searchParams":
        return this.urlEngine.spRef();
      // INC-29 U4: a dgram.Socket (dgram.ts) and a SecureContext (tls.ts),
      // in the modules that reach them; mapTypeSoft carries the same arms.
      case "dgramSocket":
        if (this.dgramModule) return this.dgram.udpRef();
        this.refuse(`type:${t.kind}`, loc);
        return null;
      case "secureCtx":
        if (this.tlsModule) return this.tls.sctxRef();
        this.refuse(`type:${t.kind}`, loc);
        return null;
      // Unit G3: an FSWatcher (hostev.ts), in the modules that reach
      // fs.watch; mapTypeSoft carries the same arm.
      case "fsWatcher":
        if (this.hevWatch) return this.hev.watcherRef();
        this.refuse(`type:${t.kind}`, loc);
        return null;
      // fs/promises FileHandle: the descriptor struct (fs.ts fhType)
      case "fileHandle":
        return this.fs.fhRef();
      default:
        this.refuse(`type:${t.kind}`, loc);
        return null;
    }
  },

  /** Does `object:<className>` have a representation? The one condition
   * mapType's and mapTypeSoft's object arms — and the vector-element
   * mappability list — must share, or one signature gets two views. */
  objectMappable(className: string): boolean {
    return this.classes.info(className, undefined, true) !== null;
  },

  /** The pre-pass variant: a placeholder for unmappable types, NO refusal.
   * Only reachable bytes matter, and a placeholder can never become one:
   * the honest gate re-maps the same types before any module is emitted. */
  mapTypeSoft(t: WType): ValType {
    switch (t.kind) {
      case "f64":
        return F64;
      // mapType's procStream arm, in lockstep.
      case "procStream":
        return F64;
      case "bool":
        // I32 out of this whole switch means EITHER this arm (a genuine
        // bool) OR the unmappable placeholder (every failing sub-check
        // below — array/func/record/object/classval/map/set — falls to
        // I32 too, as does the unhandled default). mapValRepFor's soft
        // path (emitter.ts) leans on that being the ONLY two ways I32
        // comes out: it treats `val.kind === "i32" && t.kind !== "bool"`
        // as "did not resolve." Adding a new case that legitimately
        // answers I32 for something other than bool breaks that guard —
        // update it there too.
        return I32;
      case "string":
        return this.strVal;
      case "array": {
        // Must produce the SAME type mapType would wherever mapType
        // succeeds — a placeholder there makes two views of one
        // signature disagree, which validation catches as a call-site
        // type clash. Placeholder-elem vectors stay distinct via the key.
        const elem = this.mapTypeSoft(t.elem);
        // Grows with EVERY new mappable kind (the increment-6/7 lesson:
        // a lagging arm here is a call-site vs global type clash).
        const mappable =
          t.elem.kind === "f64" ||
          t.elem.kind === "bool" ||
          t.elem.kind === "string" ||
          t.elem.kind === "array" ||
          t.elem.kind === "func" ||
          t.elem.kind === "record" ||
          t.elem.kind === "union" ||
          t.elem.kind === "promise" ||
          t.elem.kind === "generator" ||
          t.elem.kind === "dyn" ||
          t.elem.kind === "jsval" ||
          t.elem.kind === "map" ||
          t.elem.kind === "set" ||
          t.elem.kind === "bytes" ||
          t.elem.kind === "arraybuffer" || // ArrayBuffer[] (docs/design/arraybuffer.md): mapType's arm never fails, the same lockstep
          t.elem.kind === "regex" ||
          t.elem.kind === "stats" || // INC-26 P5, CP1 delta 29286fa4 D-2/ruling(1)(ii): a `stats[]` must not soft-map to a placeholder while mapType succeeds on it (the increment-6/7 lockstep lesson this list's own header comment names) — latent (no program in the twelve builds one), fixed now per the ruling's own reasoning
          t.elem.kind === "child" || // INC-28 U2: a ChildProcess[] (mapType's child arm never fails), the lockstep this list's header comment names
          t.elem.kind === "childStream" || // INC-28 U3: a stream[] (mapType's childStream arm never fails), the same lockstep
          t.elem.kind === "netSocket" || // INC-29 U1: a Socket[] (mapType's netSocket arm never fails), the same lockstep
          t.elem.kind === "netServer" || // INC-29 U1: a Server[], the same lockstep
          (this.httpModule && (t.elem.kind === "httpReq" || t.elem.kind === "httpRes" || t.elem.kind === "httpClientReq")) || // INC-29 U2
          t.elem.kind === "url" || t.elem.kind === "searchParams" || // INC-29 U3: the same lockstep
          t.elem.kind === "bigint" ||
          t.elem.kind === "classval" || // `(typeof C)[]`: mapType's arm never fails, the same lockstep
          t.elem.kind === "symbol" || // INC-27 U1: mapTypeSoft must admit symbol wherever mapType does, including as an array element, or the I32 placeholder is declared for a field that actually holds a $sym struct — the same lockstep-bug class this list's own header comment names
          (t.elem.kind === "object" && this.objectMappable(t.elem.className));
        if (!mappable) return I32;
        const kind =
          t.elem.kind === "f64" ? "f64"
          : t.elem.kind === "bool" ? "bool"
          : t.elem.kind === "string" ? "string"
          : "ref";
        const storage = t.elem.kind === "bool" ? "i8" : elem;
        return this.vecs.vecRef(this.vecs.info(this.vecKeyFor(t), elem, storage, kind));
      }
      case "func": {
        // restAbi "jsval" keeps its I32 placeholder unchanged (never opts
        // in); a restAbi-absent rest type builds a REAL closPairFor pair
        // — the declared params soft-mapped as before, PLUS one trailing
        // slot for the boxed rest vector, using the SAME shared helper
        // closSigFor's hard-mapped arm reads below (mapTypeSoft never
        // calls closSigFor itself, but must still agree with it on the
        // trailing slot's shape).
        // restAbi "jsval" (unit A1): the declared list IS the signature
        // (closSigFor's jsvalRest arm) — the same pair, soft-mapped.
        const softParams = t.params.map((p) => this.mapTypeSoft(p));
        if (t.rest === true && t.restAbi !== "jsval") softParams.push(this.restTrailingValType());
        const pair = this.closPairFor(
          softParams,
          t.ret.kind === "void" ? [] : [this.mapTypeSoft(t.ret)],
        );
        return { kind: "ref", nullable: true, typeIndex: pair.clos };
      }
      case "record": {
        const info = this.recordInfo(t.shapeId, undefined, true);
        return info === null ? I32 : { kind: "ref", nullable: true, typeIndex: info.struct };
      }
      case "union":
        // mapType never fails on unions, so the soft map must answer the
        // same base ref (the consistency rule).
        return this.unions.baseRef();
      case "caught":
        // mapType never fails on caught — same consistency rule.
        return { kind: "ref", nullable: true, typeIndex: this.exc().caughtT };
      case "promise":
        // mapType never fails on promises either (one struct for all).
        return this.proms.promRef();
      case "generator":
        // mapType never fails on generators either — same arm, same
        // consistency rule (generators.ts's header).
        return this.gens.genRef(this.gens.info(t));
      case "%frameBase":
        return { kind: "ref", nullable: true, typeIndex: this.frameBaseType() };
      case "object": {
        // Same arm as mapType, in lockstep: an emitted class (errT and
        // its subtypes included) is its own struct, a runtime-rooted one
        // is the placeholder. Answering a placeholder where mapType
        // succeeds is the recurring increment-6/7/10 bug — one signature,
        // two views.
        const info = this.classes.info(t.className, undefined, true);
        return info === null ? I32 : this.classes.ref(info);
      }
      case "classval": {
        const cv = this.classValInfo(t.className, undefined, true);
        return cv === null ? this.noClassRef() : { kind: "ref", nullable: true, typeIndex: cv.objT };
      }
      case "dyn":
        // mapType never fails on dyn either — the consistency rule.
        return this.dyn.dynRef();
      case "jsval":
        // mapType never fails on jsval either (jsval ≡ dyn, above) — same
        // consistency rule.
        return this.dyn.dynRef();
      case "map":
      case "set": {
        const info = this.mapInfoFor(t, undefined, true);
        return info === null ? I32 : this.maps.mapRef(info);
      }
      case "bytes":
        // mapType never fails on bytes either — the consistency rule.
        return this.bytesB.bytesRef();
      case "arraybuffer":
        return this.bytesB.abRef();
      case "regex":
        // mapType never fails on regex either — same consistency rule,
        // same shape as bytes/promise/dyn/caught: ONE struct (%w.re.Regex,
        // regex-value.ts) for every regex value regardless of pattern —
        // literal interning lives INSIDE that struct's own construction
        // (regexLiteral()'s per-(source,flags) guard), not in a per-
        // pattern wasm type.
        return { kind: "ref", nullable: true, typeIndex: this.regex.regexType };
      // INC-26 P5 (CP1 delta 29286fa4 D-2/ruling(1)(i)): mapType never
      // fails on stats either — same consistency rule. MEASURED gap this
      // pass closes: without this arm, a `fs.Stats`-typed value reaching
      // mapTypeSoft (a captured variable, a function param) would
      // silently answer the I32 PLACEHOLDER instead of the struct ref —
      // the bool arm's own invariant above says I32 out of this switch
      // means EITHER a genuine bool OR that placeholder, and this case
      // must never be the second one for stats. Returning a REF here
      // needs no change at `mapValRepFor`'s own guard (its own comment,
      // repeated at the bool arm above).
      case "stats":
        return this.fs.statsRef();
      // INC-28 U1: mapType's spawnRes arm, in lockstep.
      case "spawnRes":
        return this.cp.spawnResRef();
      // INC-28 U2: mapType's child arm, in lockstep.
      case "child":
        return this.cpa.childRef();
      // INC-28 U3: mapType's childStream arm, in lockstep.
      case "childStream":
        return this.cpa.streamRef();
      // INC-29 U1: mapType's netSocket / netServer arms, in lockstep.
      case "netSocket":
        return this.net.sockRef();
      case "netServer":
        return this.net.srvRef();
      // INC-29 U2: mapType's http arms, in lockstep.
      case "httpReq":
        return this.httpModule ? this.http.incRef() : I32;
      case "httpRes":
        return this.httpModule ? this.http.resRef() : I32;
      case "httpClientReq":
        return this.httpModule ? this.http.creqRef() : I32;
      // INC-29 U4: mapType's dgramSocket / secureCtx arms, in lockstep.
      case "dgramSocket":
        return this.dgramModule ? this.dgram.udpRef() : I32;
      case "secureCtx":
        return this.tlsModule ? this.tls.sctxRef() : I32;
      // Unit G3: mapType's fsWatcher arm, in lockstep.
      case "fsWatcher":
        return this.hevWatch ? this.hev.watcherRef() : I32;
      case "fileHandle":
        return this.fs.fhRef();
      // INC-27 U1: mapType never fails on symbol either — same
      // consistency rule as every other never-fails arm above
      // (dyn/jsval/bytes/regex/stats). This case and mapType's own
      // "symbol" arm above land in one edit: leaving either one out
      // makes the two switches disagree, and a call site that reads the
      // soft answer where the honest one would refuse silently accepts
      // the I32 placeholder instead.
      case "symbol":
        return this.syms.symRef();
      case "bigint":
        return this.big.bigRef();
      // INC-29 U3: mapType's url / searchParams arms, in lockstep.
      case "url":
        return this.urlEngine.urlRef();
      case "searchParams":
        return this.urlEngine.spRef();
      default:
        return I32;
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    mapType: (typeof typesMapTypePart)["mapType"];
    objectMappable: (typeof typesMapTypePart)["objectMappable"];
    mapTypeSoft: (typeof typesMapTypePart)["mapTypeSoft"];
  }
}
