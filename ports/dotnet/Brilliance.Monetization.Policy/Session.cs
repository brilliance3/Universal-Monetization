// C# port of the Universal Monetization core ad flow ("session") for Unity / .NET.
//
// The TypeScript package @brilliance/monetization (core) is the reference. This port must give the
// same answer for every observing step in schemas/conformance/session-vectors.json (the Conformance
// project checks that). It covers initialisation, the policy check, provider lifecycle (lazy start,
// readiness, circuit breaker), preloading, showing, impression counting and reward settlement. Not ported:
// remote config, config validation and merging (pass a full config such as presets/*.json), banners,
// house ads, server-side reward verification, persisted entitlements and reward ledgers.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Brilliance.Monetization.Frequency;
using Brilliance.Monetization.Policy;

namespace Brilliance.Monetization.Session
{
    // ---- Provider contract (mirrors MonetizationProvider) ----

    public sealed class ProviderConfig
    {
        public string AppId = "";
        public bool TestMode;
        public AdRequestOptions RequestOptions = new AdRequestOptions();
    }

    public sealed class AdRequest
    {
        public string PlacementId = "";
        public string Format = "";
        public string RequestId = "";
        public AdRequestOptions? Options;
    }

    public sealed class AdResult
    {
        public string RequestId = "";
        /// <summary>completed | dismissed | failed | no_fill | unsupported</summary>
        public string Status = "failed";
        public bool ImpressionRecorded;
        public bool RewardEarned;
        public string? Reason;
    }

    /// <summary>An ad network adapter. Calls may throw or hang; the session times them out and carries on.</summary>
    public interface IMonetizationProvider
    {
        string Id { get; }
        Task Initialize(ProviderConfig config);
        bool Supports(string format);
        Task<bool> IsReady(string format);
        Task Preload(AdRequest request);
        Task<AdResult> Show(AdRequest request);
        Task Destroy();
    }

    /// <summary>Gathers consent (for example Google UMP). Errors and timeouts mean "unknown".</summary>
    public interface IConsentAdapter
    {
        Task<ConsentState> Gather(bool underAgeOfConsent);
    }

    public sealed class Timeouts
    {
        public TimeSpan ProviderCall = TimeSpan.FromSeconds(10);
        public TimeSpan Show = TimeSpan.FromSeconds(120);
        public TimeSpan Consent = TimeSpan.FromSeconds(10);
    }

    // ---- Results ----

    public class ShowResult
    {
        public string? RequestId;
        /// <summary>completed | dismissed | failed | no_fill | unsupported | blocked</summary>
        public string Status = "blocked";
        public PolicyDecision Decision = new PolicyDecision();
        public AdResult? Result;
    }

    public sealed class RewardSpec
    {
        public string Type = "";
        public double Amount;
        public bool AffectsCompetitiveOutcome;
    }

    public sealed class RewardedShowResult : ShowResult
    {
        public string? TransactionId;
        /// <summary>granted | not_earned | not_started</summary>
        public string RewardOutcome = "not_started";
        public bool RewardGranted;
    }

    public sealed class InitializeResult
    {
        public bool AdsActive;
        /// <summary>not_initialized | deferred | initializing | ready | failed</summary>
        public string ProviderStatus = "not_initialized";
    }

    /// <summary>The effective configuration: what the policy reads plus the frequency settings.</summary>
    public sealed class SessionConfig
    {
        public PolicyConfig Policy = new PolicyConfig();
        public FrequencyConfig Frequency = new FrequencyConfig();
    }

    /// <summary>One SDK instance: decides, shows and counts ads for one app. Methods never throw.</summary>
    public sealed class Monetization
    {
        private static readonly HashSet<string> PersistentFormats = new HashSet<string> { "banner" };

        private sealed class ContextTracker
        {
            private readonly Func<long> clock;
            private long lastTickAt;
            private long foregroundMs;
            public string Context = "app_start";

            public ContextTracker(Func<long> clock)
            {
                this.clock = clock;
                lastTickAt = clock();
            }

            private void Tick()
            {
                var now = clock();
                var delta = now - lastTickAt;
                lastTickAt = now;
                if (Context == "background" || delta <= 0) return;
                foregroundMs += Math.Min(delta, 60000);
            }

