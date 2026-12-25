// Installed on the global object by bridge.ts; typed here only.
interface Mesh { positions: Float32Array; triangles: Uint32Array }
declare function pw_action(kind: number): boolean | number | [number, number] | null;
declare function pw_plane(idx: number): number[] | false | null;
declare function pw_socket(idx: number, name: string): { ref: string; kind: "2d" | "3d" } | number;
declare function pw_mesh(idx: number): Mesh | "model" | null;
declare function pw_cut(idx: number): [Mesh | null, Mesh | null] | string;
declare function pw_held(idx: number): { count: number } | string;
