// C# port of the reference's storage-backed AiUsageMeter (@brilliance/monetization-usage-engine).
//
// Stores the reference's JSON under the storage key, so a TypeScript client, a Dart client and this
// port read each other's state. The meter is for display and for skipping calls that would be
// refused anyway: the server must enforce the quota on its own copy of the state.
using System;
using System.Collections.Generic;
using System.Linq;
using Brilliance.Monetization.Frequency;

namespace Brilliance.Monetization.Usage
{
    /// <summary>
    /// Persistent client-side AI usage meter. Never throws: storage errors are ignored and corrupt
    /// state starts fresh — except purchased credits, which the app should restore from its server
    /// or the store.
    /// </summary>
    public sealed class AiUsageMeter
    {
        private static readonly string[] Known = { "v", "day", "dayUsed", "month", "monthUsed", "topUpsToday", "bonus", "credits", "refs", "dataSharingConsent", "maxSeenAt" };
        private const int MaxRefs = 200;

        private readonly IFrequencyStorage storage;
        private readonly string storageKey;
        private readonly Func<long> clock;
        private readonly int dayOffsetMinutes;
        private AiUsageConfig config;
        private IReadOnlyList<string> products = Array.Empty<string>();
        private AiUsageState state;
        /// <summary>Top-level fields of the stored state a newer SDK may have added; written back.</summary>
        private Dictionary<string, object?> extra = new Dictionary<string, object?>();
        private bool loaded;