            public long DrainForegroundMs()
            {
                Tick();
                var ms = foregroundMs;
                foregroundMs = 0;
                return ms;
            }

            public void Set(string next)
            {
                Tick();
                Context = Safety.NormalizeContext(next);
            }
        }

        private sealed class Slot
        {
            public readonly IMonetizationProvider Provider;
            public string Status = "not_initialized";
            public int ConsecutiveFailures;
            public long SuspendedUntil;
            public Task<bool>? Init;
            public Slot(IMonetizationProvider provider) { Provider = provider; }
        }

        private static ConsentState UnknownConsent() => new ConsentState { Status = "unknown" };
        private static ConsentState NotRequiredConsent() => new ConsentState { Status = "not_required", CanRequestAds = true };

        public string AppId { get; }
        public SessionConfig Config { get; }
        public bool TestMode { get; }
        public bool KillSwitch { get; }
        public Timeouts Timeouts { get; }
        public int CircuitBreakerThreshold { get; }
        public long CircuitBreakerCooldownMs { get; }

        private readonly Func<long> clock;
        private readonly IConsentAdapter? consentAdapter;
        private readonly Slot? slot;
        private readonly FrequencyController frequency;
        private readonly ContextTracker tracker;
        private readonly Func<string> newId;
        private readonly HashSet<string> settledTransactions = new HashSet<string>();

        private ConsentState consent;
        private bool consentExplicit;
        private string age;
        private bool online;
        private bool adsRemoved;
        private bool runtimeEnabled = true;
        private bool adShowing;
        private bool initialized;
        private bool disposed;
        private Task<InitializeResult>? initTask;

