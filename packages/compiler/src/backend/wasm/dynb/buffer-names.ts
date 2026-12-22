/* The names a Buffer answers `in` for and a Uint8Array does not: Node 24's
 * own names of `Buffer.prototype` (`parent` and `offset` among them) that
 * are not `in new Uint8Array(0)`. Generated from Node, not typed by hand;
 * wasm-gh904-typed-array-in.test.ts compares it with the running Node.
 *
 * PR #898's `dynb/bytes-table.ts` holds the same names; when it lands, it
 * should replace this list or this list should be derived from it. */
export const BUFFER_ONLY_NAMES: ReadonlySet<string> = new Set(
  [
    "readBigUInt64LE readBigUInt64BE readBigUint64LE readBigUint64BE readBigInt64LE readBigInt64BE",
    "writeBigUInt64LE writeBigUInt64BE writeBigUint64LE writeBigUint64BE writeBigInt64LE writeBigInt64BE",
    "readUIntLE readUInt32LE readUInt16LE readUInt8 readUIntBE readUInt32BE readUInt16BE readUintLE",
    "readUint32LE readUint16LE readUint8 readUintBE readUint32BE readUint16BE readIntLE readInt32LE",
    "readInt16LE readInt8 readIntBE readInt32BE readInt16BE writeUIntLE writeUInt32LE writeUInt16LE",
    "writeUInt8 writeUIntBE writeUInt32BE writeUInt16BE writeUintLE writeUint32LE writeUint16LE",
    "writeUint8 writeUintBE writeUint32BE writeUint16BE writeIntLE writeInt32LE writeInt16LE writeInt8",
    "writeIntBE writeInt32BE writeInt16BE readFloatLE readFloatBE readDoubleLE readDoubleBE writeFloatLE",
    "writeFloatBE writeDoubleLE writeDoubleBE asciiSlice base64Slice base64urlSlice latin1Slice hexSlice",
    "ucs2Slice utf8Slice asciiWrite base64Write base64urlWrite latin1Write hexWrite ucs2Write utf8Write",
    "parent offset copy equals inspect compare write toJSON swap16 swap32 swap64",
  ].join(" ").split(" "),
);
