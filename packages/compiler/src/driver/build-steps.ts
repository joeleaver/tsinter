/* A build as steps, for code that has to run both ways: compile() waits for the
 * files it writes and for the C compiler, and analyze(), which is synchronous,
 * asks the same code whether a program builds and has nothing to wait for.
 *
 * Such code is a generator that hands out each promise it waits for (`wait`),
 * where an async function would `await` it, and calls others like it by `yield*`.
 * Everything else in it, exceptions included, is as in an async function. */

export type Steps<T> = Generator<Promise<unknown>, T, unknown>;

/** `await`, in steps. */
export function* wait<T>(promise: Promise<T>): Steps<T> {
  return (yield promise) as T;
}

/** What the steps come to, each promise waited for. */
export async function runSteps<T>(steps: Steps<T>): Promise<T> {
  let at = steps.next();
  while (at.done !== true) {
    let value: unknown;
    try {
      value = await at.value;
    } catch (error) {
      at = steps.throw(error);
      continue;
    }
    at = steps.next(value);
  }
  return at.value;
}

/** What steps that wait for nothing come to. */
export function runStepsNow<T>(steps: Steps<T>): T {
  const at = steps.next();
  if (at.done !== true) throw new Error("internal: a build that is to write no file waits for something");
  return at.value;
}
