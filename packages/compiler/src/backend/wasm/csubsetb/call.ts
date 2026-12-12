/* FnGen part: calls: the unit's own functions, the externs and the
 * builtins the subset knows.
 *
 * Installed on FnGen.prototype by installPart (csubset.ts). */
import type { CT, Expr } from "./ast.js";
import type { FnGen } from "../csubset.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const fnGenCallPart = {
  call(this: FnGen, e: Extract<Expr, { k: "call" }>): CT {
    const c = this.code;
    if (e.name === "fabs" || e.name === "sqrt" || e.name === "floor") {
      if (e.args.length !== 1) this.err(e.line, `${e.name} takes one argument`);
      this.emitAs(e.args[0]!, "double");
      if (e.name === "fabs") c.f64Abs();
      else if (e.name === "sqrt") c.f64Sqrt();
      else c.f64Floor();
      return "double";
    }
    // int arrays need no instantiation (bigint-src.ts): `ia_new(n)` is
    // array.new_default (n zeros), `ia_len(a)` array.len
    if (e.name === "ia_len" || (e.name === "ia_new" && this.cc.ext === undefined)) {
      if (e.args.length !== 1) this.err(e.line, `${e.name} takes one argument`);
      if (e.name === "ia_len") {
        if (this.emit(e.args[0]!) !== "ia") this.err(e.line, "ia_len of a non-int array");
        c.arrayLen();
        return "int";
      }
      this.emitAs(e.args[0]!, "int");
      c.arrayNewDefault(this.cc.ia);
      return "ia";
    }
    const x = this.cc.ext;
    if (x !== undefined) {
      if (e.name === "ea_new" || e.name === "ia_new") {
        this.emitAs(e.args[0]!, "int");
        c.arrayNewDefault(e.name === "ea_new" ? x.arrayType : this.cc.ia);
        return e.name === "ea_new" ? "ea" : "ia";
      }
      if (e.name === "ea_copy") {
        e.args.forEach((a, i) => this.emitAs(a, i === 0 || i === 2 ? "ea" : "int"));
        c.arrayCopy(x.arrayType, x.arrayType);
        c.i32Const(0);
        return "int";
      }
      if (e.name === "sort_threw") {
        c.globalGet(x.excKindGlobal);
        return "int";
      }
      const ext = x.externs[e.name];
      if (ext !== undefined) {
        if (ext.params.length !== e.args.length) this.err(e.line, `${e.name} takes ${ext.params.length} arguments`);
        e.args.forEach((a, i) => this.emitAs(a, ext.params[i]!));
        c.call(ext.index);
        return ext.ret;
      }
    }
    const f = this.unit.funcs.get(e.name);
    if (f === undefined) this.err(e.line, `unknown function ${e.name}`);
    if (f.params.length !== e.args.length) this.err(e.line, `${e.name} takes ${f.params.length} arguments`);
    e.args.forEach((a, i) => {
      const pt = f.params[i]!.t;
      const at = this.typeOf(a);
      if ((pt === "fa" || pt === "ia" || pt === "ea") && at !== pt) this.err(e.line, `argument ${i + 1} of ${e.name}: ${at} for ${pt}`);
      this.emitAs(a, pt);
    });
    c.call(this.callee(e.name));
    return f.ret;
  },
} satisfies ThisType<FnGen> & PartMethods;

declare module "../csubset.js" {
  interface FnGen {
    call: (typeof fnGenCallPart)["call"];
  }
}
