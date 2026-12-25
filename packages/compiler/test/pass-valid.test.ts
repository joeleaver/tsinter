/* Which stops at keyed writes does another lowering of the program have too
 * (frontend/lowering/pass-valid.ts)? What cannot be told is new. */
import { describe, expect, test } from "vitest";
import { type KeyedWrite, stopsWithin } from "../src/frontend/lowering/pass-valid.js";

const at = (place: string, stops: boolean, perInstance = false): KeyedWrite => ({ place, stops, perInstance });
const stop = at("p", true);
const write = at("p", false);

describe("the stops of one lowering within another's", () => {
  test("one write at the place, which stops in both", () => {
    expect(stopsWithin([stop], [stop])).toBe(true);
    expect(stopsWithin([stop, at("q", false)], [at("q", true), stop])).toBe(true);
  });

  test("the place has no stop in the other", () => {
    expect(stopsWithin([stop], [])).toBe(false);
    expect(stopsWithin([stop], [write])).toBe(false);
    expect(stopsWithin([stop], [at("q", true)])).toBe(false);
    expect(stopsWithin([stop, at("q", true)], [stop, at("q", false)])).toBe(false);
  });

  test("several writes at the place, in either", () => {
    expect(stopsWithin([stop, stop], [stop])).toBe(false);
    expect(stopsWithin([stop, write], [stop])).toBe(false);
    expect(stopsWithin([stop], [stop, write])).toBe(false);
    expect(stopsWithin([stop, stop], [stop, stop])).toBe(false);
  });

  test("a write of an instance, in either", () => {
    const instance = at("p", true, true);
    expect(stopsWithin([instance], [instance])).toBe(false);
    expect(stopsWithin([stop], [instance])).toBe(false);
    expect(stopsWithin([instance], [stop])).toBe(false);
  });

  test("writes that do not stop are no matter", () => {
    expect(stopsWithin([write, write, at("q", false, true)], [])).toBe(true);
  });
});
