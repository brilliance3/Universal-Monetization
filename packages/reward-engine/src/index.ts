import { secureRandomId, systemClock, type Clock, type StorageAdapter } from '@brilliance/monetization-config-schema';

export interface RewardSpec {
  /** App-defined reward identifier, e.g. "hint", "extra_try", "ai_credit". */
  type: string;
  amount: number;
  /**
   * Rewards with real server cost or cross-account value (AI credits, shared items)
   * must not be granted from a client-side completion event alone (spec §8.2).
   * When true the transaction waits in `pending_verification` until
   * {@link RewardLedger.confirmVerified} is called with a server verdict.
   */
  requiresServerVerification?: boolean;
  /**
   * Declares that the reward changes competitive outcomes (attack, defence, score…).
   * Such rewards are refused outright (spec §8.1).
   */
  affectsCompetitiveOutcome?: boolean;
}

export type RewardTxStatus = 'pending' | 'granted' | 'not_earned' | 'pending_verification' | 'rejected' | 'abandoned';

export interface RewardTransaction {
  id: string;
  reward: RewardSpec;
  placement: string;
  createdAt: number;
  updatedAt: number;
  status: RewardTxStatus;
  /**
   * Reference the ad network will send back in its server-side verification callback
   * (AdMob SSV `custom_data`). The app's server looks the verdict up by it.
   */
  verificationRef?: string;
}

export type CompletionOutcome =
  | 'granted'
  | 'duplicate'
  | 'not_earned'
  | 'pending_verification'
  | 'unknown_transaction';

export class RewardPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RewardPolicyError';
  }
}

export interface RewardLedgerOptions {
  storage: StorageAdapter;
  storageKey: string;
  clock?: Clock;
  idGenerator?: () => string;
  /** Number of settled transactions retained for duplicate detection. */
  retain?: number;
}

let fallbackSeq = 0;

/**
 * Transaction ids: a Web Crypto id where available. Without one, a time-and-sequence id that is
 * unique on this device (what the ledger needs) but not secret; server verification never relies on
 * it — the AdMob adapter sends its own unguessable `verificationRef`, or none.
 */
export function defaultIdGenerator(): string {
  const id = secureRandomId();
  if (id) return id;
  fallbackSeq = (fallbackSeq + 1) % 1_000_000;
  return `tx-${Date.now().toString(36)}-${fallbackSeq.toString(36)}`;
}

/**
 * Idempotent reward ledger.
 *
 * A transaction id is created before the ad is shown. A grant happens at most once
 * per id — duplicate provider callbacks, retries and app restarts all resolve to
 * `duplicate`. State is persisted *before* `granted` is returned, so a crash after a
 * grant can never cause a second grant on restart.
 */
export class RewardLedger {
  private txs = new Map<string, RewardTransaction>();
  private readonly clock: Clock;
  private readonly newId: () => string;
  private readonly retain: number;
  private writeChain: Promise<void> = Promise.resolve();
  /** Top-level fields of the stored ledger (version and any fields a newer SDK added). */
  private meta: Record<string, unknown> = { v: 1 };
  private loaded = false;

  constructor(private readonly options: RewardLedgerOptions) {
    this.clock = options.clock ?? systemClock;
    this.newId = options.idGenerator ?? defaultIdGenerator;
    this.retain = options.retain ?? 500;
  }

  /** Load persisted transactions. Transactions created before loading are kept (never overwritten). */
  async load(): Promise<void> {
    try {
      const raw = await this.options.storage.get(this.options.storageKey);
      const parsed = raw ? (JSON.parse(raw) as { v?: unknown; txs?: RewardTransaction[] } & Record<string, unknown>) : null;
      // Same contract as the frequency state: a newer ledger version only adds fields, so it is
      // read through its v1 fields and written back with its version and extra fields intact.
      if (parsed && typeof parsed.v === 'number' && Number.isInteger(parsed.v) && parsed.v >= 1 && Array.isArray(parsed.txs) && !this.loaded) {
        const { txs: _txs, ...meta } = parsed;
        this.meta = { ...meta, v: parsed.v };
        for (const tx of parsed.txs) {
          if (typeof tx?.id !== 'string' || typeof tx.status !== 'string' || this.txs.has(tx.id)) continue;
          // A transaction still `pending` from a previous run never received a completion:
          // there is no evidence the ad was watched, so it is abandoned (not granted).
          if (tx.status === 'pending') tx.status = 'abandoned';
          this.txs.set(tx.id, tx);
        }
      }
    } catch {
      /* corrupt ledger: start empty */
    }
    const early = this.txs.size > 0;
    this.loaded = true;
    if (early) await this.persist();
  }

