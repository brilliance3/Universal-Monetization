import type { DecisionCode, PolicyDecision } from './types.js';

/**
 * Namespaces of the message catalogs in `i18n/catalogs/<lang>/` (universal-i18n layout).
 * `monetizationPayment` holds purchase text: put it in your app's `critical` namespaces so it is
 * shown only in reviewed languages.
 */
export const MESSAGE_NAMESPACES = { ads: 'monetization', payment: 'monetizationPayment' } as const;

/**
 * Key (in the `monetization` namespace) of the message that explains why an ad is not available,
 * or `null` when it is. The texts never reveal why a protection applies (age, new user).
 */
export function unavailableMessageKey(decision: Pick<PolicyDecision, 'code'> | DecisionCode): string | null {
  const code = typeof decision === 'string' ? decision : decision.code;
  return code === 'ALLOWED' ? null : `unavailable.${code}`;
}

/** Whole minutes until a blocked ad may be retried (for `unavailable.retryIn`), or `null`. */
export function retryMinutes(decision: Pick<PolicyDecision, 'retryAfterMs'>): number | null {
  const ms = decision.retryAfterMs;
  return typeof ms === 'number' && ms > 0 ? Math.ceil(ms / 60_000) : null;
}
