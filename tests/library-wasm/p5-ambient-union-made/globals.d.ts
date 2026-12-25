// Installed on the global object by bridge.ts; typed here only.
interface Shape { xs: Float32Array; ks: Uint32Array }
declare function pw_spot(idx: number, name: string): { at: string; side: "left" | "right" } | number;
declare function pw_wide(kind: number): boolean | number | [number, number] | null;
declare function pw_pair(kind: number): boolean | number | [number, number] | null;
declare function pw_list(idx: number): number[] | false | null;
declare function pw_shape(idx: number): Shape | "none" | null;
declare function pw_part(idx: number): Shape | "none" | null;
declare function pw_make(idx: number): Shape | string;
declare function pw_sides(idx: number): Shape | string;
