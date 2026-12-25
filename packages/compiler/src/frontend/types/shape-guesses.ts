/* The record shapes only a guess has mapped so far (GH #1047).
 *
 * A shape's key order, its optional keys and its order slot are those of the
 * type that is mapped to it first (SEMANTICS.md S041, S091). A `let` typed by
 * its writes (lowering/stmts/written-lets.ts) asks for their types at the
 * declaration, before the code that makes the values. If that counted as the
 * first mapping, the `let` would change how other records print. So those
 * mappings are guesses: a shape they add stays open until the program's own
 * code maps a type to it, and then has what that type says. Lowered code must
 * not have gone by another order before that, so a shape whose order is read
 * while it is open keeps it. Its fields can be read freely: they are its
 * identity, but for the `?` flags, which later types can change anyway
 * (ShapeRegistry.mergeOptional).
 *
 * The `let` can still decide: a read of it before the write, in a loop, maps
 * its type first and prints it. When the program then maps a type with
 * another key order to such a shape, its records would print in the order the
 * `let` brought: `contradicted` says so, and the build is refused. */
import type { IrRecordShape } from "../../ir/nodes.js";

/** What the first type mapped to a shape decides about it. */
export interface ShapeOrder {
  fields: IrRecordShape["fields"];
  declaredOrder?: string[] | undefined;
  memberOrder?: string[] | undefined;
  literalKeys?: true | undefined;
  /** declaredOrder is a spread literal's (ShapeRegistry.spreadOrdered). */
  spreadOrder?: true | undefined;
}

const ORDER_KEYS = ["declaredOrder", "memberOrder", "literalKeys"] as const;
type HeldOrder = Pick<IrRecordShape, (typeof ORDER_KEYS)[number]>;

type Mapped = { id: string; order: ShapeOrder };

export class ShapeGuesses {
  private depth = 0;
  private readonly open = new Map<string, { shape: IrRecordShape; held: HeldOrder }>();
  /** The open shapes a recursive type owns. */
  private readonly recursive = new Set<string>();
  /** The key order the guess gave each shape that has it still. */
  private readonly brought = new Map<string, readonly string[]>();
  private readonly against = new Set<IrRecordShape>();
  /** The shapes a generic class instance's fields were mapped to while it
   * was guessed. The instance is collected once, so its first use in the
   * program maps none of them again: `instanceUsed` does. */
  private readonly byInstance = new Map<string, Mapped[]>();
  private readonly collecting: Mapped[][] = [];

  /** Are types being mapped for a guess? */
  get on(): boolean {
    return this.depth > 0;
  }

  /** Runs `map`, whose mappings are guesses. */
  guess<T>(map: () => T): T {
    this.depth++;
    try {
      return map();
    } finally {
      this.depth--;
    }
  }

  isOpen(id: string): boolean {
    return this.open.has(id);
  }

  isRecursive(id: string): boolean {
    return this.recursive.has(id);
  }

  /** A guess added `shape`. Until it is closed its order is behind accessors
   * that close it. */
  add(shape: IrRecordShape, recursive: boolean): void {
    const held: HeldOrder = {};
    for (const key of ORDER_KEYS) {
      Object.assign(held, shape[key] === undefined ? {} : { [key]: shape[key] });
      Object.defineProperty(shape, key, {
        configurable: true,
        enumerable: true,
        get: () => {
          this.close(shape.id);
          return held[key];
        },
        set: (value: unknown) => Object.assign(held, { [key]: value }),
      });
    }
    this.open.set(shape.id, { shape, held });
    this.brought.set(shape.id, held.declaredOrder ?? shape.fields.map((f) => f.name));
    if (recursive) this.recursive.add(shape.id);
  }

  /** A guess mapped a type to the shape `id`, new or not. */
  mapped(id: string, order: ShapeOrder): void {
    for (const list of this.collecting) list.push({ id, order });
  }

  /** The shape has what it has from now on. */
  close(id: string): void {
    const open = this.open.get(id);
    if (open === undefined || this.on) return;
    this.open.delete(id);
    for (const key of ORDER_KEYS) delete open.shape[key];
    Object.assign(open.shape, open.held);
  }

  /** The program maps a type with the key order `order` to `shape`: its
   * first (`first`), which decides, or a later one. */
  programMaps(shape: IrRecordShape, order: readonly string[] | undefined, first: boolean): void {
    const ours = this.brought.get(shape.id);
    if (ours === undefined || order === undefined || order.join("\0") === ours.join("\0")) return;
    if (first) this.brought.delete(shape.id);
    else this.against.add(shape);
  }

  /** Does a shape whose records do not each keep their own key order
   * (`literalKeys`) have one from a guess that another type contradicts? */
  get contradicted(): boolean {
    return [...this.against].some((s) => s.literalKeys !== true);
  }

  /** Runs `collect`, which collects the generic class instance `name`. */
  collectInstance<T>(name: string, collect: () => T): T {
    if (!this.on) return collect();
    const list: Mapped[] = [];
    this.byInstance.set(name, list);
    this.collecting.push(list);
    try {
      return collect();
    } finally {
      this.collecting.pop();
    }
  }

  /** The instance `name`, collected before, is named again: the shapes its
   * fields map to, which are now mapped by the program (or, in a guess, by
   * the instance being collected). */
  instanceUsed(name: string, give: (id: string, order: ShapeOrder) => void): void {
    const list = this.byInstance.get(name);
    if (list === undefined) return;
    if (this.on) {
      for (const m of [...list]) this.mapped(m.id, m.order);
      return;
    }
    this.byInstance.delete(name);
    for (const m of list) if (this.isOpen(m.id)) give(m.id, m.order);
  }
}
