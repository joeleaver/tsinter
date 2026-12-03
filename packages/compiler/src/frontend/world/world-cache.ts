/* Caches that live on the source world (source-world.ts).
 *
 * A frontend cache keyed by a file's name answers a question about one
 * compile's files, so it belongs to that compile's world: a module declares
 * its cache once, at top level, as a WorldMap or WorldSet, and every use
 * reaches the map of the world currently entered. A new world starts with
 * every cache empty; nothing a compile learned leaks into the next one. */

import { currentWorld } from "./source-world.js";

function storeOf<T>(handle: object, make: () => T): T {
  const caches = currentWorld().caches;
  let store = caches.get(handle) as T | undefined;
  if (store === undefined) {
    store = make();
    caches.set(handle, store);
  }
  return store;
}

/** A Map that lives on the current source world. */
export class WorldMap<K, V> implements Iterable<[K, V]> {
  private get map(): Map<K, V> {
    return storeOf(this, () => new Map<K, V>());
  }

  get(key: K): V | undefined {
    return this.map.get(key);
  }

  has(key: K): boolean {
    return this.map.has(key);
  }

  set(key: K, value: V): this {
    this.map.set(key, value);
    return this;
  }

  delete(key: K): boolean {
    return this.map.delete(key);
  }

  clear(): void {
    this.map.clear();
  }

  get size(): number {
    return this.map.size;
  }

  keys(): MapIterator<K> {
    return this.map.keys();
  }

  values(): MapIterator<V> {
    return this.map.values();
  }

  entries(): MapIterator<[K, V]> {
    return this.map.entries();
  }

  [Symbol.iterator](): MapIterator<[K, V]> {
    return this.map[Symbol.iterator]();
  }

  /** The current world's map itself, for a caller that hands out a
   * ReadonlyMap view. */
  current(): ReadonlyMap<K, V> {
    return this.map;
  }
}

/** A Set that lives on the current source world. */
export class WorldSet<T> implements Iterable<T> {
  private get set(): Set<T> {
    return storeOf(this, () => new Set<T>());
  }

  has(value: T): boolean {
    return this.set.has(value);
  }

  add(value: T): this {
    this.set.add(value);
    return this;
  }

  delete(value: T): boolean {
    return this.set.delete(value);
  }

  clear(): void {
    this.set.clear();
  }

  get size(): number {
    return this.set.size;
  }

  values(): SetIterator<T> {
    return this.set.values();
  }

  [Symbol.iterator](): SetIterator<T> {
    return this.set[Symbol.iterator]();
  }
}
