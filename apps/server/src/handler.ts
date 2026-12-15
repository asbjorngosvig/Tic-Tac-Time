import type { z } from 'zod';
import type { Ack } from '@ttt/shared';

/**
 * Wraps a handler so it validates the payload and always answers through the ack.
 * Malformed messages (bad payload, missing ack callback) never reach game logic.
 * `fn` may return a promise (account/storage handlers); a rejection answers `SERVER_ERROR`.
 */
export function handler<S extends z.ZodType, R extends Ack<object>>(
  schema: S,
  fn: (payload: z.infer<S>) => R | Promise<R>,
) {
  return (payload: unknown, ack: unknown): void => {
    if (typeof ack !== 'function') return;
    const reply = ack as (res: R | Ack) => void;
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      reply({ ok: false, error: 'INVALID_PAYLOAD' });
      return;
    }
    try {
      const out = fn(parsed.data);
      if (out instanceof Promise) {
        out.then(reply, (err: unknown) => {
          console.error('handler error', err);
          reply({ ok: false, error: 'SERVER_ERROR' });
        });
      } else {
        reply(out);
      }
    } catch (err) {
      console.error('handler error', err);
      reply({ ok: false, error: 'INVALID_PAYLOAD' });
    }
  };
}
