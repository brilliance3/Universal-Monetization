// C# port of the Universal Monetization frequency controller (Unity / .NET).
//
// The TypeScript package @brilliance/monetization-frequency-controller is the reference. This port
// must give the same answer for every check in schemas/conformance/frequency-vectors.json (the
// Conformance project checks that). Its stored state uses the reference's JSON format, read and
// written by a small built-in codec so the library keeps zero package dependencies.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;
using Brilliance.Monetization.Policy;

namespace Brilliance.Monetization.Frequency
{
    /// <summary>Frequency settings (<c>frequency</c> in monetization.schema.json).</summary>
    public sealed class FrequencyConfig
    {
        public int MinimumCompletedSessions;
        public int MinimumUsageSeconds;
        public int InterstitialCooldownSeconds;
        public int MaxInterstitialPerDay;
        public int MaxInterstitialPerSession;
        public int MaxRewardedPerDay;
        public int RewardedCooldownSeconds;
    }

    /// <summary>Synchronous key-value storage (for example Unity PlayerPrefs). Exceptions are caught.</summary>
    public interface IFrequencyStorage
    {
        string? Get(string key);
        void Set(string key, string value);
    }

    /// <summary>In-memory storage for tests.</summary>
    public sealed class MemoryFrequencyStorage : IFrequencyStorage
    {
        public readonly Dictionary<string, string> Values = new Dictionary<string, string>();
        public string? Get(string key) => Values.TryGetValue(key, out var v) ? v : null;
        public void Set(string key, string value) => Values[key] = value;
    }

    /// <summary>
    /// Persistent frequency limiter (port of the TypeScript <c>FrequencyController</c>).
    /// Counts impressions, not requests; daily limits use a rolling 24 h window; if the device clock
    /// moves backwards the latest time ever seen is used as "now"; cooldowns and daily counts survive
    /// restarts while the per-session cap resets with each session.
    /// </summary>
    public sealed class FrequencyController
    {
        private const long DayMs = 24L * 60 * 60 * 1000;
        /// <summary>Within a major version later SDKs only add fields; unknown fields are kept and written back.</summary>
        public const int StateVersion = 1;
        private const int MaxImpressions = 500;

        /// <summary>Full-screen formats the user did not ask for share one budget (interstitial limits).</summary>
        public static readonly IReadOnlyCollection<string> ForcedFullscreenFormats = new HashSet<string> { "interstitial", "app_open", "rewarded_interstitial" };
        private static readonly IReadOnlyCollection<string> RewardedOnly = new HashSet<string> { "rewarded" };

        private sealed class Impression
        {
            public string F = "";
            public long T;
        }

        private sealed class State
        {
            public Dictionary<string, object?> Extra = new Dictionary<string, object?>();
            public long V = StateVersion;
            public long FirstSeenAt;
            public long CompletedSessions;
            public double UsageMs;
            public long MaxSeenAt;
            public List<Impression> Impressions = new List<Impression>();
        }

        private readonly IFrequencyStorage storage;
        private readonly string storageKey;
        private readonly Func<long> clock;
        private readonly Dictionary<string, int> sessionImpressions = new Dictionary<string, int>();
        private State state;
        private bool loaded;

        public string SessionId { get; }
        public bool ClockRollbackDetected { get; private set; }