  begin(reward: RewardSpec, placement: string): RewardTransaction {
    if (reward.affectsCompetitiveOutcome) {
      throw new RewardPolicyError('rewards that affect competitive outcomes are not allowed');
    }
    if (!(reward.amount > 0) || !Number.isFinite(reward.amount)) throw new RewardPolicyError('reward amount must be a positive number');
    if (!reward.type) throw new RewardPolicyError('reward type is required');
    const now = this.clock.now();
    const tx: RewardTransaction = { id: this.newId(), reward: { ...reward }, placement, createdAt: now, updatedAt: now, status: 'pending' };
    this.txs.set(tx.id, tx);
    return { ...tx };
  }

  /** Record the provider's completion. Safe to call any number of times per id. */
  async complete(id: string, rewardEarned: boolean, verificationRef?: string): Promise<CompletionOutcome> {
    const tx = this.txs.get(id);
    if (!tx) return 'unknown_transaction';
    if (tx.status === 'pending' && verificationRef && !tx.verificationRef) tx.verificationRef = verificationRef;
    if (tx.status !== 'pending') {
      if (tx.status === 'granted') return 'duplicate';
      if (tx.status === 'pending_verification') return 'pending_verification';
      return 'duplicate';
    }
    if (!rewardEarned) {
      this.settle(tx, 'not_earned');
      await this.persist();
      return 'not_earned';
    }
    if (tx.reward.requiresServerVerification) {
      this.settle(tx, 'pending_verification');
      await this.persist();
      return 'pending_verification';
    }
    this.settle(tx, 'granted');
    await this.persist();
    return 'granted';
  }

  /** Apply a server-side verification verdict (SSV). Grants at most once. */
  async confirmVerified(id: string, verified: boolean): Promise<CompletionOutcome> {
    const tx = this.txs.get(id);
    if (!tx) return 'unknown_transaction';
    if (tx.status === 'granted') return 'duplicate';
    if (tx.status !== 'pending_verification') return 'duplicate';
    this.settle(tx, verified ? 'granted' : 'rejected');
    await this.persist();
    return verified ? 'granted' : 'not_earned';
  }

  /** Mark a pending transaction as abandoned (ad failed or never shown). */
  async abandon(id: string): Promise<void> {
    const tx = this.txs.get(id);
    if (!tx || tx.status !== 'pending') return;
    this.settle(tx, 'abandoned');
    await this.persist();
  }

  get(id: string): RewardTransaction | undefined {
    const tx = this.txs.get(id);
    return tx ? { ...tx } : undefined;
  }

  /** The transaction an SSV callback refers to (by `custom_data`), if still retained. */
  findByVerificationRef(ref: string): RewardTransaction | undefined {
    for (const tx of this.txs.values()) if (tx.verificationRef === ref) return { ...tx };
    return undefined;
  }

  list(status?: RewardTxStatus): RewardTransaction[] {
    return [...this.txs.values()].filter((t) => !status || t.status === status).map((t) => ({ ...t }));
  }

  private settle(tx: RewardTransaction, status: RewardTxStatus): void {
    tx.status = status;
    tx.updatedAt = this.clock.now();
  }

  private persist(): Promise<void> {
    if (!this.loaded) return this.writeChain;
    // Keep every unsettled tx plus the most recent `retain` settled ones.
    const all = [...this.txs.values()].sort((a, b) => a.createdAt - b.createdAt);
    const open = all.filter((t) => t.status === 'pending' || t.status === 'pending_verification');
    const settled = all.filter((t) => t.status !== 'pending' && t.status !== 'pending_verification').slice(-this.retain);
    const keep = new Set([...open, ...settled].map((t) => t.id));
    for (const id of [...this.txs.keys()]) if (!keep.has(id)) this.txs.delete(id);
    const payload = JSON.stringify({ ...this.meta, txs: [...this.txs.values()] });
    this.writeChain = this.writeChain
      .then(() => this.options.storage.set(this.options.storageKey, payload))
      .catch(() => { /* never break the app */ });
    return this.writeChain;
  }
}
