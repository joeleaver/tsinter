/* How FunctionLowering (smb/function-lowering.ts) abandons one function
 * after naming its refusal; lowerResumableFunctions catches it. */

/** Thrown to abandon ONE function after its refusal is recorded. The emit
 * sink's refuse already throws (WasmUnsupportedError, which propagates
 * straight out of the pass); the survey sink records and returns, and this
 * is what stops the survey from lowering a function it just declined. */
export class AsyncBail extends Error {}