        public FrequencyController(IFrequencyStorage storage, string storageKey, Func<long>? clock = null, string? sessionId = null)
        {
            this.storage = storage;
            this.storageKey = storageKey;
            this.clock = clock ?? (() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
            var now = this.clock();
            state = new State { FirstSeenAt = now, MaxSeenAt = now };
            SessionId = sessionId ?? "s-" + now.ToString(CultureInfo.InvariantCulture);
        }

        /// <summary>Loads stored state. Missing or corrupt state starts fresh; never throws. Earlier activity is merged in.</summary>
        public void Load()
        {
            var early = state;
            State? stored = null;
            try
            {
                var raw = storage.Get(storageKey);
                if (!string.IsNullOrEmpty(raw)) stored = Parse(raw!);
            }
            catch (Exception)
            {
                // fall through with fresh state
            }
            if (stored != null && !loaded)
            {
                state = new State
                {
                    Extra = stored.Extra,
                    V = stored.V,
                    FirstSeenAt = Math.Min(stored.FirstSeenAt, early.FirstSeenAt),
                    CompletedSessions = stored.CompletedSessions + early.CompletedSessions,
                    UsageMs = stored.UsageMs + early.UsageMs,
                    MaxSeenAt = Math.Max(stored.MaxSeenAt, early.MaxSeenAt),
                    Impressions = stored.Impressions.Concat(early.Impressions).OrderBy(i => i.T).ToList(),
                };
            }
            var hadEarlyActivity = early.CompletedSessions > 0 || early.UsageMs > 0 || early.Impressions.Count > 0;
            loaded = true;
            Now();
            if (hadEarlyActivity) Persist();
        }

        private long Now()
        {
            var real = clock();
            if (real < state.MaxSeenAt)
            {
                ClockRollbackDetected = true;
                return state.MaxSeenAt;
            }
            state.MaxSeenAt = real;
            return real;
        }

        /// <summary>New-user protection (applies to forced formats; the policy engine decides that).</summary>
        public LimitCheck CheckNewUser(FrequencyConfig freq)
        {
            var sessions = state.CompletedSessions;
            var usageSec = (long)Math.Floor(state.UsageMs / 1000);
            if (sessions < freq.MinimumCompletedSessions || usageSec < freq.MinimumUsageSeconds)
            {
                return new LimitCheck
                {
                    Ok = false,
                    Code = "NEW_USER_PROTECTION",
                    Reason = $"new user: {sessions}/{freq.MinimumCompletedSessions} sessions, {usageSec}/{freq.MinimumUsageSeconds}s usage",
                };
            }
            return new LimitCheck { Ok = true };
        }

        /// <summary>Cooldown, daily and session limits for a format.</summary>
        public LimitCheck Check(string format, FrequencyConfig freq)
        {
            var now = Now();
            if (ForcedFullscreenFormats.Contains(format))
                return CheckBucket(ForcedFullscreenFormats, now, freq.InterstitialCooldownSeconds, freq.MaxInterstitialPerDay, freq.MaxInterstitialPerSession);
            if (format == "rewarded")
                return CheckBucket(RewardedOnly, now, freq.RewardedCooldownSeconds, freq.MaxRewardedPerDay, null);
            // banner / native / house_ad: governed by placements, not impression budgets.
            return new LimitCheck { Ok = true };
        }

        private LimitCheck CheckBucket(IReadOnlyCollection<string> formats, long now, int cooldownSec, int perDay, int? perSession)
        {
            var inWindow = state.Impressions.Where(i => formats.Contains(i.F) && i.T > now - DayMs).Select(i => i.T).OrderBy(t => t).ToList();
            if (inWindow.Count >= perDay)
            {
                return new LimitCheck
                {
                    Ok = false,
                    Code = "DAILY_LIMIT_REACHED",
                    Reason = $"{inWindow.Count}/{perDay} in the last 24h",
                    RetryAfterMs = inWindow.Count > 0 ? inWindow[0] + DayMs - now : (long?)null,
                };
            }
            var session = formats.Sum(f => sessionImpressions.TryGetValue(f, out var n) ? n : 0);
            if (perSession.HasValue && session >= perSession.Value)
                return new LimitCheck { Ok = false, Code = "SESSION_LIMIT_REACHED", Reason = $"{session}/{perSession} this session" };
            long? last = null;
            foreach (var i in state.Impressions)
                if (formats.Contains(i.F) && (last == null || i.T > last)) last = i.T;
            if (last.HasValue && cooldownSec > 0)
            {
                var readyAt = last.Value + cooldownSec * 1000L;
                if (now < readyAt)
                    return new LimitCheck { Ok = false, Code = "COOLDOWN_ACTIVE", Reason = $"cooldown {cooldownSec}s", RetryAfterMs = readyAt - now };
            }
            return new LimitCheck { Ok = true };
        }

        /// <summary>Records an actual impression (only when the provider reports one).</summary>
        public void RecordImpression(string format)
        {
            var t = Now();
            state.Impressions.Add(new Impression { F = format, T = t });
            sessionImpressions[format] = (sessionImpressions.TryGetValue(format, out var n) ? n : 0) + 1;
            var cutoff = t - 2 * DayMs;
            var kept = state.Impressions.Where(i => i.T > cutoff).ToList();
            state.Impressions = kept.Count > MaxImpressions ? kept.GetRange(kept.Count - MaxImpressions, MaxImpressions) : kept;
            Persist();
        }

        public void RecordSessionCompleted()
        {
            Now();
            state.CompletedSessions += 1;
            Persist();
        }

        public void AddUsageMs(double ms)
        {
            if (!(ms > 0)) return;
            state.UsageMs += ms;
            Persist();
        }

        private void Persist()
        {
            if (!loaded) return;
            try
            {
                storage.Set(storageKey, Encode(state));
            }
            catch (Exception)
            {
                // storage failure must never affect the app
            }
        }

        // ---- Stored state <-> JSON ----

        private static State? Parse(string raw)
        {
            if (!(MiniJson.Parse(raw) is Dictionary<string, object?> o)) return null;
            if (!(o.TryGetValue("v", out var v) && v is long version && version >= StateVersion)) return null;
            if (!(Num(o, "firstSeenAt") is double first && Num(o, "completedSessions") is double sessions &&
                  Num(o, "usageMs") is double usage && Num(o, "maxSeenAt") is double maxSeen)) return null;
            if (!(o.TryGetValue("impressions", out var imps) && imps is List<object?> list)) return null;
            var impressions = new List<Impression>();
            foreach (var item in list)
            {
                if (!(item is Dictionary<string, object?> i && i.TryGetValue("f", out var f) && f is string fs && Num(i, "t") is double t)) return null;
                impressions.Add(new Impression { F = fs, T = (long)t });
            }
            return new State
            {
                Extra = o, V = version, FirstSeenAt = (long)first, CompletedSessions = (long)sessions,
                UsageMs = usage, MaxSeenAt = (long)maxSeen, Impressions = impressions,
            };
        }

        private static double? Num(Dictionary<string, object?> o, string key) =>
            o.TryGetValue(key, out var x) ? x switch { long l => l, double d => d, _ => (double?)null } : null;

        private static string Encode(State s)
        {
            var o = new Dictionary<string, object?>(s.Extra)
            {
                ["v"] = s.V,
                ["firstSeenAt"] = s.FirstSeenAt,
                ["completedSessions"] = s.CompletedSessions,
                ["usageMs"] = s.UsageMs,
                ["maxSeenAt"] = s.MaxSeenAt,
                ["impressions"] = s.Impressions.Select(i => (object?)new Dictionary<string, object?> { ["f"] = i.F, ["t"] = i.T }).ToList(),
            };
            return MiniJson.Write(o);
        }
    }

