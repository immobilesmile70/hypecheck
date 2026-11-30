/** The connector contract has no AbortSignal. Ignore late results once the stream moves on. */
export function within<T>(operation: Promise<T>, milliseconds: number, signal: AbortSignal): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  let abort: () => void;
  return new Promise<T>((resolve, reject) => {
    abort = () => reject(new Error("Operation cancelled."));
    timer = setTimeout(() => reject(new Error("Source timed out.")), Math.max(0, milliseconds));
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    operation.then(resolve, reject);
  }).finally(() => {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  });
}
