/* readline Interface methods and string_decoder's StringDecoder. */
import { throwIfEmpty } from "../exprs/empty-use.js";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import { builtinEventName } from "../events/builtin-names.js";
import { BYTES_U8, F64, IrExpr, IrStmt, IrType, STRING, SrcLoc, VOID } from "../../../ir/nodes.js";

/** True when `node`'s checker type is readline's Interface (stdlib
   * provenance + the enclosing "readline" ambient module — the name alone
   * is too generic). The interface maps to an f64 handle, so the IR type
   * cannot discriminate it from a plain number. */
  function isReadlineTyped(L: Lowerer, node: ts.Expression): boolean {
    const t = L.checker.getTypeAtLocation(node);
    const sym = t.getAliasSymbol() ?? t.getSymbol();
    if (sym?.name !== "Interface") return false;
    return L.checker.declarationsOf(sym).some((d) => {
      if (!ts.isClassDeclaration(d) && !ts.isInterfaceDeclaration(d)) return false;
      if (!L.isStdlibFile(d.getSourceFile())) return false;
      let up: ts.Node | undefined = d.parent;
      while (up) {
        if (ts.isModuleDeclaration(up) && ts.isStringLiteral(up.name)) {
          return up.name.text === "readline" || up.name.text === "node:readline";
        }
        up = up.parent;
      }
      return false;
    });
  }

  export function lowerReadlineMethodCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken || access.questionDotToken) return null;
    if (!isReadlineTyped(L, access.expression)) return null;
    if (!L.isStdlibMember(access)) return null;
    const name = access.name.text;
    const loc = locOf(call);
    if (name === "question" && call.arguments.length === 2) {
      const receiver = L.lowerExprExpecting(access.expression, F64);
      const query = L.lowerExprExpecting(call.arguments[0]!, STRING);
      const cb = L.lowerExpr(call.arguments[1]!);
      if (cb.type.kind !== "func" || cb.type.ret.kind !== "void" || cb.type.params.length > 1) {
        L.unsupported(
          "SC1090",
          call.arguments[1]!,
          "question callbacks with more than one parameter or a return value",
        );
      }
      const param = cb.type.params[0];
      if (param !== undefined && param.kind !== "string") {
        L.unsupported(
          "SC1090",
          call.arguments[1]!,
          `question callbacks whose parameter is not 'string' (got '${L.fmt(param)}')`,
        );
      }
      return { kind: "libCall", fn: "rl.question", args: [receiver, query, cb], type: VOID, loc };
    }
    if (name === "close" && call.arguments.length === 0) {
      const receiver = L.lowerExprExpecting(access.expression, F64);
      return { kind: "libCall", fn: "rl.close", args: [receiver], type: VOID, loc };
    }
    if (name === "on" && call.arguments.length === 2) {
      const evT = L.typeOf(call.arguments[0]!);
      const event = evT.isStringLiteralType() ? evT.value : null;
      if (event !== "close") {
        L.noLowering(
          `readline.Interface.on(${event === null ? "non-literal event" : `"${event}"`}, ...)`,
          call.arguments[0]!,
          '"close" is the supported readline event (question(query, cb) is the line consumer)',
        );
      }
      if (!ts.isExpressionStatement(call.parent)) {
        L.unsupported(
          "SC1090",
          call,
          "chaining readline listener registration (the result is void here — register each listener as its own statement)",
        );
      }
      const named = builtinEventName(L, call.arguments[0]!, event, 1, "a readline event name");
      const receiver = L.lowerExprExpecting(access.expression, F64);
      const cb = L.lowerExpr(call.arguments[1]!);
      if (cb.type.kind !== "func" || cb.type.ret.kind !== "void" || cb.type.params.length > 0) {
        L.unsupported(
          "SC1090",
          call.arguments[1]!,
          "close listeners with parameters or a return value (use ())",
        );
      }
      return named({ kind: "libCall", fn: "rl.onClose", args: [receiver, cb], type: VOID, loc });
    }
    L.noLowering(
      `readline.Interface.${name}`,
      call,
      'question(query, cb), close(), and on("close", cb) are the supported Interface members',
      L.checker.getSymbolAtLocation(access.name),
    );
  }

/** True when `node`'s checker type is the node:string_decoder
   * StringDecoder (stdlib provenance, the isTimeoutTyped technique) — the
   * decoder maps to its one-field pending record, so the IR type alone
   * cannot discriminate it from a user record. */
  export function isStringDecoderTyped(L: Lowerer, node: ts.Expression): boolean {
    const t = L.checker.getTypeAtLocation(node);
    const sym = t.getAliasSymbol() ?? t.getSymbol();
    if (sym?.name !== "StringDecoder") return false;
    return L.checker.declarationsOf(sym).some(
      (d) =>
        (ts.isClassDeclaration(d) || ts.isInterfaceDeclaration(d)) &&
        L.isStdlibFile(d.getSourceFile()),
    );
  }

