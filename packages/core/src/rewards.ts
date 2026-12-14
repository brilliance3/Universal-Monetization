import type { AdResult } from '@brilliance/monetization-config-schema';
import type { CompletionOutcome, RewardLedger, RewardTransaction } from '@brilliance/monetization-reward-engine';
import { safeAsync } from './util.js';

export interface RewardSettlement {
  outcome: CompletionOutcome | 'not_started';
  granted: boolean;
}

/**
 * Close a reward transaction from the provider result. The ledger is idempotent, so the
 * app callback runs at most once per transaction. Failed / no-fill / timed-out ads are
 * abandoned (never granted).
 */
export async function settleReward(
  ledger: RewardLedger,
  tx: RewardTransaction,
  result: AdResult,
  onReward: ((tx: RewardTransaction) => void | Promise<void>) | undefined,
): Promise<RewardSettlement> {
  if (result.status !== 'completed' && result.status !== 'dismissed') {
    await ledger.abandon(tx.id);
    return { outcome: 'not_earned', granted: false };
  }
  const outcome = await ledger.complete(tx.id, result.rewardEarned === true, result.verificationRef);
  if (outcome !== 'granted') return { outcome, granted: false };
  await safeAsync(onReward, ledger.get(tx.id)!);
  return { outcome, granted: true };
}
