// C# port of the Universal Monetization AI usage engine (pure functions, Unity / .NET).
//
// The TypeScript package @brilliance/monetization-usage-engine is the reference. This port must
// give the same decisions, grant outcomes and states for every step in
// schemas/conformance/usage-vectors.json (the Conformance project checks that). AiUsageState has
// the reference's field names, so it serialises to the same JSON with any JSON library.
//
// A client-side counter can be reset by reinstalling the app: run the same functions on the
// server too, against the server's copy of the state.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;

namespace Brilliance.Monetization.Usage
{
    public sealed class AiTierConfig
    {
        public string Id = "";
        public string? Entitlement;
        /// <summary><c>null</c> = no daily limit.</summary>
        public long? DailyQuota;
        /// <summary><c>null</c> = no monthly limit.</summary>
        public long? MonthlyQuota;
    }

    public sealed class AiRewardedTopUp
    {
        public bool Enabled;
        public long UnitsPerAd;
        public long MaxPerDay;
    }

    /// <summary>The <c>ai</c> section of monetization.schema.json (validated by the TypeScript config-schema).</summary>
    public sealed class AiUsageConfig
    {
        public bool Enabled;
        public string UnitLabel = "request";
        public string FreeTier = "free";
        public IReadOnlyList<AiTierConfig> Tiers = Array.Empty<AiTierConfig>();
        public AiRewardedTopUp RewardedTopUp = new AiRewardedTopUp();
        public bool DataSharingConsentRequired = true;
    }

    /// <summary>Per-user usage state (JSON field names: v, day, dayUsed, month, monthUsed, topUpsToday, bonus, credits, refs, dataSharingConsent, maxSeenAt).</summary>
    public sealed class AiUsageState
    {
        public long V = UsageEngine.StateVersion;
        public long Day;
        public long DayUsed;
        public string Month = "1970-01";
        public long MonthUsed;
        public long TopUpsToday;
        public long Bonus;
        public long Credits;
        public List<string> Refs = new List<string>();
        public bool? DataSharingConsent;
        public long MaxSeenAt;

        public AiUsageState Copy()
        {
            var c = (AiUsageState)MemberwiseClone();
            c.Refs = new List<string>(Refs);
            return c;
        }

        /// <summary>Whether stored state can be used (otherwise start from <see cref="UsageEngine.Empty"/>).</summary>
        public bool IsValid() =>
            V >= UsageEngine.StateVersion && Day >= 0 && DayUsed >= 0 && MonthUsed >= 0 && TopUpsToday >= 0 && Bonus >= 0 &&
            Credits >= 0 && MaxSeenAt >= 0 && Month != null && Regex.IsMatch(Month, @"^\d{4}-\d{2}$") && Refs != null && Refs.All(r => r != null);
    }

    public sealed class AiUsageDecision
    {
        public bool Allowed;
        public string Code = "ALLOWED";
        public string Tier = "";
        public long? QuotaRemaining;
        public long BonusRemaining;
        public long Credits;
        public long? TotalRemaining;
        public IReadOnlyList<string> Offers = Array.Empty<string>();
        public long DailyResetAt;
    }

    /// <summary><c>rewarded_top_up</c> (bonus for today) or <c>purchase</c> (credits that never expire). Ref is the idempotency key.</summary>
    public sealed class AiGrant
    {
        public string Kind = "purchase";
        public string Ref = "";
        public double? Units;
    }

    public sealed class AiGrantResult
    {
        public AiUsageState State;
        /// <summary><c>granted</c>, <c>duplicate</c>, <c>limit_reached</c>, <c>disabled</c> or <c>invalid</c>.</summary>
        public string Outcome;
        public AiGrantResult(AiUsageState state, string outcome) { State = state; Outcome = outcome; }
    }

    public static class UsageEngine
    {
        private const long DayMs = 24L * 60 * 60 * 1000;
        /// <summary>Storage format version. A later version may only add fields.</summary>
        public const long StateVersion = 1;
        private const int MaxRefs = 200;

