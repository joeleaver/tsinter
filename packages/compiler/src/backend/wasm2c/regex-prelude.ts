/* The regex profile's fixed C text: the object model and checked
 * accessors a host sees, their implementation, and the collector's mark
 * and collect. */

/** The object model, the checked accessors and the collector's controls:
 * what a host sees. */
export function preludeDecls(P: string): string {
  const U = P.toUpperCase();
  const H = `${U}HDR`;
  const D = `${U}PAYLOAD`;
  const API = `${U}API`;
  return `/* ── object model ─────────────────────────────────────────────────────
 * Every GC object is one allocation: this header, then the payload (array
 * elements, or a struct's fields as RxVal slots). Objects the translated
 * code allocates are linked on ${P}all and freed by ${P}collect(); a
 * FOREIGN object (the host's, e.g. a regex's bytecode) is never on that
 * list, never freed by the collector and never traced. */
typedef struct RxObj {
  struct RxObj *next;
  int32_t type;
  int32_t mark;
  int32_t len;
  int32_t foreign;
} RxObj;
typedef union {
  int32_t i;
  RxObj *r;
} RxVal;
#define ${H} ((sizeof(RxObj) + 7u) & ~(size_t)7u)
#define ${D}(o) ((void *)((char *)(o) + ${H}))

#ifndef ${API}
#define ${API} static
#endif
/* The host provides these two. */
${API} _Noreturn void ${P}trap(void);
${API} _Noreturn void ${P}oom(void);
/* Extra roots the host holds across a collection it asks for between
 * calls (a match loop's subject and capture array). */
#define ${U}NPIN 4
#ifdef ${U}DECLS_ONLY
${API} RxObj *${P}all;
${API} size_t ${P}since;
${API} RxObj *${P}pin[${U}NPIN];
#else
${API} RxObj *${P}all = 0;
${API} size_t ${P}since = 0;
${API} RxObj *${P}pin[${U}NPIN] = {0};
#endif
${API} RxObj *${P}new_array(int32_t type, size_t esz, int32_t len);
${API} void ${P}collect(void);
${API} void ${P}free_all(void);
static inline RxVal *${P}sf(RxObj *o) { return (RxVal *)${D}(o); }
static inline RxObj *${P}nn(RxObj *o) {
  if (!o) ${P}trap();
  return o;
}
static inline int32_t ${P}len(RxObj *o) { return ${P}nn(o)->len; }
static inline void ${P}bound(RxObj *o, int32_t i) {
  if (!o || (uint32_t)i >= (uint32_t)o->len) ${P}trap();
}
static inline int32_t ${P}get_u8(RxObj *o, int32_t i) {
  ${P}bound(o, i);
  return ((uint8_t *)${D}(o))[i];
}
static inline int32_t ${P}get_s8(RxObj *o, int32_t i) {
  ${P}bound(o, i);
  return ((int8_t *)${D}(o))[i];
}
static inline int32_t ${P}get_u16(RxObj *o, int32_t i) {
  ${P}bound(o, i);
  return ((uint16_t *)${D}(o))[i];
}
static inline int32_t ${P}get_s16(RxObj *o, int32_t i) {
  ${P}bound(o, i);
  return ((int16_t *)${D}(o))[i];
}
static inline int32_t ${P}get_i32(RxObj *o, int32_t i) {
  ${P}bound(o, i);
  return ((int32_t *)${D}(o))[i];
}
static inline RxObj *${P}get_ref(RxObj *o, int32_t i) {
  ${P}bound(o, i);
  return ((RxObj **)${D}(o))[i];
}
static inline void ${P}set_i8(RxObj *o, int32_t i, int32_t v) {
  ${P}bound(o, i);
  ((uint8_t *)${D}(o))[i] = (uint8_t)v;
}
static inline void ${P}set_i16(RxObj *o, int32_t i, int32_t v) {
  ${P}bound(o, i);
  ((uint16_t *)${D}(o))[i] = (uint16_t)v;
}
static inline void ${P}set_i32(RxObj *o, int32_t i, int32_t v) {
  ${P}bound(o, i);
  ((int32_t *)${D}(o))[i] = v;
}
static inline void ${P}set_ref(RxObj *o, int32_t i, RxObj *v) {
  ${P}bound(o, i);
  ((RxObj **)${D}(o))[i] = v;
}
`;
}