/** Method calls on StringDecoder receivers: `d.write(chunk)` decodes the
   * complete prefix of pending+chunk and re-buffers the trailing partial
   * sequence; `d.end()` flushes the buffered partial as its replacement
   * chars — Node's utf8 StringDecoder exactly (SEMANTICS.md), through the
   * interned %strdec helpers over the packed-f64 pending field. end(buf)
   * and the rest of @types/node's surface fence per member. Null for
   * non-decoder receivers. */
  export function lowerStringDecoderMethodCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken || access.questionDotToken) return null;
    if (!isStringDecoderTyped(L, access.expression)) return null;
    if (!L.isStdlibMember(access)) return null;
    const name = access.name.text;
    const loc = locOf(call);
    if (name === "write" && call.arguments.length === 1) {
      const receiver = L.lowerExpr(access.expression);
      if (receiver.type.kind !== "record") L.badType(access.expression, L.typeOf(access.expression));
      const chunk = L.lowerExpr(call.arguments[0]!);
      if (!(chunk.type.kind === "bytes" && chunk.type.elem === "u8")) {
        L.noLowering(
          `StringDecoder.write of '${L.fmt(chunk.type)}' data`,
          call.arguments[0]!,
          "Buffer/Uint8Array chunks decode (narrow unions first)",
        );
      }
      const helper = L.strdecHelper("write", receiver.type.shapeId, loc);
      const checked = throwIfEmpty(L, chunk, 'The "buf" argument must be an instance of Buffer, TypedArray, or DataView. Received undefined', "ERR_INVALID_ARG_TYPE");
      return { kind: "call", callee: helper, args: [receiver, checked], type: STRING, loc };
    }
    if (name === "end") {
      if (call.arguments.length !== 0) {
        L.noLowering(
          "StringDecoder.end with a buffer argument",
          call,
          "write the buffer, then end(): d.write(buf) + d.end() is Node's own equivalence",
        );
      }
      const receiver = L.lowerExpr(access.expression);
      if (receiver.type.kind !== "record") L.badType(access.expression, L.typeOf(access.expression));
      const helper = L.strdecHelper("end", receiver.type.shapeId, loc);
      return { kind: "call", callee: helper, args: [receiver], type: STRING, loc };
    }
    L.noLowering(
      `StringDecoder.${name}`,
      call,
      "write(buffer) and end() are the supported StringDecoder members",
      L.checker.getSymbolAtLocation(access.name),
    );
  }

/** The interned %strdec helpers: write(d, chunk) returns the decoded
   * complete prefix and re-buffers the trailing partial into the pending
   * field; end(d) flushes it. Both thread the packed-f64 state through
   * the pure strdec.* libCalls. */
  export function strdecHelper(L: Lowerer, op: "write" | "end", shapeId: string, loc: SrcLoc): string {
    const key = `strdec.${op}`;
    const existing = L.widthHelpers.get(key);
    if (existing) return existing;
    const name = `%strdec.${op}.${L.widthHelpers.size}`;
    L.widthHelpers.set(key, name);
    const recT: IrType = { kind: "record", shapeId };
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const pendingRead = (): IrExpr => ({
      kind: "recordGet",
      obj: ref("d.0", recT),
      shapeId,
      field: "%pending",
      type: F64,
      loc,
    });
    const encRead = (): IrExpr => ({
      kind: "recordGet",
      obj: ref("d.0", recT),
      shapeId,
      field: "%enc",
      type: STRING,
      loc,
    });
    const params: { localId: string; name: string; type: IrType }[] = [
      { localId: "d.0", name: "d", type: recT },
    ];
    const locals: { id: string; name: string; type: IrType; mutable: boolean }[] = [
      { id: "d.0", name: "d", type: recT, mutable: false },
      { id: "s.0", name: "s", type: STRING, mutable: false },
    ];
    let body: IrStmt[];
    if (op === "write") {
      params.push({ localId: "chunk.0", name: "chunk", type: BYTES_U8 });
      locals.splice(1, 0, { id: "chunk.0", name: "chunk", type: BYTES_U8, mutable: false });
      body = [
        {
          kind: "varDecl",
          localId: "s.0",
          init: { kind: "libCall", fn: "strdec.write", args: [encRead(), pendingRead(), ref("chunk.0", BYTES_U8)], type: STRING, loc },
          loc,
        },
        {
          kind: "recordSet",
          obj: ref("d.0", recT),
          shapeId,
          field: "%pending",
          value: { kind: "libCall", fn: "strdec.next", args: [encRead(), pendingRead(), ref("chunk.0", BYTES_U8)], type: F64, loc },
          loc,
        },
        { kind: "return", value: ref("s.0", STRING), loc },
      ];
    } else {
      body = [
        {
          kind: "varDecl",
          localId: "s.0",
          init: { kind: "libCall", fn: "strdec.end", args: [encRead(), pendingRead()], type: STRING, loc },
          loc,
        },
        {
          kind: "recordSet",
          obj: ref("d.0", recT),
          shapeId,
          field: "%pending",
          value: { kind: "numLit", value: 0, type: F64, loc },
          loc,
        },
        { kind: "return", value: ref("s.0", STRING), loc },
      ];
    }
    L.liftedFns.push({ name, params, returnType: STRING, locals, body, loc });
    return name;
  }