    /// <summary>Minimal JSON codec: objects, arrays, strings, numbers (long or double), booleans, null.</summary>
    internal static class MiniJson
    {
        /// <summary>Returns null for invalid JSON.</summary>
        public static object? Parse(string s)
        {
            try
            {
                var p = new Parser(s);
                var value = p.Value();
                p.Ws();
                return p.AtEnd ? value : null;
            }
            catch (FormatException)
            {
                return null;
            }
        }

        private sealed class Parser
        {
            /// <summary>Corrupt storage must not be able to overflow the stack (uncatchable in .NET).</summary>
            private const int MaxDepth = 32;
            private readonly string s;
            private int i;
            private int depth;
            public Parser(string s) { this.s = s; }
            public bool AtEnd => i >= s.Length;

            public void Ws()
            {
                while (i < s.Length && (s[i] == ' ' || s[i] == '\t' || s[i] == '\n' || s[i] == '\r')) i++;
            }

            private char Peek() => i < s.Length ? s[i] : throw new FormatException("unexpected end");

            private void Expect(string word)
            {
                if (string.CompareOrdinal(s, i, word, 0, word.Length) != 0) throw new FormatException("expected " + word);
                i += word.Length;
            }

            public object? Value()
            {
                Ws();
                switch (Peek())
                {
                    case '{': return Nested(Obj);
                    case '[': return Nested(Arr);
                    case '"': return Str();
                    case 't': Expect("true"); return true;
                    case 'f': Expect("false"); return false;
                    case 'n': Expect("null"); return null;
                    default: return Number();
                }
            }