/** The allocator and the checked arithmetic the translation calls. */
export function preludeImpl(P: string): string {
  const U = P.toUpperCase();
  const H = `${U}HDR`;
  const D = `${U}PAYLOAD`;
  const API = `${U}API`;
  return `static RxObj *${P}alloc(int32_t type, size_t payload, int32_t len) {
  RxObj *o = (RxObj *)calloc(1, ${H} + payload);
  if (!o) ${P}oom();
  o->type = type;
  o->len = len;
  o->next = ${P}all;
  ${P}all = o;
  ${P}since += ${H} + payload;
  return o;
}
${API} RxObj *${P}new_array(int32_t type, size_t esz, int32_t len) {
  /* wasm reads the length unsigned: past 2^31 it is out of range, a trap */
  if (len < 0) ${P}trap();
  return ${P}alloc(type, esz * (size_t)len, len);
}
static RxObj *${P}new_struct(int32_t type, int32_t n) { return ${P}alloc(type, sizeof(RxVal) * (size_t)n, n); }
/* array.new_data: elements read little-endian from the passive segment. */
static RxObj *${P}new_data(int32_t type, size_t esz, const uint8_t *seg, size_t seglen, int32_t off, int32_t len) {
  if (len < 0 || (uint64_t)(uint32_t)off + (uint64_t)(uint32_t)len * esz > (uint64_t)seglen) ${P}trap();
  RxObj *o = ${P}new_array(type, esz, len);
  const uint8_t *s = seg + (uint32_t)off;
  for (int32_t k = 0; k < len; k++) {
    if (esz == 1) ((uint8_t *)${D}(o))[k] = s[k];
    else if (esz == 2) ((uint16_t *)${D}(o))[k] = (uint16_t)(s[2 * k] | (s[2 * k + 1] << 8));
    else ((int32_t *)${D}(o))[k] = (int32_t)((uint32_t)s[4 * k] | ((uint32_t)s[4 * k + 1] << 8) | ((uint32_t)s[4 * k + 2] << 16) | ((uint32_t)s[4 * k + 3] << 24));
  }
  return o;
}
static void ${P}copy(RxObj *d, int32_t di, RxObj *s, int32_t si, int32_t n, size_t esz) {
  if (!d || !s) ${P}trap();
  if ((uint64_t)(uint32_t)di + (uint32_t)n > (uint64_t)(uint32_t)d->len || (uint64_t)(uint32_t)si + (uint32_t)n > (uint64_t)(uint32_t)s->len) ${P}trap();
  memmove((char *)${D}(d) + (size_t)(uint32_t)di * esz, (char *)${D}(s) + (size_t)(uint32_t)si * esz, (size_t)(uint32_t)n * esz);
}
static inline int32_t ${P}div_s(int32_t a, int32_t b) {
  if (b == 0 || (a == INT32_MIN && b == -1)) ${P}trap();
  return a / b;
}
static inline int32_t ${P}div_u(int32_t a, int32_t b) {
  if (b == 0) ${P}trap();
  return (int32_t)((uint32_t)a / (uint32_t)b);
}
static inline int32_t ${P}rem_s(int32_t a, int32_t b) {
  if (b == 0) ${P}trap();
  return b == -1 ? 0 : a % b;
}
static inline int32_t ${P}rem_u(int32_t a, int32_t b) {
  if (b == 0) ${P}trap();
  return (int32_t)((uint32_t)a % (uint32_t)b);
}
static inline int32_t ${P}shr_s(int32_t a, int32_t b) {
  /* arithmetic: the sign bit shifts in (wasm i32.shr_s) */
  uint32_t n = (uint32_t)b & 31u;
  uint32_t u = (uint32_t)a >> n;
  if (a < 0 && n > 0) u |= ~(0xffffffffu >> n);
  return (int32_t)u;
}
`;
}

export function gcMark(P: string): string {
  const D = `${P.toUpperCase()}PAYLOAD`;
  return `/* ── the collector: mark from the module's reference globals, sweep the
 * allocation list. The host calls ${P}collect() only between top-level
 * calls, never while it still needs an object the translation allocated. */
static void ${P}mark(RxObj *o) {
  if (!o || o->mark || o->foreign) return;
  o->mark = 1;
  if (${P}type_kind[o->type] == 2) {
    for (int32_t k = 0; k < o->len; k++) ${P}mark(((RxObj **)${D}(o))[k]);
  } else if (${P}type_kind[o->type] == 3) {
    uint32_t refs = ${P}struct_refs[o->type];
    for (int32_t k = 0; k < o->len; k++)
      if (refs & (1u << k)) ${P}mark(${P}sf(o)[k].r);
  }
}`;
}

export function gcCollect(P: string): string {
  return `${P.toUpperCase()}API void ${P}collect(void) {
  ${P}mark_roots();
  for (int k = 0; k < ${P.toUpperCase()}NPIN; k++) ${P}mark(${P}pin[k]);
  RxObj **pp = &${P}all;
  while (*pp) {
    RxObj *o = *pp;
    if (o->mark) {
      o->mark = 0;
      pp = &o->next;
    } else {
      *pp = o->next;
      free(o);
    }
  }
  ${P}since = 0;
}
/* Frees every object, reachable or not, and puts every global back to its
 * initial value: the module as if never run (process exit, a library
 * reset). */
${P.toUpperCase()}API void ${P}free_all(void) {
  while (${P}all) {
    RxObj *o = ${P}all;
    ${P}all = o->next;
    free(o);
  }
  ${P}since = 0;
  for (int k = 0; k < ${P.toUpperCase()}NPIN; k++) ${P}pin[k] = 0;
  ${P}reset_globals();
}`;
}
