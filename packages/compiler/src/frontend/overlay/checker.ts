/* The overlay's checker (docs/design/narrowing-after-calls.md §5.2): the
 * facade the lowering asks, with the original program's nodes in and out,
 * answered from the overlay program only — so no type, symbol or signature
 * of the two programs is ever mixed, and positions, names and source text
 * stay the original's.
 *
 * Every public method of CheckerFacade is overridden here (the overlay pins
 * that: a method added to the facade later must be classified, never
 * inherited by accident, since an inherited one would answer with untranslated
 * nodes). A node argument becomes its overlay counterpart, a node answer its
 * original one (translate.ts); everything else passes as it is, being the
 * overlay's own objects. */
import type { Node, SourceFile } from "typescript/unstable/ast";
import type { IndexInfo, Signature, Symbol as Ts7Symbol, Type, TypePredicate, TypeReference } from "typescript/unstable/sync";
import { isPropertyAccessExpression, isStatement } from "../ts7/adapter.js";
import { CheckerFacade } from "../ts7/checker.js";
import type { NodeTranslation } from "./translate.js";

export class OverlayChecker extends CheckerFacade {
  /** The asserted reads (original nodes) whose asserted type some answer
   * gave: the read's own, or that of an expression around it, in its
   * statement. */
  readonly askedAssertions = new Set<Node>();
  /** Each asserted read and the nodes around it, with the asserted reads
   * under them. */
  private readonly over = new Map<Node, Node[]>();

  constructor(
    /** The overlay program's own facade: it answers everything. */
    private readonly inner: CheckerFacade,
    private readonly nodes: NodeTranslation,
    /** The reads the overlay asserts (original nodes). */
    asserted: ReadonlySet<Node>,
  ) {
    super(inner.raw);
    for (const r of asserted) {
      if (isPropertyAccessExpression(r)) this.over.set(r.name, [r]);
      for (let a: Node | undefined = r; a !== undefined; a = a.parent) {
        const under = this.over.get(a);
        if (under === undefined) this.over.set(a, [r]);
        else under.push(r);
        if (isStatement(a)) break;
      }
    }
  }

  /** Notes the asserted reads an answer about `n` may come from. */
  private asked(n: Node): void {
    if (this.over.size === 0) return;
    for (const r of this.over.get(n) ?? []) this.askedAssertions.add(r);
  }

  /** The counterpart whose type is `n`'s: an asserted read's assertion. */
  private typed(n: Node): Node {
    this.asked(n);
    return this.nodes.assertionOf(n) ?? this.ov(n);
  }

  private ov<N extends Node>(n: N): N {
    return this.nodes.overlayOf(n);
  }

  private orig<N extends Node>(n: N): N {
    return this.nodes.originalOf(n);
  }

  /* ── nodes in or out ── */

  override rawDeclarationsOf(symbol: Ts7Symbol): readonly Node[] {
    return this.inner.rawDeclarationsOf(symbol).map((d) => this.orig(d));
  }

  override declarationsOf(symbol: Ts7Symbol): readonly Node[] {
    return this.inner.declarationsOf(symbol).map((d) => this.orig(d));
  }

  override valueDeclarationOf(symbol: Ts7Symbol): Node | undefined {
    const d = this.inner.valueDeclarationOf(symbol);
    return d === undefined ? undefined : this.orig(d);
  }

  override liveFunctionDeclarationFor(decl: Node): Node | null {
    const d = this.inner.liveFunctionDeclarationFor(this.ov(decl));
    return d === null ? null : this.orig(d);
  }

  override allFunctionDeclarationsOf(decl: Node): Node[] {
    return this.inner.allFunctionDeclarationsOf(this.ov(decl)).map((d) => this.orig(d));
  }

  override signatureDeclaration(signature: Signature): Node | undefined {
    const d = this.inner.signatureDeclaration(signature);
    return d === undefined ? undefined : this.orig(d);
  }

  override prefetchSourceFile(sf: SourceFile): void {
    this.inner.prefetchSourceFile(this.ov(sf));
  }

  override getTypeAtLocation(node: Node): Type {
    return this.inner.getTypeAtLocation(this.typed(node));
  }

  override getSymbolAtLocation(node: Node): Ts7Symbol | undefined {
    return this.inner.getSymbolAtLocation(this.ov(node));
  }

  override getContextualType(node: Node): Type | undefined {
    return this.inner.getContextualType(this.typed(node));
  }

  override getTypeFromTypeNode(node: Node): Type {
    return this.inner.getTypeFromTypeNode(this.ov(node));
  }

  override getShorthandAssignmentValueSymbol(node: Node): Ts7Symbol | undefined {
    // A widened shorthand is a property assignment in the overlay: the
    // value's symbol is its copy's.
    const value = this.nodes.shorthandValueOf(node);
    return value === undefined ? this.inner.getShorthandAssignmentValueSymbol(this.ov(node)) : this.inner.getSymbolAtLocation(value);
  }

  override getResolvedSignature(node: Node): Signature | undefined {
    this.asked(node);
    return this.inner.getResolvedSignature(this.ov(node));
  }

  override getSignatureFromDeclaration(node: Node): Signature | undefined {
    return this.inner.getSignatureFromDeclaration(this.ov(node));
  }

  override getConstantValue(node: Node): string | number | undefined {
    return this.inner.getConstantValue(this.ov(node));
  }

  override typeToString(type: Type, enclosingDeclaration?: Node, flags?: number): string {
    return this.inner.typeToString(type, enclosingDeclaration === undefined ? undefined : this.ov(enclosingDeclaration), flags);
  }

