/**
 * House ads (cross-promotion of the developer's own apps, products and features).
 *
 * First-party only: nothing here loads third-party code or calls a network. The catalog is
 * plain data (`schemas/house-ad-catalog.schema.json`) the app bundles or fetches itself;
 * selection is a pure function; the rotation keeps a small local history so the same
 * promotion is not shown over and over. Whether a house ad may appear at all is still
 * decided by the policy engine (`house_ad` format) before any of this runs.
 */
import { APP_CONTEXTS, systemClock, type AppContext, type Clock, type StorageAdapter, type ValidationIssue } from '@brilliance/monetization-config-schema';

export const HOUSE_AD_CATALOG_VERSION = '1.0.0';

export interface HouseAdItem {
  /** Stable id, `[a-z0-9][a-z0-9_-]{0,63}`. */
  id: string;
  title: string;
  body?: string;
  /** Call to action label, e.g. "Try it". */
  cta?: string;
  /** `https://` link or an in-app path starting with `/`. */
  url: string;
  /** `https://` image or an app-relative path. */
  imageUrl?: string;
  /** Relative weight 1–100 (default 1). */
  weight?: number;
  /** Show only in these contexts (default: wherever the policy allows house ads). */
  contexts?: AppContext[];
  /** Language tags, matched by prefix (`ko` matches `ko-KR`). Default: all. */
  locales?: string[];
  /** e.g. `android`, `ios`, `web`. Default: all. */
  platforms?: string[];
  /** Hide when the user already owns one of these product ids (from entitlements). */
  hideIfOwned?: string[];
  /** ISO 8601 bounds. */
  startsAt?: string;
  endsAt?: string;
  /** Must be true to be shown to children / under-age users. Default false. */
  childSafe?: boolean;
  /** Per-item cap in a rolling 24 h window (default 3). */
  maxPerDay?: number;
}

export interface HouseAdCatalog {
  schemaVersion: string;
  items: HouseAdItem[];
}

export interface CatalogValidation {
  ok: boolean;
  catalog?: HouseAdCatalog;
  errors: ValidationIssue[];
}

const ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const LOCALE_RE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
const DATE_TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/i;
const PLATFORM_RE = /^[a-z][a-z0-9_-]{0,31}$/;
const ITEM_KEYS = new Set(['id', 'title', 'body', 'cta', 'url', 'imageUrl', 'weight', 'contexts', 'locales', 'platforms', 'hideIfOwned', 'startsAt', 'endsAt', 'childSafe', 'maxPerDay']);
const LIMITS = { title: 60, body: 140, cta: 24 } as const;