        public Monetization(
            string appId,
            SessionConfig config,
            IMonetizationProvider? provider = null,
            IFrequencyStorage? storage = null,
            Func<long>? clock = null,
            IConsentAdapter? consent = null,
            ConsentState? initialConsent = null,
            string age = "unknown",
            bool online = true,
            bool testMode = true,
            bool killSwitch = false,
            Timeouts? timeouts = null,
            int circuitBreakerThreshold = 3,
            long circuitBreakerCooldownMs = 10 * 60 * 1000,
            Func<string>? idGenerator = null)
        {
            if (string.IsNullOrEmpty(appId)) throw new ArgumentException("appId is required", nameof(appId));
            AppId = appId;
            Config = config;
            TestMode = testMode;
            KillSwitch = killSwitch;
            Timeouts = timeouts ?? new Timeouts();
            CircuitBreakerThreshold = circuitBreakerThreshold;
            CircuitBreakerCooldownMs = circuitBreakerCooldownMs;
            this.clock = clock ?? (() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
            consentAdapter = consent;
            slot = provider == null ? null : new Slot(provider);
            frequency = new FrequencyController(storage ?? new MemoryFrequencyStorage(), "um:" + appId + ":freq", this.clock);
            tracker = new ContextTracker(this.clock);
            this.consent = initialConsent ?? UnknownConsent();
            consentExplicit = initialConsent != null;
            this.age = age;
            this.online = online;
            newId = idGenerator ?? DefaultIds();
        }

        private static Func<string> DefaultIds()
        {
            var n = 0;
            var start = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds().ToString("x");
            return () => start + "-" + (++n).ToString("x");
        }

        // ---- Timeouts ----

        private static async Task<T> WithTimeout<T>(Func<Task<T>> call, TimeSpan timeout)
        {
            var task = call();
            var finished = await Task.WhenAny(task, Task.Delay(timeout));
            if (finished != task) throw new TimeoutException("timed out after " + timeout);
            return await task;
        }

        private static Task WithTimeout(Func<Task> call, TimeSpan timeout) =>
            WithTimeout(async () => { await call(); return true; }, timeout);

        // ---- Lifecycle ----

        /// <summary>Idempotent; never throws.</summary>
        public Task<InitializeResult> Initialize() => initTask ??= SafeInitialize();

        private async Task<InitializeResult> SafeInitialize()
        {
            try
            {
                return await DoInitialize();
            }
            catch (Exception)
            {
                return InitResult();
            }
        }

        private async Task<InitializeResult> DoInitialize()
        {
            frequency.Load();
            if (!consentExplicit && consentAdapter == null)
                consent = Config.Policy.Privacy.ConsentRequired ? UnknownConsent() : NotRequiredConsent();
            if (consentAdapter != null)
            {
                try
                {
                    var adapter = consentAdapter;
                    var underAge = age == "under_age_of_consent" || age == "child";
                    consent = await WithTimeout(() => adapter.Gather(underAge), Timeouts.Consent) ?? UnknownConsent();
                    consentExplicit = true;
                }
                catch (Exception)
                {
                    consent = UnknownConsent();
                }
            }
            if (slot != null)
            {
                if (ShouldInitializeProvidersNow()) await Init(slot);
                else if (slot.Status == "not_initialized") slot.Status = "deferred";
            }
            initialized = true;
            return InitResult();
        }

        private InitializeResult InitResult() => new InitializeResult { AdsActive = IsAdsActive(), ProviderStatus = slot?.Status ?? "not_initialized" };

        private bool IsAdsActive()
        {
            var c = Config.Policy;
            return c.Enabled && runtimeEnabled && !disposed && !KillSwitch && c.Mode != "disabled" && c.Formats.Values.Any(v => v);
        }

        private bool ShouldInitializeProvidersNow()
        {
            if (!IsAdsActive()) return false;
            if (Config.Policy.Privacy.Audience == "child_directed" || age == "child") return false;
            if (Config.Policy.Privacy.ConsentRequired && !consent.CanRequestAds) return false;
            if (adsRemoved) return false;
            return true;
        }

        /// <summary>Stops showing ads and releases the provider. Never throws.</summary>
        public async Task Dispose()
        {
            if (disposed) return;
            disposed = true;
            if (slot != null)
            {
                try
                {
                    var p = slot.Provider;
                    await WithTimeout(() => p.Destroy(), Timeouts.ProviderCall);
                }
                catch (Exception)
                {
                    // ignore
                }
            }
            CreditUsage();
        }

        // ---- State ----

        public string Context => tracker.Context;
        public ConsentState Consent => consent;
        public bool AdsRemoved => adsRemoved;

        public void SetContext(string context) => tracker.Set(context);

        public void SetConsent(ConsentState state)
        {
            consent = state;
            consentExplicit = true;
        }

        public void SetAge(string value) => age = value;
        public void SetOnline(bool value) => online = value;
        public void SetAdsRemoved(bool value) => adsRemoved = value;
        public void SetEnabled(bool value) => runtimeEnabled = value;

        public void RecordSessionCompleted()
        {
            CreditUsage();
            frequency.RecordSessionCompleted();
        }

        private void CreditUsage() => frequency.AddUsageMs(tracker.DrainForegroundMs());

        // ---- Policy ----

        private PolicyInput Input(string format)
        {
            CreditUsage();
            return new PolicyInput
            {
                Format = format,
                Context = tracker.Context,
                Config = Config.Policy,
                KillSwitch = KillSwitch,
                RuntimeEnabled = runtimeEnabled && !disposed,
                Consent = consent,
                Age = age,
                AdsRemoved = adsRemoved,
                NewUser = frequency.CheckNewUser(Config.Frequency),
                Frequency = frequency.Check(format, Config.Frequency),
                AdShowing = adShowing,
                Online = online,
                TestMode = TestMode,
            };
        }

        /// <summary>Synchronous pre-check (no provider I/O): use it to decide whether to render a button.</summary>
        public PolicyDecision Check(string format)
        {
            var input = Input(format);
            var pre = PolicyEngine.EvaluatePrechecks(input);
            if (pre != null) return pre;
            input.Provider = initialized ? StateSync(format) : new ProviderState { Available = false, Suspended = false, Supports = true, Ready = null };
            return PolicyEngine.Evaluate(input);
        }

        /// <summary>Full decision including provider readiness. Never throws.</summary>
        public async Task<PolicyDecision> CanShow(string format)
        {
            if (!initialized) await Initialize();
            var input = Input(format);
            var pre = PolicyEngine.EvaluatePrechecks(input);
            if (pre != null) return pre;
            input.Provider = await State(format);
            return PolicyEngine.Evaluate(input);
        }

        // ---- Provider lifecycle ----

        private Slot? SlotFor(string format)
        {
            if (slot == null || PersistentFormats.Contains(format)) return null;
            try
            {
                return slot.Provider.Supports(format) ? slot : null;
            }
            catch (Exception)
            {
                return null;
            }
        }

        private bool IsSuspended(Slot s) => s.SuspendedUntil > clock();

        private ProviderConfig BuildProviderConfig()
        {
            var input = new PolicyInput
            {
                Format = "rewarded",
                Context = tracker.Context,
                Config = Config.Policy,
                KillSwitch = KillSwitch,
                Consent = consent,
                Age = age,
                AdsRemoved = adsRemoved,
                Online = online,
                TestMode = TestMode,
            };
            return new ProviderConfig { AppId = AppId, TestMode = TestMode, RequestOptions = PolicyEngine.BuildRequestOptions(input) };
        }

        private Task<bool> Init(Slot s)
        {
            if (s.Status == "ready") return Task.FromResult(true);
            if (s.Init != null) return s.Init;
            s.Status = "initializing";
            var task = RunInit(s);
            // A synchronously completed attempt must not stay cached when it failed.
            if (!task.IsCompleted) s.Init = task;
            return task;
        }

        private async Task<bool> RunInit(Slot s)
        {
            try
            {
                var config = BuildProviderConfig();
                await WithTimeout(() => s.Provider.Initialize(config), Timeouts.ProviderCall);
                s.Status = "ready";
                return true;
            }
            catch (Exception)
            {
                s.Status = "failed";
                return false;
            }
            finally
            {
                s.Init = null;
            }
        }

        private ProviderState StateSync(string format)
        {
            var s = SlotFor(format);
            if (s == null) return new ProviderState { Available = slot != null, Suspended = false, Supports = false, Ready = null };
            return new ProviderState { Available = s.Status == "ready" || s.Status == "deferred", Suspended = IsSuspended(s), Supports = true, Ready = null };
        }

        private async Task<ProviderState> State(string format)
        {
            var s = SlotFor(format);
            if (s == null) return new ProviderState { Available = slot != null, Suspended = false, Supports = false, Ready = null };
            if (s.Status != "ready") await Init(s);
            if (s.Status != "ready") return new ProviderState { Available = false, Suspended = false, Supports = true, Ready = null };
            if (IsSuspended(s)) return new ProviderState { Available = true, Suspended = true, Supports = true, Ready = null };
            var ready = false;
            try
            {
                ready = await WithTimeout(() => s.Provider.IsReady(format), Timeouts.ProviderCall);
            }
            catch (Exception)
            {
                RecordFailure(s);
            }
            return new ProviderState { Available = true, Suspended = false, Supports = true, Ready = ready };
        }

        private void RecordFailure(Slot s)
        {
            s.ConsecutiveFailures += 1;
            if (s.ConsecutiveFailures >= CircuitBreakerThreshold)
            {
                s.SuspendedUntil = clock() + CircuitBreakerCooldownMs;
                s.ConsecutiveFailures = 0;
            }
        }

        private async Task<AdResult> ShowOn(Slot s, AdRequest request)
        {
            try
            {
                var result = await WithTimeout(() => s.Provider.Show(request), Timeouts.Show);
                if (result == null) throw new InvalidOperationException("provider returned no result");
                if (result.Status == "failed") RecordFailure(s);
                else if (result.Status != "unsupported") s.ConsecutiveFailures = 0;
                return result;
            }
            catch (Exception e)
            {
                RecordFailure(s);
                return new AdResult { RequestId = request.RequestId, Status = "failed", ImpressionRecorded = false, Reason = e.Message };
            }
        }

        // ---- Loading ads ahead ----

        /// <summary>
        /// Loads an ad ahead of showing it, so a forced format (interstitial) can be shown at once later.
        /// Loading is an ad request: the privacy, entitlement and context checks apply (frequency limits do
        /// not, they apply when showing). Returns whether the provider was asked to load. Never throws.
        /// </summary>
        public async Task<bool> Preload(string format, string? placement = null)
        {
            try
            {
                if (!initialized) await Initialize();
                var input = Input(format);
                input.AdShowing = false;
                input.NewUser = new LimitCheck { Ok = true };
                input.Frequency = new LimitCheck { Ok = true };
                // Never load ads that could not be shown (cost and privacy).
                if (PolicyEngine.EvaluatePrechecks(input) != null || !online) return false;
                var s = SlotFor(format);
                if (s == null || IsSuspended(s) || !await Init(s)) return false;
                var request = new AdRequest
                {
                    PlacementId = placement ?? format + ":" + tracker.Context,
                    Format = format,
                    RequestId = newId(),
                    Options = PolicyEngine.BuildRequestOptions(input),
                };
                try
                {
                    await WithTimeout(() => s.Provider.Preload(request), Timeouts.ProviderCall);
                    return true;
                }
                catch (Exception)
                {
                    RecordFailure(s);
                    return false;
                }
            }
            catch (Exception)
            {
                return false;
            }
        }

        // ---- Showing ads ----

        public Task<ShowResult> ShowInterstitial(string? placement = null) => Show("interstitial", placement);

        /// <summary>Shows a full-screen format. Banners are not ported. Never throws.</summary>
        public async Task<ShowResult> Show(string format, string? placement = null)
        {
            var r = await RunShow(format, placement, null, null);
            return new ShowResult { RequestId = r.RequestId, Status = r.Status, Decision = r.Decision, Result = r.Result };
        }

        /// <summary>Shows a rewarded ad the user chose to watch; <paramref name="onReward"/> runs at most once, only when earned.</summary>
        public Task<RewardedShowResult> ShowRewarded(RewardSpec reward, string? placement = null, Func<string, Task>? onReward = null) =>
            RunShow("rewarded", placement, reward, onReward);

        private static RewardedShowResult Blocked(PolicyDecision d) =>
            new RewardedShowResult { RequestId = null, Status = "blocked", Decision = d, TransactionId = null, RewardOutcome = "not_started", RewardGranted = false };

        private async Task<RewardedShowResult> RunShow(string format, string? placement, RewardSpec? reward, Func<string, Task>? onReward)
        {
            if (!initialized) await Initialize();
            var input = Input(format);
            var pre = PolicyEngine.EvaluatePrechecks(input);
            if (pre != null) return Blocked(pre);
            adShowing = true;
            try
            {
                var s = SlotFor(format);
                input.Provider = await State(format);
                input.AdShowing = false;
                var decision = PolicyEngine.Evaluate(input);
                if (!decision.Allowed || s == null) return Blocked(decision);

                string? txId = null;
                if (reward != null)
                {
                    var problem = reward.AffectsCompetitiveOutcome ? "rewards that affect competitive outcomes are not allowed"
                        : !(reward.Amount > 0) || double.IsInfinity(reward.Amount) ? "reward amount must be a positive number"
                        : string.IsNullOrEmpty(reward.Type) ? "reward type is required"
                        : null;
                    if (problem != null)
                        return Blocked(new PolicyDecision { Allowed = false, Code = "UNSAFE_CONTEXT", Step = "context", Format = format, Context = decision.Context, Reason = problem });
                    txId = newId();
                }

                var request = new AdRequest
                {
                    PlacementId = placement ?? format + ":" + tracker.Context,
                    Format = format,
                    RequestId = newId(),
                    Options = decision.RequestOptions,
                };
                var result = await ShowOn(s, request);
                if (result.ImpressionRecorded) frequency.RecordImpression(format);

                var outcome = "not_started";
                var granted = false;
                if (txId != null)
                {
                    if ((result.Status == "completed" || result.Status == "dismissed") && result.RewardEarned && settledTransactions.Add(txId))
                    {
                        outcome = "granted";
                        granted = true;
                        if (onReward != null)
                        {
                            try
                            {
                                await onReward(txId);
                            }
                            catch (Exception)
                            {
                                // the app's handler must not break the flow
                            }
                        }
                    }
                    else
                    {
                        outcome = "not_earned";
                    }
                }
                var finalDecision = result.Status == "no_fill"
                    ? new PolicyDecision { Allowed = false, Code = "NO_FILL", Step = "provider", Format = format, Context = decision.Context, Reason = result.Reason ?? "no ad available" }
                    : decision;
                return new RewardedShowResult
                {
                    RequestId = request.RequestId,
                    Status = result.Status,
                    Decision = finalDecision,
                    Result = result,
                    TransactionId = txId,
                    RewardOutcome = outcome,
                    RewardGranted = granted,
                };
            }
            catch (Exception)
            {
                return Blocked(new PolicyDecision { Allowed = false, Code = "PROVIDER_NOT_READY", Step = "provider", Format = format, Context = tracker.Context, Reason = "internal error" });
            }
            finally
            {
                adShowing = false;
            }
        }
    }