  override getTypeOfSymbolAtLocation(symbol: Ts7Symbol, location: Node): Type {
    this.asked(location);
    const at = this.ov(location);
    const assertion = this.nodes.assertionOf(location);
    if (assertion !== undefined && this.inner.getSymbolAtLocation(at) === symbol) return this.inner.getTypeAtLocation(assertion);
    return this.inner.getTypeOfSymbolAtLocation(symbol, at);
  }

  /* ── no node either way: the overlay's answer as it is ── */

  override setSymbolRedirect(fn: ((symbol: Ts7Symbol, use: "decl" | "alias") => Ts7Symbol | null) | null): void {
    this.inner.setSymbolRedirect(fn);
  }

  override symbolDeclaredIn(symbol: Ts7Symbol, pred: (path: string) => boolean): boolean {
    return this.inner.symbolDeclaredIn(symbol, pred);
  }

  override rawGetAliasedSymbol(symbol: Ts7Symbol): Ts7Symbol {
    return this.inner.rawGetAliasedSymbol(symbol);
  }

  override rawGetImmediateAliasedSymbol(symbol: Ts7Symbol): Ts7Symbol | null {
    return this.inner.rawGetImmediateAliasedSymbol(symbol);
  }

  /** The inner facade walks the whole chain: each hop is its own symbol
   * answer, and none of them is a node to translate. */
  override rawAliasChain(symbol: Ts7Symbol): Ts7Symbol[] {
    return this.inner.rawAliasChain(symbol);
  }

  override implementationOf(symbol: Ts7Symbol): Ts7Symbol {
    return this.inner.implementationOf(symbol);
  }

  override getCallSignatures(type: Type): readonly Signature[] {
    return this.inner.getCallSignatures(type);
  }

  override getConstructSignatures(type: Type): readonly Signature[] {
    return this.inner.getConstructSignatures(type);
  }

  override getPropertyOfType(type: Type, name: string): Ts7Symbol | undefined {
    return this.inner.getPropertyOfType(type, name);
  }

  override getAnyType(): Type {
    return this.inner.getAnyType();
  }

  override getStringType(): Type {
    return this.inner.getStringType();
  }

  override getNumberType(): Type {
    return this.inner.getNumberType();
  }

  override getTypeOfSymbol(symbol: Ts7Symbol): Type {
    return this.inner.getTypeOfSymbol(symbol);
  }

  override getAliasedSymbol(symbol: Ts7Symbol): Ts7Symbol {
    return this.inner.getAliasedSymbol(symbol);
  }

  override getDeclaredTypeOfSymbol(symbol: Ts7Symbol): Type {
    return this.inner.getDeclaredTypeOfSymbol(symbol);
  }

  override getReturnTypeOfSignature(signature: Signature): Type {
    return this.inner.getReturnTypeOfSignature(signature);
  }

  override getTypePredicateOfSignature(signature: Signature): TypePredicate | undefined {
    return this.inner.getTypePredicateOfSignature(signature);
  }

  override getBaseTypeOfLiteralType(type: Type): Type {
    return this.inner.getBaseTypeOfLiteralType(type);
  }

  override getNonNullableType(type: Type): Type {
    return this.inner.getNonNullableType(type);
  }

  override getPropertiesOfType(type: Type): readonly Ts7Symbol[] {
    return this.inner.getPropertiesOfType(type);
  }

  override getIndexInfosOfType(type: Type): readonly IndexInfo[] {
    return this.inner.getIndexInfosOfType(type);
  }

  override getTypeArguments(type: TypeReference): readonly Type[] {
    return this.inner.getTypeArguments(type);
  }

  override isArrayType(type: Type): boolean {
    return this.inner.isArrayType(type);
  }

  override isTupleType(type: Type): boolean {
    return this.inner.isTupleType(type);
  }

  override isArrayLikeType(type: Type): boolean {
    return this.inner.isArrayLikeType(type);
  }

  override getUnknownType(): Type {
    return this.inner.getUnknownType();
  }

  override getAwaitedType(type: Type): Type | undefined {
    return this.inner.getAwaitedType(type);
  }
}

/** The CheckerFacade methods OverlayChecker translates (a node in or out)
 * and those it passes through: together, every public method. The pin
 * (test/narrowing-overlay.test.ts) checks this list against the
 * facade, so a new method cannot slip through untranslated. */
export const TRANSLATED_METHODS: readonly string[] = [
  "rawDeclarationsOf", "declarationsOf", "valueDeclarationOf", "liveFunctionDeclarationFor", "allFunctionDeclarationsOf",
  "signatureDeclaration", "prefetchSourceFile", "getTypeAtLocation", "getSymbolAtLocation", "getContextualType",
  "getTypeFromTypeNode", "getShorthandAssignmentValueSymbol", "getResolvedSignature", "getSignatureFromDeclaration",
  "getConstantValue", "typeToString", "getTypeOfSymbolAtLocation",
];

export const PASSED_METHODS: readonly string[] = [
  "setSymbolRedirect", "symbolDeclaredIn", "rawGetAliasedSymbol", "rawGetImmediateAliasedSymbol", "rawAliasChain",
  "implementationOf", "getCallSignatures",
  "getConstructSignatures", "getPropertyOfType", "getAnyType", "getStringType", "getNumberType", "getTypeOfSymbol",
  "getAliasedSymbol", "getDeclaredTypeOfSymbol", "getReturnTypeOfSignature", "getTypePredicateOfSignature",
  "getBaseTypeOfLiteralType", "getNonNullableType", "getPropertiesOfType", "getIndexInfosOfType", "getTypeArguments",
  "isArrayType", "isTupleType", "isArrayLikeType", "getUnknownType", "getAwaitedType",
];
