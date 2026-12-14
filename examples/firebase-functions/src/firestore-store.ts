import type { Firestore } from 'firebase-admin/firestore';
import type { SsvRecord, SsvStore } from '@brilliance/monetization-ssv';

const ALREADY_EXISTS = 6; // gRPC status code returned by DocumentReference.create()

/**
 * SSV records in Firestore, one document per AdMob transaction id. `create()` fails if
 * the document exists, which makes retries idempotent without a transaction.
 * Clients never read this collection directly (deny it in Security Rules); they ask the
 * `rewardVerdict` function instead.
 */
export function createFirestoreSsvStore(db: Firestore, collection = 'ssvCallbacks'): SsvStore {
  const col = db.collection(collection);
  return {
    async putIfAbsent(record: SsvRecord) {
      const id = encodeURIComponent(record.transactionId);
      try {
        await col.doc(id).create(record);
        return 'created';
      } catch (e) {
        if ((e as { code?: unknown }).code === ALREADY_EXISTS) return 'exists';
        throw e;
      }
    },
    async getByRef(verificationRef: string) {
      const snap = await col.where('verificationRef', '==', verificationRef).limit(1).get();
      const doc = snap.docs[0];
      return doc ? (doc.data() as SsvRecord) : null;
    },
  };
}
