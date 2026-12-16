import { useEffect, useState } from 'react';
import type { AppContext } from '@brilliance/monetization';
import { useAdConsent, useAdDecision, useAppContext, useMonetization, useRewardedAd } from '@brilliance/monetization-react';
import { adStack } from './monetization.provider';

type Screen = 'home' | 'gameplay' | 'game_completed';
const ROUND_MS = 5000;

export function App() {
  const [screen, setScreen] = useState<Screen>('home');
  const [score, setScore] = useState(0);
  const [coins, setCoins] = useState(0);
  const m = useMonetization();
  useAppContext(screen as AppContext);

  useEffect(() => {
    if (screen !== 'gameplay') return;
    const t = setTimeout(() => { m.recordSessionCompleted(); setScreen('game_completed'); }, ROUND_MS);
    return () => clearTimeout(t);
  }, [screen, m]);

  const play = () => { setScore(0); setScreen('gameplay'); };
  return (
    <main>
      <h1>Tap Rush</h1>
      <p className="coins" data-testid="coins">🪙 {coins}</p>
      {screen === 'home' && (
        <section>
          <button className="primary" data-testid="play" onClick={play}>Play</button>
          <RewardButton label="Watch an ad for +10 coins" onReward={() => setCoins((c) => c + 10)} />
        </section>
      )}
      {screen === 'gameplay' && (
        <section>
          <p data-testid="score">Score: {score}</p>
          <button className="target" data-testid="tap" onClick={() => setScore((s) => s + 1)}>TAP!</button>
        </section>
      )}
      {screen === 'game_completed' && (
        <section>
          <h2>Round complete!</h2>
          <p className="score" data-testid="final-score">{score}</p>
          <button className="primary" data-testid="again" onClick={play}>Play again</button>
          <button data-testid="home" onClick={() => setScreen('home')}>Home</button>
          <RewardButton label="Watch an ad for a bonus reward" onReward={() => setCoins((c) => c + 10)} />
        </section>
      )}
      <Privacy />
      <Status />
    </main>
  );
}

function RewardButton({ label, onReward }: { label: string; onReward: () => void }) {
  const ad = useRewardedAd({ reward: { type: 'coins', amount: 10 }, onReward });
  if (!ad.available) return null; // never advertise a reward that cannot be delivered
  return (
    <div className="reward">
      <button data-testid="rewarded" disabled={ad.status === 'showing'} onClick={() => void ad.show()}>{label}</button>
      <small>Watching ads is optional.</small>
    </div>
  );
}

/** Native: UMP gathers consent at start-up; offer the privacy options form when UMP requires it. Web: demo dialog. */
function Privacy() {
  const { consent, setConsent, privacyOptionsRequired, showPrivacyOptions } = useAdConsent();
  if (adStack.consent !== 'app-dialog') {
    // UMP (apps) or the page's TCF CMP (web) shows the consent form; offer its settings when required.
    return privacyOptionsRequired ? <button data-testid="privacy-options" onClick={() => void showPrivacyOptions()}>Privacy options</button> : null;
  }
  if (consent.status !== 'unknown') return null;
  return (
    <div className="consent" role="dialog" aria-label="Ad consent" data-testid="consent">
      <p>Web preview: <b>mock</b> ads only. Allow ads? (No data is collected.)</p>
      <button data-testid="consent-accept" onClick={() => setConsent({ status: 'obtained', canRequestAds: true, personalizedAdsAllowed: false })}>Allow non-personalised ads</button>
      <button data-testid="consent-deny" onClick={() => setConsent({ status: 'denied', canRequestAds: false, personalizedAdsAllowed: false })}>Decline</button>
    </div>
  );
}

function Status() {
  const rewarded = useAdDecision('rewarded');
  const m = useMonetization();
  const d = m.getDiagnostics();
  return (
    <details className="diag">
      <summary>Policy diagnostics</summary>
      <dl>
        <dt>platform</dt><dd data-testid="diag-stack">{adStack.note}</dd>
        <dt>context</dt><dd>{m.getContext()}</dd>
        <dt>rewarded</dt><dd data-testid="diag-rewarded">{rewarded.code}</dd>
        <dt>consent</dt><dd>{d.consent.status}{d.consent.attStatus ? ` · ATT ${d.consent.attStatus}` : ''}</dd>
        <dt>provider</dt><dd>{d.providers.map((p) => `${p.id}: ${p.status}`).join(', ')}</dd>
      </dl>
    </details>
  );
}
