// Per-booking in-process mutex. The site runs as a single node process (node
// standalone adapter in one container), so an in-process lock is sufficient to
// serialize the payment callback, the expiry sweep and the admin actions that
// would otherwise race on the same booking.
const locks = new Map<string, Promise<void>>();

export function withBookingLock<T>(bookingId: string, task: () => Promise<T>): Promise<T> {
  const previous = locks.get(bookingId) ?? Promise.resolve();
  const run = previous.then(task, task);
  const gate = run.then(
    () => undefined,
    () => undefined
  );
  locks.set(bookingId, gate);
  void gate.then(() => {
    if (locks.get(bookingId) === gate) {
      locks.delete(bookingId);
    }
  });
  return run;
}