    // ---- Mock provider (deterministic, offline; for tests and development) ----

    /// <summary>Outcomes: completed | dismissed | failed | no_fill | throw.</summary>
    public sealed class MockProvider : IMonetizationProvider
    {
        private static readonly HashSet<string> RewardedFormats = new HashSet<string> { "rewarded", "rewarded_interstitial" };
        private readonly Dictionary<string, Queue<string>> queues = new Dictionary<string, Queue<string>>();
        private readonly Dictionary<string, bool> ready = new Dictionary<string, bool>();

        public string Id { get; }
        public ISet<string>? Formats { get; }
        public bool FailInitialize { get; }
        public string DefaultOutcome = "completed";
        public bool Initialized { get; private set; }

        /// <summary>Calls in order: (method, format, config or request).</summary>
        public readonly List<(string Method, string? Format, object? Arg)> Calls = new List<(string, string?, object?)>();

        public MockProvider(string id = "mock", ISet<string>? formats = null, bool failInitialize = false)
        {
            Id = id;
            Formats = formats;
            FailInitialize = failInitialize;
        }

        public void Enqueue(string format, IEnumerable<string> outcomes)
        {
            if (!queues.TryGetValue(format, out var q)) queues[format] = q = new Queue<string>();
            foreach (var o in outcomes) q.Enqueue(o);
        }