        /// <param name="storageKey">Include the app id so apps sharing storage don't collide.</param>
        public AiUsageMeter(IFrequencyStorage storage, string storageKey, AiUsageConfig config, Func<long>? clock = null, int dayOffsetMinutes = 0)
        {
            this.storage = storage;
            this.storageKey = storageKey;
            this.config = config;
            this.clock = clock ?? (() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
            this.dayOffsetMinutes = dayOffsetMinutes;
            state = UsageEngine.Empty(this.clock(), dayOffsetMinutes);
        }

        /// <summary>Loads the stored state. Activity before loading is merged in, never lost.</summary>
        public void Load()
        {
            try
            {
                var raw = storage.Get(storageKey);
                var parsed = string.IsNullOrEmpty(raw) ? null : Parse(raw!);
                if (parsed != null && !loaded)
                {
                    var (stored, storedExtra) = parsed.Value;
                    var early = state;
                    var merged = UsageEngine.Roll(stored, Math.Max(clock(), early.MaxSeenAt), dayOffsetMinutes);
                    if (merged.Day == early.Day)
                    {
                        merged.DayUsed += early.DayUsed;
                        merged.Bonus += early.Bonus;
                        merged.TopUpsToday += early.TopUpsToday;
                    }
                    if (merged.Month == early.Month) merged.MonthUsed += early.MonthUsed;
                    merged.Credits += early.Credits;
                    var refs = merged.Refs.Concat(early.Refs.Where(r => !merged.Refs.Contains(r))).ToList();
                    merged.Refs = refs.Skip(Math.Max(0, refs.Count - MaxRefs)).ToList();
                    if (early.DataSharingConsent.HasValue) merged.DataSharingConsent = early.DataSharingConsent;
                    state = merged;
                    extra = storedExtra;
                }
            }
            catch (Exception)
            {
                // corrupt or unreadable: keep the in-memory state
            }
            loaded = true;
            Persist();
        }

        /// <summary>Replaces the AI config (after a remote config update).</summary>
        public void SetConfig(AiUsageConfig value) => config = value;

        /// <summary>Entitlement / product ids the user owns; they select the tier.</summary>
        public void SetProducts(IEnumerable<string> value) => products = value.ToList();

        /// <summary>Records the user's answer to the data-sharing permission request. Withdrawal is <c>false</c>.</summary>
        public void SetDataSharingConsent(bool granted)
        {
            state = UsageEngine.Roll(state, clock(), dayOffsetMinutes);
            state.DataSharingConsent = granted;
            Persist();
        }

        public AiTierConfig Tier => UsageEngine.ResolveTier(config, products);

        public AiUsageDecision Check(double units = 1) => UsageEngine.Evaluate(config, state, products, clock(), dayOffsetMinutes, units);

        /// <summary>Records units spent by a request that went ahead.</summary>
        public AiUsageDecision Record(double units = 1)
        {
            state = UsageEngine.Consume(state, Tier, units, clock(), dayOffsetMinutes);
            Persist();
            return Check();
        }

        /// <summary>Settles a grant; only a granted one is written.</summary>
        public string Grant(AiGrant grant)
        {
            var r = UsageEngine.Grant(state, config, grant, clock(), dayOffsetMinutes);
            state = r.State;
            if (r.Outcome == "granted") Persist();
            return r.Outcome;
        }

        /// <summary>Replaces the local state with the server's authoritative copy. Returns <c>false</c> and changes nothing when it is not valid.</summary>
        public bool ReplaceState(AiUsageState server)
        {
            if (server == null || !server.IsValid()) return false;
            state = UsageEngine.Roll(server, clock(), dayOffsetMinutes);
            Persist();
            return true;
        }

        public AiUsageState Snapshot() => UsageEngine.Roll(state, clock(), dayOffsetMinutes);

        private void Persist()
        {
            if (!loaded) return;
            try
            {
                storage.Set(storageKey, Encode(state, extra));
            }
            catch (Exception)
            {
                // storage failure must never affect the app
            }
        }

        // ---- Stored state <-> JSON (the reference's format) ----

        private static double? Num(Dictionary<string, object?> o, string key) =>
            o.TryGetValue(key, out var x) ? x switch { long l => l, double d => d, _ => (double?)null } : null;

        private static (AiUsageState, Dictionary<string, object?>)? Parse(string raw)
        {
            if (!(MiniJson.Parse(raw) is Dictionary<string, object?> o)) return null;
            if (!(o.TryGetValue("v", out var v) && v is long version && version >= UsageEngine.StateVersion)) return null;
            var counts = new[] { "day", "dayUsed", "monthUsed", "topUpsToday", "bonus", "credits", "maxSeenAt" }.Select(k => Num(o, k)).ToArray();
            if (counts.Any(n => !(n is double d) || double.IsNaN(d) || double.IsInfinity(d) || d < 0)) return null;
            if (!(o.TryGetValue("month", out var m) && m is string month && System.Text.RegularExpressions.Regex.IsMatch(month, @"^\d{4}-\d{2}$"))) return null;
            if (!(o.TryGetValue("refs", out var r) && r is List<object?> refList && refList.All(x => x is string))) return null;
            if (!o.TryGetValue("dataSharingConsent", out var c) || !(c == null || c is bool)) return null;
            var s = new AiUsageState
            {
                V = version, Day = (long)counts[0]!.Value, DayUsed = (long)counts[1]!.Value, Month = month,
                MonthUsed = (long)counts[2]!.Value, TopUpsToday = (long)counts[3]!.Value, Bonus = (long)counts[4]!.Value,
                Credits = (long)counts[5]!.Value, Refs = refList.Cast<string>().ToList(), DataSharingConsent = (bool?)c,
                MaxSeenAt = (long)counts[6]!.Value,
            };
            var rest = o.Where(kv => !Known.Contains(kv.Key)).ToDictionary(kv => kv.Key, kv => kv.Value);
            return (s, rest);
        }

        private static string Encode(AiUsageState s, Dictionary<string, object?> extra)
        {
            var o = new Dictionary<string, object?>(extra)
            {
                ["v"] = s.V, ["day"] = s.Day, ["dayUsed"] = s.DayUsed, ["month"] = s.Month, ["monthUsed"] = s.MonthUsed,
                ["topUpsToday"] = s.TopUpsToday, ["bonus"] = s.Bonus, ["credits"] = s.Credits,
                ["refs"] = s.Refs.Select(x => (object?)x).ToList(), ["dataSharingConsent"] = s.DataSharingConsent, ["maxSeenAt"] = s.MaxSeenAt,
            };
            return MiniJson.Write(o);
        }
    }
}
