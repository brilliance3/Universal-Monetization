import { useEffect, useState, useSyncExternalStore } from 'react';
import type { AppContext } from '@brilliance/monetization';
import { useAdConsent, useAdDecision, useAppContext, useCrossPromotion, useMonetization, useRewardedAd } from '@brilliance/monetization-react';
import { houseAdCatalog, houseAdRotation, mockAdOverlay } from './monetization';

type Screen = 'home' | 'gameplay' | 'game_completed';
const ROUND_MS = 5000;

export function App() {
  const [screen, setScreen] = useState<Screen>('home');
  const [score, setScore] = useState(0);
  const [coins, setCoins] = useState(0);
  const m = useMonetization();

  // The only integration point for the game loop: report the state.
  useAppContext(screen as AppContext);

  useEffect(() => {
    if (screen !== 'gameplay') return;
    const t = setTimeout(() => {
      m.recordSessionCompleted();
      setScreen('game_completed');
    }, ROUND_MS);
    return () => clearTimeout(t);
  }, [screen, m]);

  return (
    <main>
      <h1>Tap Rush</h1>
      <p className="coins" data-testid="coins">🪙 {coins}</p>
      {screen === 'home' && (
        <section>
          <button className="primary" data-testid="play" onClick={() => { setScore(0); setScreen('gameplay'); }}>Play</button>
          <RewardButton label="Watch an ad for +10 coins" onReward={() => setCoins((c) => c + 10)} />
          <HouseAd />
        </section>
      )}
      {screen === 'gameplay' && (
        <section>
          <p data-testid="score">Score: {score}</p>
          <button className="target" data-testid="tap" onClick={() => setScore((s) => s + 1)}>TAP!</button>
          <RewardButton label="(never shown during play)" onReward={() => undefined} />
        </section>
      )}
      {screen === 'game_completed' && (
        <section>
          <h2>Round complete!</h2>
          <p className="score" data-testid="final-score">{score}</p>
          <button className="primary" data-testid="again" onClick={() => { setScore(0); setScreen('gameplay'); }}>Play again</button>
          <button data-testid="home" onClick={() => setScreen('home')}>Home</button>
          <RewardButton label="Watch an ad for a bonus reward" onReward={() => setCoins((c) => c + 10)} />
          <HouseAd />
        </section>
      )}
      <ConsentPrompt />
      <MockAdOverlay />
      <Diagnostics />
    </main>
  );
}

function RewardButton({ label, onReward }: { label: string; onReward: () => void }) {
  const ad = useRewardedAd({ reward: { type: 'coins', amount: 10 }, onReward });
  if (!ad.available) return null; // Never advertise a reward that can't be delivered.
  return (
    <div className="reward">
      <button data-testid="rewarded" disabled={ad.status === 'showing'} onClick={() => void ad.show()}>{label}</button>
      <small>Watching ads is optional.</small>
    </div>
  );
}

function HouseAd() {
  // Shown only where the policy allows house ads; rotates through house-ads.json.
  const promo = useCrossPromotion({ catalog: houseAdCatalog, rotation: houseAdRotation, locale: navigator.language });
  if (!promo.item) return null;
  return (
    <aside className="house-ad" data-testid="house-ad">
      <span className="badge">Our own promotion</span>
      <strong>{promo.item.title}</strong>
      {promo.item.body && <span>{promo.item.body}</span>}
      {/* Demo only: a real app would navigate to the returned link. */}
      {promo.item.cta && <button className="link" data-testid="house-ad-cta" onClick={() => promo.onClick()}>{promo.item.cta}</button>}
    </aside>
  );
}

function ConsentPrompt() {
  const { consent, setConsent } = useAdConsent();
  if (consent.status !== 'unknown') return null;
  return (
    <div className="consent" role="dialog" aria-label="Ad consent" data-testid="consent">
      <p>This demo shows <b>mock</b> ads. Allow ads? (Demo of the consent gate — no data is collected.)</p>
      <button data-testid="consent-accept" onClick={() => setConsent({ status: 'obtained', canRequestAds: true, personalizedAdsAllowed: false })}>Allow non-personalised ads</button>
      <button data-testid="consent-deny" onClick={() => setConsent({ status: 'denied', canRequestAds: false, personalizedAdsAllowed: false })}>Decline</button>
    </div>
  );
}

function MockAdOverlay() {
  const current = useSyncExternalStore(mockAdOverlay.subscribe, () => mockAdOverlay.current);
  if (!current) return null;
  return (
    <div className="ad-overlay" data-testid="ad-overlay" role="dialog" aria-label="Advertisement">
      <span className="badge">TEST AD · {current.request.format}</span>
      <p>Mock advertisement — no network request was made.</p>
      <button data-testid="ad-complete" onClick={() => mockAdOverlay.finish('completed')}>Watch to the end</button>
      <button data-testid="ad-close" onClick={() => mockAdOverlay.finish('dismissed')}>Close early ✕</button>
    </div>
  );
}

function Diagnostics() {
  const rewarded = useAdDecision('rewarded');
  const interstitial = useAdDecision('interstitial');
  const m = useMonetization();
  const f = m.getDiagnostics().frequency;
  return (
    <details className="diag" open>
      <summary>Policy diagnostics</summary>
      <dl>
        <dt>context</dt><dd data-testid="diag-context">{m.getContext()}</dd>
        <dt>rewarded</dt><dd data-testid="diag-rewarded">{rewarded.code}</dd>
        <dt>interstitial</dt><dd data-testid="diag-interstitial">{interstitial.code}</dd>
        <dt>sessions</dt><dd>{f.completedSessions}</dd>
        <dt>rewarded today</dt><dd data-testid="diag-rewarded-count">{f.last24h.rewarded ?? 0}</dd>
      </dl>
    </details>
  );
}