        private static long Shifted(long now, int offsetMinutes) => now + offsetMinutes * 60000L;

        public static long DayIndexOf(long now, int dayOffsetMinutes = 0) => FloorDiv(Shifted(now, dayOffsetMinutes), DayMs);

        public static string MonthKeyOf(long now, int dayOffsetMinutes = 0)
        {
            var d = DateTimeOffset.FromUnixTimeMilliseconds(Shifted(now, dayOffsetMinutes)).UtcDateTime;
            return d.Year.ToString("D4") + "-" + d.Month.ToString("D2");
        }

        private static long FloorDiv(long a, long b) => (long)Math.Floor((double)a / b);

        public static AiUsageState Empty(long now, int dayOffsetMinutes = 0) => new AiUsageState
        {
            Day = DayIndexOf(now, dayOffsetMinutes),
            Month = MonthKeyOf(now, dayOffsetMinutes),
            MaxSeenAt = now,
        };

        /// <summary>A new day clears daily usage, top-ups and bonus; a new month clears monthly usage. A clock moved backwards never re-opens a past day.</summary>
        public static AiUsageState Roll(AiUsageState state, long now, int dayOffsetMinutes = 0)
        {
            var at = Math.Max(now, state.MaxSeenAt);
            var day = DayIndexOf(at, dayOffsetMinutes);
            var month = MonthKeyOf(at, dayOffsetMinutes);
            var next = state.Copy();
            next.MaxSeenAt = at;
            if (day > state.Day) { next.Day = day; next.DayUsed = 0; next.TopUpsToday = 0; next.Bonus = 0; }
            if (string.CompareOrdinal(month, state.Month) > 0) { next.Month = month; next.MonthUsed = 0; }
            return next;
        }

        private static double Cap(long? q) => q.HasValue ? q.Value : double.PositiveInfinity;

        private static bool Larger(AiTierConfig a, AiTierConfig b)
        {
            double ad = Cap(a.DailyQuota), bd = Cap(b.DailyQuota);
            return ad != bd ? ad > bd : Cap(a.MonthlyQuota) > Cap(b.MonthlyQuota);
        }

        /// <summary>The owned tier with the largest quota; the free tier when none is owned.</summary>
        public static AiTierConfig ResolveTier(AiUsageConfig ai, IEnumerable<string> products)
        {
            var owned = new HashSet<string>(products);
            var best = ai.Tiers.FirstOrDefault(t => t.Id == ai.FreeTier) ?? ai.Tiers[0];
            foreach (var t in ai.Tiers)
            {
                if (t.Entitlement != null && owned.Contains(t.Entitlement) && Larger(t, best)) best = t;
            }
            return best;
        }

        private static long? QuotaRemaining(AiUsageState s, AiTierConfig tier)
        {
            long? d = tier.DailyQuota.HasValue ? Math.Max(0, tier.DailyQuota.Value - s.DayUsed) : (long?)null;
            long? m = tier.MonthlyQuota.HasValue ? Math.Max(0, tier.MonthlyQuota.Value - s.MonthUsed) : (long?)null;
            if (d == null) return m;
            if (m == null) return d;
            return Math.Min(d.Value, m.Value);
        }

