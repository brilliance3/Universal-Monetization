import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions/v2';
import { onRequest } from 'firebase-functions/v2/https';
import { defineString } from 'firebase-functions/params';
import { createGoogleKeyProvider, handleAdMobSsv, verdictFor } from '@brilliance/monetization-ssv';
import { createFirestoreSsvStore } from './firestore-store.js';

/**
 * Example only — not deployed. Deploying needs a Firebase project chosen by the owner
 * (`firebase use <project>`), the Blaze plan for outbound fetches, and the AdMob console
 * SSV callback URL set to the `admobSsv` function URL.
 */
initializeApp();
const store = createFirestoreSsvStore(getFirestore());
const keys = createGoogleKeyProvider({ fetch: (url, init) => fetch(url, init) });

/** Comma-separated AdMob ad unit ids allowed to grant rewards (public ids, not secrets). */
const allowedAdUnits = defineString('ADMOB_SSV_AD_UNITS', { default: '' });

/** AdMob calls this with a signed GET request after a rewarded ad is completed. */
export const admobSsv = onRequest({ region: 'us-central1', maxInstances: 10 }, async (req, res) => {
  const raw = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?') + 1) : '';
  const units = allowedAdUnits.value().split(',').map((s) => s.trim()).filter(Boolean);
  const result = await handleAdMobSsv(raw, { keys, store, ...(units.length ? { allowedAdUnits: units } : {}) });
  // Log the outcome only: no user id, no query string.
  logger.info('admobSsv', { outcome: result.outcome, reason: result.reason ?? null });
  res.status(result.status).send(result.outcome);
});

/** The app polls this with its `verificationRef` (a random id) to learn the verdict. */
export const rewardVerdict = onRequest({ region: 'us-central1', cors: true, maxInstances: 20 }, async (req, res) => {
  const ref = typeof req.query['ref'] === 'string' ? req.query['ref'] : '';
  if (req.method !== 'GET' || !ref) { res.status(400).json({ error: 'GET ?ref=<verificationRef>' }); return; }
  res.json(await verdictFor(store, ref));
});
