import { setImmediate } from "node:timers/promises";

/**
 * Lets a test wait until the extension is done, however slow the machine is.
 *
 * The code under test only ever waits for the fakes a test gives it: storage, the database,
 * Chrome and messages. They are tracked here, so nothing running means that it is done.
 * Its own timers do not count. A test that needs one moves the clock with `t.mock.timers`.
 */
const running = new Map<symbol, string>();
const LIMIT_MS = 20_000;

export function trackWork<T>(name: string, work: Promise<T>): Promise<T> {
  const key = Symbol(name);
  running.set(key, name);
  const end = () => running.delete(key);
  work.then(end, end);
  return work;
}

/** The same object, with every promise that its methods return tracked. */
export function tracked<T extends object>(name: string, target: T): T {
  return new Proxy(target, {
    get(object, key) {
      const value: unknown = Reflect.get(object, key, object);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        const result: unknown = value.apply(object, args);
        return result instanceof Promise ? trackWork(`${name}.${String(key)}`, result) : result;
      };
    },
  });
}

/** Resolves when no tracked work is running and none was started by the end of the last. */
export async function settle(): Promise<void> {
  const limit = Date.now() + LIMIT_MS;
  do {
    // Everything that waited for finished work runs before the next turn, and starts more.
    await setImmediate();
    if (Date.now() > limit) {
      throw new Error(`Still running after ${LIMIT_MS} ms: ${[...running.values()].join(", ")}`);
    }
  } while (running.size > 0);
}