        /// <summary>Whether a request of <paramref name="units"/> may go ahead now, and what to offer if not. Pure.</summary>
        public static AiUsageDecision Evaluate(AiUsageConfig ai, AiUsageState input, IEnumerable<string> products, long now, int dayOffsetMinutes = 0, double units = 1)
        {
            var state = Roll(input, now, dayOffsetMinutes);
            var need = (long)Math.Max(1, double.IsFinite(units) ? Math.Floor(units) : 1);
            var tier = ResolveTier(ai, products);
            var quota = QuotaRemaining(state, tier);
            long? total = quota.HasValue ? quota.Value + state.Bonus + state.Credits : (long?)null;
            AiUsageDecision Decide(bool allowed, string code, IReadOnlyList<string> offers) => new AiUsageDecision
            {
                Allowed = allowed, Code = code, Tier = tier.Id, QuotaRemaining = quota, BonusRemaining = state.Bonus,
                Credits = state.Credits, TotalRemaining = total, Offers = offers,
                DailyResetAt = (state.Day + 1) * DayMs - dayOffsetMinutes * 60000L,
            };
            if (!ai.Enabled) return Decide(false, "AI_DISABLED", Array.Empty<string>());
            if (ai.DataSharingConsentRequired && state.DataSharingConsent != true) return Decide(false, "AI_CONSENT_REQUIRED", Array.Empty<string>());
            if (total == null || total.Value >= need) return Decide(true, "ALLOWED", Array.Empty<string>());

            var monthlyBlocks = tier.MonthlyQuota.HasValue && state.MonthUsed >= tier.MonthlyQuota.Value;
            var offers = new List<string>();
            var top = ai.RewardedTopUp;
            // Ads for units are offered on the free tier only: paying users are never asked to watch ads.
            if (top.Enabled && top.MaxPerDay > 0 && state.TopUpsToday < top.MaxPerDay && tier.Id == ai.FreeTier && total.Value + top.UnitsPerAd >= need)
                offers.Add("rewarded_top_up");
            if (ai.Tiers.Any(x => x.Entitlement != null && Larger(x, tier))) offers.Add("upgrade");
            return Decide(false, monthlyBlocks ? "MONTHLY_QUOTA_REACHED" : "DAILY_QUOTA_REACHED", offers);
        }

        /// <summary>Record units spent (after the AI call succeeded): quota, then bonus, then credits. Usage beyond the balance is still counted.</summary>
        public static AiUsageState Consume(AiUsageState state, AiTierConfig tier, double units, long now, int dayOffsetMinutes = 0)
        {
            var next = Roll(state, now, dayOffsetMinutes);
            var left = (long)Math.Max(0, double.IsFinite(units) ? Math.Floor(units) : 0);
            var fromQuota = Math.Min(left, QuotaRemaining(next, tier) ?? left);
            left -= fromQuota;
            var fromBonus = Math.Min(left, next.Bonus);
            left -= fromBonus;
            var fromCredits = Math.Min(left, next.Credits);
            left -= fromCredits;
            next.DayUsed += fromQuota + left;
            next.MonthUsed += fromQuota + left;
            next.Bonus -= fromBonus;
            next.Credits -= fromCredits;
            return next;
        }

        public static AiGrantResult Grant(AiUsageState state, AiUsageConfig ai, AiGrant grant, long now, int dayOffsetMinutes = 0)
        {
            var next = Roll(state, now, dayOffsetMinutes);
            if (string.IsNullOrEmpty(grant.Ref)) return new AiGrantResult(next, "invalid");
            if (next.Refs.Contains(grant.Ref)) return new AiGrantResult(next, "duplicate");
            if (grant.Kind == "rewarded_top_up")
            {
                if (!ai.Enabled || !ai.RewardedTopUp.Enabled) return new AiGrantResult(next, "disabled");
                if (next.TopUpsToday >= ai.RewardedTopUp.MaxPerDay) return new AiGrantResult(next, "limit_reached");
                next.TopUpsToday += 1;
                next.Bonus += ai.RewardedTopUp.UnitsPerAd;
            }
            else
            {
                var u = grant.Units;
                if (u == null || !double.IsFinite(u.Value) || u.Value != Math.Floor(u.Value) || u.Value <= 0) return new AiGrantResult(next, "invalid");
                next.Credits += (long)u.Value;
            }
            next.Refs.Add(grant.Ref);
            if (next.Refs.Count > MaxRefs) next.Refs.RemoveRange(0, next.Refs.Count - MaxRefs);
            return new AiGrantResult(next, "granted");
        }
    }
}
