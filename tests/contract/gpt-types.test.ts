/// <reference types="google-publisher-tag" />
import { describe, expect, it } from 'vitest';
import { GPT_EVENTS, type GoogletagLike, type GptEventLike } from '@brilliance/monetization-adapter-gpt';

// Compile-time contract against @types/google-publisher-tag: the real `googletag` can be used
// where the adapter expects it, and every event name the adapter listens to exists in GPT.
const asLike = (g: typeof googletag): GoogletagLike => g;
const eventNames: readonly (keyof googletag.events.EventTypeMap)[] = Object.values(GPT_EVENTS);
// Payload fields the adapter reads exist on the real event types.
const renderEnded = (e: googletag.events.SlotRenderEndedEvent): Pick<GptEventLike, 'isEmpty'> => ({ isEmpty: e.isEmpty });
const rewardedReady = (e: googletag.events.RewardedSlotReadyEvent): Pick<GptEventLike, 'makeRewardedVisible'> => ({ makeRewardedVisible: () => e.makeRewardedVisible() });
const gmiReady = (e: googletag.events.GameManualInterstitialSlotReadyEvent): Pick<GptEventLike, 'makeGameManualInterstitialVisible'> => ({ makeGameManualInterstitialVisible: () => e.makeGameManualInterstitialVisible() });

describe('contract: Google Publisher Tag types', () => {
  it('the real googletag type is accepted by the adapter', () => {
    expect([asLike, renderEnded, rewardedReady, gmiReady].every((f) => typeof f === 'function')).toBe(true);
    expect(eventNames).toEqual(['slotRenderEnded', 'rewardedSlotReady', 'rewardedSlotGranted', 'rewardedSlotClosed', 'gameManualInterstitialSlotReady', 'gameManualInterstitialSlotClosed']);
  });
});