            private object Nested(Func<object> read)
            {
                if (++depth > MaxDepth) throw new FormatException("nested too deeply");
                var v = read();
                depth--;
                return v;
            }

            private object Obj()
            {
                var o = new Dictionary<string, object?>();
                i++;
                Ws();
                if (Peek() == '}') { i++; return o; }
                while (true)
                {
                    Ws();
                    if (Peek() != '"') throw new FormatException("expected key");
                    var key = Str();
                    Ws();
                    Expect(":");
                    o[key] = Value();
                    Ws();
                    var c = Peek();
                    i++;
                    if (c == '}') return o;
                    if (c != ',') throw new FormatException("expected , or }");
                }
            }

            private object Arr()
            {
                var a = new List<object?>();
                i++;
                Ws();
                if (Peek() == ']') { i++; return a; }
                while (true)
                {
                    a.Add(Value());
                    Ws();
                    var c = Peek();
                    i++;
                    if (c == ']') return a;
                    if (c != ',') throw new FormatException("expected , or ]");
                }
            }

            private string Str()
            {
                i++;
                var sb = new StringBuilder();
                while (true)
                {
                    var c = Peek();
                    i++;
                    if (c == '"') return sb.ToString();
                    if (c != '\\') { sb.Append(c); continue; }
                    var e = Peek();
                    i++;
                    switch (e)
                    {
                        case '"': sb.Append('"'); break;
                        case '\\': sb.Append('\\'); break;
                        case '/': sb.Append('/'); break;
                        case 'b': sb.Append('\b'); break;
                        case 'f': sb.Append('\f'); break;
                        case 'n': sb.Append('\n'); break;
                        case 'r': sb.Append('\r'); break;
                        case 't': sb.Append('\t'); break;
                        case 'u':
                            if (i + 4 > s.Length || !int.TryParse(s.Substring(i, 4), NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out var code))
                                throw new FormatException("bad escape");
                            sb.Append((char)code);
                            i += 4;
                            break;
                        default: throw new FormatException("bad escape");
                    }
                }
            }

            private object Number()
            {
                var start = i;
                while (i < s.Length && "+-0123456789.eE".IndexOf(s[i]) >= 0) i++;
                var text = s.Substring(start, i - start);
                if (text.Length == 0) throw new FormatException("unexpected character");
                if (text.IndexOfAny(new[] { '.', 'e', 'E' }) < 0 && long.TryParse(text, NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out var l)) return l;
                if (double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out var d)) return d;
                throw new FormatException("bad number");
            }
        }

        public static string Write(object? value)
        {
            var sb = new StringBuilder();
            Write(sb, value);
            return sb.ToString();
        }

        private static void Write(StringBuilder sb, object? value)
        {
            switch (value)
            {
                case null: sb.Append("null"); break;
                case bool b: sb.Append(b ? "true" : "false"); break;
                case string str: WriteString(sb, str); break;
                case long l: sb.Append(l.ToString(CultureInfo.InvariantCulture)); break;
                case int n: sb.Append(n.ToString(CultureInfo.InvariantCulture)); break;
                case double d:
                    // Like JSON.stringify: non-finite numbers become null.
                    sb.Append(double.IsNaN(d) || double.IsInfinity(d) ? "null" : d.ToString("R", CultureInfo.InvariantCulture));
                    break;
                case Dictionary<string, object?> o:
                    sb.Append('{');
                    var first = true;
                    foreach (var kv in o)
                    {
                        if (!first) sb.Append(',');
                        first = false;
                        WriteString(sb, kv.Key);
                        sb.Append(':');
                        Write(sb, kv.Value);
                    }
                    sb.Append('}');
                    break;
                case List<object?> a:
                    sb.Append('[');
                    for (var k = 0; k < a.Count; k++)
                    {
                        if (k > 0) sb.Append(',');
                        Write(sb, a[k]);
                    }
                    sb.Append(']');
                    break;
                default: throw new ArgumentException("unsupported JSON value: " + value.GetType());
            }
        }

        private static void WriteString(StringBuilder sb, string str)
        {
            sb.Append('"');
            foreach (var c in str)
            {
                switch (c)
                {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 0x20) sb.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                        else sb.Append(c);
                        break;
                }
            }
            sb.Append('"');
        }
    }
}
