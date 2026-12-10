/* The members invokeFn dispatches on a fetch value: the Response body
 * readers and their kinds, the Headers methods, and the Response
 * members fenced as not supported. */
import { K_TEXT, K_JSON, K_ARRAYBUFFER, K_BYTES } from "./layout.js";

export const RESPONSE_METHODS: Record<string, number> = {
  text: K_TEXT,
  json: K_JSON,
  arrayBuffer: K_ARRAYBUFFER,
  bytes: K_BYTES,
};

export const HEADERS_METHODS = ["get", "has", "getSetCookie", "forEach", "set", "append", "delete"];

export const FENCED_METHODS: Record<string, string> = {
  blob: "Response.blob() (Blob) is not supported yet",
  formData: "Response.formData() (FormData) is not supported yet",
  clone: "Response.clone() is not supported yet",
  getReader: "a ReadableStream reader is not supported yet",
};
