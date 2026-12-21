/* The parts of the split stateful-regex builder, as its file installs
 * them, and a real instance, whose fields must not hide them:
 * RegexStateBuilder (regex-state.ts, parts under regex-stateb/).
 * installPart itself: wasm-install-part.test.ts. */
import { describe, expect, test } from "vitest";
import { installedPartMethods } from "../src/partial-class/install-part.js";
import { RegexStateBuilder, type RegexStateDeps } from "../src/backend/wasm/regex-state.js";
import { reStateCorePart } from "../src/backend/wasm/regex-stateb/core.js";
import { reStateViewsPart } from "../src/backend/wasm/regex-stateb/views.js";
import { reStateMatchPart } from "../src/backend/wasm/regex-stateb/match.js";
import { reStateReplacePart } from "../src/backend/wasm/regex-stateb/replace.js";
import { reStateSplitPart } from "../src/backend/wasm/regex-stateb/split.js";
import { reStateGroupsPart } from "../src/backend/wasm/regex-stateb/groups.js";

describe("the RegexStateBuilder's parts", () => {
  const reStateParts: [string, object][] = [
    ["reStateCorePart", reStateCorePart],
    ["reStateViewsPart", reStateViewsPart],
    ["reStateMatchPart", reStateMatchPart],
    ["reStateReplacePart", reStateReplacePart],
    ["reStateSplitPart", reStateSplitPart],
    ["reStateGroupsPart", reStateGroupsPart],
  ];

  test("the parts listed here are exactly the parts regex-state.ts installs", () => {
    const listed = reStateParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(RegexStateBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on RegexStateBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of reStateParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(RegexStateBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a RegexStateBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its deps (every function is built on
    // first use), so empty deps make a real instance.
    const rs = new RegexStateBuilder({} as RegexStateDeps);
    const names = installedPartMethods(RegexStateBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(rs, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(rs, "cache")).toBe(true);
    expect(Object.hasOwn(rs, "d")).toBe(true);
  });
});
