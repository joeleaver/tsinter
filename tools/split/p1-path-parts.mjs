/* Unit P1's parts of PathBuilder (pathb/) and its comment repoints;
 * tools/split/p1-path.mjs runs them. */

export const PARTS = {
  internals: {
    header:
      "PathBuilder part: the internals posix and win32 share (scr_path.c's\n" +
      " * own): the separator test (isSep) and normalizeString, the\n" +
      " * dot-segment walk.",
    exportName: "pathInternalsPart",
    methods: ["isSepHelper", "normalizeStringHelper"],
  },
  "posix-components": {
    header:
      "PathBuilder part: posix isAbsolute, dirname, extname and basename,\n" +
      " * and toNamespacedPath (the identity on posix).",
    exportName: "pathPosixComponentsPart",
    methods: ["isAbsoluteHelper", "dirnameHelper", "extnameHelper", "basenameHelper", "toNamespacedPathHelper"],
  },
  "posix-normalize-join": {
    header: "PathBuilder part: posix normalize (normalizeRaw, normalize) and join.",
    exportName: "pathPosixNormalizeJoinPart",
    methods: ["normalizeRawHelper", "normalizeHelper", "joinHelper"],
  },
  "posix-resolve": {
    header: "PathBuilder part: posix resolve (it reads the cwd snapshot).",
    exportName: "pathPosixResolvePart",
    methods: ["resolveHelper"],
  },
  "posix-relative": {
    header: "PathBuilder part: posix relative.",
    exportName: "pathPosixRelativePart",
    methods: ["relativeHelper"],
  },
  "win32-predicates": {
    header:
      "PathBuilder part: the win32 internal predicates (scr_path_w32_*: the\n" +
      " * device root, ASCII lowering, case-insensitive compare, the colon\n" +
      " * index and the reserved names), win32 isAbsolute and\n" +
      " * toNamespacedPath.",
    exportName: "pathWin32PredicatesPart",
    methods: [
      "w32IsDeviceRootHelper", "w32LowerHelper", "w32IeqHelper", "w32ColonIndexHelper", "w32IsReservedHelper",
      "win32IsAbsoluteHelper", "win32ToNamespacedPathHelper",
    ],
  },
  "win32-dirname-extname": {
    header: "PathBuilder part: win32 dirname and extname.",
    exportName: "pathWin32DirnameExtnamePart",
    methods: ["win32DirnameHelper", "win32ExtnameHelper"],
  },
  "win32-basename": {
    header: "PathBuilder part: win32 basename.",
    exportName: "pathWin32BasenamePart",
    methods: ["win32BasenameHelper"],
  },
  "win32-normalize-raw": {
    header: "PathBuilder part: win32 normalize's core (w32NormalizeRaw).",
    exportName: "pathWin32NormalizeRawPart",
    methods: ["w32NormalizeRawHelper"],
  },
  "win32-join": {
    header: "PathBuilder part: win32 normalize (over w32NormalizeRaw) and join.",
    exportName: "pathWin32JoinPart",
    methods: ["win32NormalizeHelper", "win32JoinHelper"],
  },
  "win32-resolve": {
    header: "PathBuilder part: win32 resolve (it reads the cwd snapshot).",
    exportName: "pathWin32ResolvePart",
    methods: ["win32ResolveHelper"],
  },
  "win32-relative": {
    header: "PathBuilder part: win32 relative.",
    exportName: "pathWin32RelativePart",
    methods: ["win32RelativeHelper"],
  },
};

export const REPOINTS = [];
