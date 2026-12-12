/* Assembler part: the island engine's link, in a module that carries the
 * engine.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const islandEngineLinkPart = {
  engine(): NonNullable<typeof this.engineLink> {
    if (this.engineLink === null) throw new Error("emitter bug: an island op in a module that does not carry the engine");
    return this.engineLink;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    engine: (typeof islandEngineLinkPart)["engine"];
  }
}