function isLink(v: unknown, allowRelative: boolean): boolean {
  if (typeof v !== 'string' || v.length > 2048) return false;
  if (allowRelative && /^\/(?!\/)[^\s]*$/.test(v)) return true;
  return /^https:\/\/[^\s/?#]+[^\s]*$/.test(v);
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Validate a catalog document. Unknown fields are errors, so typos never silently widen targeting. */
export function validateCatalog(input: unknown): CatalogValidation {
  const errors: ValidationIssue[] = [];
  const err = (path: string, message: string) => errors.push({ path, message });
  if (!isObj(input)) return { ok: false, errors: [{ path: '', message: 'catalog must be an object' }] };
  for (const k of Object.keys(input)) if (k !== 'schemaVersion' && k !== 'items' && k !== '$schema') err(k, 'unknown property');
  if (typeof input['schemaVersion'] !== 'string' || !/^1\.\d+\.\d+$/.test(input['schemaVersion'])) err('schemaVersion', 'must be 1.x.y');
  if (!Array.isArray(input['items'])) return { ok: false, errors: [...errors, { path: 'items', message: 'must be an array' }] };
  const ids = new Set<string>();
  input['items'].forEach((raw, i) => {
    const p = `items[${i}]`;
    if (!isObj(raw)) { err(p, 'must be an object'); return; }
    for (const k of Object.keys(raw)) if (!ITEM_KEYS.has(k)) err(`${p}.${k}`, 'unknown property');
    const id = raw['id'];
    if (typeof id !== 'string' || !ID_RE.test(id)) err(`${p}.id`, 'must match [a-z0-9][a-z0-9_-]{0,63}');
    else if (ids.has(id)) err(`${p}.id`, `duplicate id "${id}"`);
    else ids.add(id);
    for (const k of ['title', 'body', 'cta'] as const) {
      const v = raw[k];
      if (v === undefined && k !== 'title') continue;
      if (typeof v !== 'string' || v.trim() === '' || v.length > LIMITS[k]) err(`${p}.${k}`, `must be a non-empty string of at most ${LIMITS[k]} characters`);
    }
    if (!isLink(raw['url'], true)) err(`${p}.url`, 'must be an https:// URL or an in-app path starting with /');
    if (raw['imageUrl'] !== undefined && !isLink(raw['imageUrl'], true)) err(`${p}.imageUrl`, 'must be an https:// URL or an app-relative path');
    if (raw['weight'] !== undefined && (!Number.isInteger(raw['weight']) || (raw['weight'] as number) < 1 || (raw['weight'] as number) > 100)) err(`${p}.weight`, 'must be an integer 1–100');
    if (raw['maxPerDay'] !== undefined && (!Number.isInteger(raw['maxPerDay']) || (raw['maxPerDay'] as number) < 1 || (raw['maxPerDay'] as number) > 20)) err(`${p}.maxPerDay`, 'must be an integer 1–20');
    if (raw['childSafe'] !== undefined && typeof raw['childSafe'] !== 'boolean') err(`${p}.childSafe`, 'must be a boolean');
    const list = (k: string, ok: (v: unknown) => boolean, what: string) => {
      const v = raw[k];
      if (v === undefined) return;
      if (!Array.isArray(v) || v.length === 0 || !v.every(ok)) err(`${p}.${k}`, `must be a non-empty array of ${what}`);
    };
    list('contexts', (v) => (APP_CONTEXTS as readonly unknown[]).includes(v), 'app contexts');
    list('locales', (v) => typeof v === 'string' && LOCALE_RE.test(v), 'language tags');
    list('platforms', (v) => typeof v === 'string' && PLATFORM_RE.test(v), 'platform ids');
    list('hideIfOwned', (v) => typeof v === 'string' && v.length > 0 && v.length <= 128, 'product ids');
    for (const k of ['startsAt', 'endsAt']) {
      const v = raw[k];
      if (v !== undefined && (typeof v !== 'string' || !DATE_TIME_RE.test(v) || Number.isNaN(Date.parse(v)))) err(`${p}.${k}`, 'must be an RFC 3339 date-time');
    }
    if (typeof raw['startsAt'] === 'string' && typeof raw['endsAt'] === 'string' && Date.parse(raw['startsAt']) >= Date.parse(raw['endsAt'])) err(`${p}.endsAt`, 'must be after startsAt');
  });
  if (errors.length) return { ok: false, errors };
  return { ok: true, catalog: input as unknown as HouseAdCatalog, errors };
}

export interface SelectionContext {
  context: AppContext;
  now: number;
  locale?: string;
  platform?: string;
  /** Product ids the user owns (entitlements). */
  ownedProducts?: readonly string[];
  /** Child-directed or under-age treatment: only `childSafe` items qualify. */
  restrictedAudience: boolean;
  /** Impressions per item id in the last 24 h. */
  shownLast24h?: Readonly<Record<string, number>>;
  /** Last impression time per item id. */
  lastShownAt?: Readonly<Record<string, number>>;
  /** Item ids to skip (e.g. the one dismissed a moment ago). */
  exclude?: readonly string[];
}

export const DEFAULT_MAX_PER_DAY = 3;

/** Items that may be shown right now, before weighting. */
export function eligibleHouseAds(catalog: HouseAdCatalog, s: SelectionContext): HouseAdItem[] {
  const owned = new Set(s.ownedProducts ?? []);
  const locale = s.locale?.toLowerCase();
  return catalog.items.filter((it) => {
    if (s.exclude?.includes(it.id)) return false;
    if (s.restrictedAudience && it.childSafe !== true) return false;
    if (it.startsAt && Date.parse(it.startsAt) > s.now) return false;
    if (it.endsAt && Date.parse(it.endsAt) <= s.now) return false;
    if (it.contexts && !it.contexts.includes(s.context)) return false;
    if (it.locales && !(locale && it.locales.some((l) => locale === l.toLowerCase() || locale.startsWith(`${l.toLowerCase()}-`)))) return false;
    if (it.platforms && !(s.platform && it.platforms.includes(s.platform))) return false;
    if (it.hideIfOwned?.some((p) => owned.has(p))) return false;
    if ((s.shownLast24h?.[it.id] ?? 0) >= (it.maxPerDay ?? DEFAULT_MAX_PER_DAY)) return false;
    return true;
  });
}

/**
 * Pick one promotion: weighted random among eligible items, with the most recently shown
 * item avoided when there is an alternative. `random` is injectable for determinism.
 */
export function selectHouseAd(catalog: HouseAdCatalog, s: SelectionContext, random: () => number = Math.random): HouseAdItem | null {
  let pool = eligibleHouseAds(catalog, s);
  if (pool.length > 1 && s.lastShownAt) {
    const latest = pool.reduce((a, b) => ((s.lastShownAt![a.id] ?? -1) >= (s.lastShownAt![b.id] ?? -1) ? a : b));
    if (s.lastShownAt[latest.id] !== undefined) pool = pool.filter((i) => i !== latest);
  }
  if (pool.length === 0) return null;
  const total = pool.reduce((n, i) => n + (i.weight ?? 1), 0);
  let r = Math.min(Math.max(random(), 0), 0.999999999) * total;
  for (const item of pool) {
    r -= item.weight ?? 1;
    if (r < 0) return item;
  }
  /* v8 ignore next */
  return pool[pool.length - 1]!;
}

// ---------------------------------------------------------------------------
// Rotation history (local only, no identifiers)
// ---------------------------------------------------------------------------

const DAY_MS = 24 * 60 * 60 * 1000;

interface Stored { v: number; maxSeenAt: number; events: { id: string; t: number; k: 'i' | 'c' }[] }

export interface HouseAdStats {
  shownLast24h: Record<string, number>;
  clickedLast24h: Record<string, number>;
  lastShownAt: Record<string, number>;
}

export interface HouseAdRotationOptions {
  storage: StorageAdapter;
  storageKey: string;
  clock?: Clock;
}

/** Local impression/click history for rotation and per-item caps. Never throws. */
export class HouseAdRotation {
  private state: Stored = { v: 1, maxSeenAt: 0, events: [] };
  private readonly clock: Clock;
  private loaded = false;
  private writeChain: Promise<void> = Promise.resolve();

  constructor(private readonly options: HouseAdRotationOptions) {
    this.clock = options.clock ?? systemClock;
  }

  async load(): Promise<void> {
    try {
      const raw = await this.options.storage.get(this.options.storageKey);
      const parsed = raw ? (JSON.parse(raw) as Partial<Stored>) : null;
      if (parsed && typeof parsed.v === 'number' && parsed.v >= 1 && Array.isArray(parsed.events) && typeof parsed.maxSeenAt === 'number') {
        const events = parsed.events.filter((e) => e && typeof e.id === 'string' && typeof e.t === 'number' && (e.k === 'i' || e.k === 'c'));
        this.state = { ...parsed, v: parsed.v, maxSeenAt: Math.max(parsed.maxSeenAt, this.state.maxSeenAt), events: [...events, ...this.state.events] } as Stored;
      }
    } catch { /* start empty */ }
    this.loaded = true;
  }

  /** Effective now: never earlier than the latest time seen (clock rollback cannot reset caps). */
  now(): number {
    this.state.maxSeenAt = Math.max(this.state.maxSeenAt, this.clock.now());
    return this.state.maxSeenAt;
  }

  recordImpression(id: string): void { this.record(id, 'i'); }
  recordClick(id: string): void { this.record(id, 'c'); }

  stats(): HouseAdStats {
    const cutoff = this.now() - DAY_MS;
    const out: HouseAdStats = { shownLast24h: {}, clickedLast24h: {}, lastShownAt: {} };
    for (const e of this.state.events) {
      if (e.k === 'i') out.lastShownAt[e.id] = Math.max(out.lastShownAt[e.id] ?? 0, e.t);
      if (e.t <= cutoff) continue;
      const bucket = e.k === 'i' ? out.shownLast24h : out.clickedLast24h;
      bucket[e.id] = (bucket[e.id] ?? 0) + 1;
    }
    return out;
  }

  flush(): Promise<void> { return this.writeChain; }

  private record(id: string, k: 'i' | 'c'): void {
    const t = this.now();
    // Keep 7 days of history, bounded.
    this.state.events = [...this.state.events.filter((e) => e.t > t - 7 * DAY_MS), { id, t, k }].slice(-1000);
    if (!this.loaded) return;
    const payload = JSON.stringify(this.state);
    this.writeChain = this.writeChain.then(() => this.options.storage.set(this.options.storageKey, payload)).catch(() => { /* never break the app */ });
  }
}