        public void SetReady(string format, bool value) => ready[format] = value;

        public bool Supports(string format) => Formats == null || Formats.Contains(format);

        public Task Initialize(ProviderConfig config)
        {
            Calls.Add(("initialize", null, config));
            if (FailInitialize) return Task.FromException(new InvalidOperationException("mock: initialize failed"));
            Initialized = true;
            return Task.CompletedTask;
        }

        public Task<bool> IsReady(string format)
        {
            Calls.Add(("isReady", format, null));
            return Task.FromResult(Initialized && Supports(format) && (!ready.TryGetValue(format, out var r) || r));
        }

        public Task Preload(AdRequest request)
        {
            Calls.Add(("preload", request.Format, request));
            if (Supports(request.Format)) ready[request.Format] = true;
            return Task.CompletedTask;
        }

        public Task<AdResult> Show(AdRequest request)
        {
            Calls.Add(("show", request.Format, request));
            if (!Supports(request.Format))
                return Task.FromResult(new AdResult { RequestId = request.RequestId, Status = "unsupported", Reason = "format not supported by mock" });
            var outcome = queues.TryGetValue(request.Format, out var q) && q.Count > 0 ? q.Dequeue() : DefaultOutcome;
            switch (outcome)
            {
                case "completed":
                    return Task.FromResult(new AdResult { RequestId = request.RequestId, Status = "completed", ImpressionRecorded = true, RewardEarned = RewardedFormats.Contains(request.Format) });
                case "dismissed":
                    return Task.FromResult(new AdResult { RequestId = request.RequestId, Status = "dismissed", ImpressionRecorded = true });
                case "failed":
                    return Task.FromResult(new AdResult { RequestId = request.RequestId, Status = "failed", Reason = "mock: failed" });
                case "no_fill":
                    return Task.FromResult(new AdResult { RequestId = request.RequestId, Status = "no_fill", Reason = "mock: no fill" });
                default:
                    return Task.FromException<AdResult>(new InvalidOperationException("mock: SDK crashed"));
            }
        }

        public Task Destroy()
        {
            Calls.Add(("destroy", null, null));
            Initialized = false;
            return Task.CompletedTask;
        }
    }
}
