import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { audit } from './audit.js';
import { detect } from './detect.js';
import { EVIDENCE_FILE, detectedPlatforms, evaluateChecklist, readEvidence, skippedWebChecks, webUse, type DevicePlatform, type ItemResult } from './device-test.js';
import { exists } from '../io.js';

/** Section result. `not-run` = nobody checked; `unknown` = partly checked. Neither is a pass. */
export type SectionStatus = 'pass' | 'fail' | 'unknown' | 'not-run';
/** `actual` = observed on the real project or a real device; `not-run` = no observation. Fixtures never appear here. */
export type SectionMode = 'actual' | 'not-run';

export interface EvidenceSection {
  id: 'policy' | 'consent' | 'entitlement' | 'device' | 'provider';
  status: SectionStatus;
  mode: SectionMode;
  detail: Record<string, unknown>;
  limitations: string[];
}

/** Device checks that prove consent behaviour on a device; on the web, WEB-CMP-001..007 with the real CMP. */
export const CONSENT_CHECKS = ['DEV-002', 'DEV-003', 'DEV-008', 'DEV-012', 'WEB-CMP-001', 'WEB-CMP-002', 'WEB-CMP-003', 'WEB-CMP-004', 'WEB-CMP-005', 'WEB-CMP-006', 'WEB-CMP-007'] as const;
/**
 * Device checks for purchases. IAP-011 (the store sheet opens with the right product) is recorded apart from
 * IAP-002 (the purchase applies the entitlement): the sheet alone proves no entitlement, and the section passes only with both.
 * On the web WEB-IAP-001 (sheet) and WEB-IAP-002 (entitlement) are split the same way.
 */
export const ENTITLEMENT_CHECKS = ['DEV-010', 'IAP-001', 'IAP-002', 'IAP-003', 'IAP-004', 'IAP-005', 'IAP-006', 'IAP-007', 'IAP-008', 'IAP-009', 'IAP-010', 'IAP-011', 'WEB-IAP-001', 'WEB-IAP-002', 'WEB-IAP-003', 'WEB-IAP-004'] as const;

export interface ArtifactDigest {
  name: string;
  sha256: string;
  size: number;
  contentType: string;
}

/**
 * Schema-versioned handoff envelope for BADS (Orchestrator, App Auditor, App Publisher, AppPilot).
 * A sidecar: the native `monetization-evidence` report stays the primary artifact.
 */
export interface BadsEnvelope {
  schemaVersion: '1.0';
  kind: 'bads.report';
  /** --project-id, else package.json name; null when neither is known. */
  projectId: string | null;
  runId: string | null;
  targetCommit: string | null;
  dirty: boolean | null;
  producer: { toolId: 'universal-monetization'; version: string; commit: null };
  mode: 'actual' | 'not-run';
  status: SectionStatus;
  sections: Array<Pick<EvidenceSection, 'id' | 'status' | 'mode'>>;
  /** Platforms the device sections were evaluated for. */
  platforms: DevicePlatform[];
  evidence: ArtifactDigest[];
  limitations: string[];
  generatedAt: string;
}

export interface EvidenceResult {
  status: SectionStatus;
  sections: EvidenceSection[];
  inputs: ArtifactDigest[];
  platforms: DevicePlatform[];
}

function digest(root: string, rel: string, contentType: string): ArtifactDigest | null {
  try {
    const buf = readFileSync(join(root, rel));
    return { name: rel, sha256: createHash('sha256').update(buf).digest('hex'), size: buf.length, contentType };
  } catch {
    return null;
  }
}

/** Fold checklist rows into one status: any fail → fail; all pass → pass; none recorded → not-run; else unknown. */
export function foldChecks(items: ItemResult[]): SectionStatus {
  if (items.length === 0) return 'not-run';
  if (items.some((i) => i.status === 'fail')) return 'fail';
  if (items.every((i) => i.status === 'pass')) return 'pass';
  return items.some((i) => i.status !== 'missing-evidence') ? 'unknown' : 'not-run';
}

/** Combine section statuses: fail wins, then unknown/not-run; pass only when every section passed. */
export function overallStatus(statuses: SectionStatus[]): SectionStatus {
  if (statuses.includes('fail')) return 'fail';
  if (statuses.every((s) => s === 'pass')) return 'pass';
  if (statuses.every((s) => s === 'not-run')) return 'not-run';
  return 'unknown';
}

// Only what a reviewer needs: no free-text notes (they may hold personal data). E-mail addresses are rejected at
// record time; a hand-edited file may still hold one, so anything shaped like an address is masked here too.
const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/g;
const mask = (v: string) => v.replace(EMAIL, '[redacted]');
const redact = (i: ItemResult) => ({ id: i.id, platform: i.platform, status: i.status, ...(i.evidence ? { verifiedAt: i.evidence.verifiedAt, verifiedBy: mask(i.evidence.verifiedBy), ...(i.evidence.device ? { device: mask(i.evidence.device) } : {}) } : {}) });

function checklistSection(id: 'consent' | 'entitlement' | 'device', ids: readonly string[] | null, all: ItemResult[], platforms: DevicePlatform[], extra: string[]): EvidenceSection {
  const items = ids ? all.filter((i) => ids.includes(i.id)) : all;
  const status = platforms.length === 0 ? 'not-run' : foldChecks(items);
  return {
    id,
    status,
    mode: items.some((i) => i.evidence) ? 'actual' : 'not-run',
    detail: { checks: items.map(redact) },
    limitations: [
      ...(platforms.length === 0 ? ['No android/ or ios/ project, no RevenueCat Web Billing, no web ads and no --platform given: device checks were not evaluated.'] : []),
      'Device results come only from people who ran the check and recorded it with `bum test --record`; automated tests do not count.',
      ...extra,
    ],
  };
}

export function collectEvidence(root: string, platformFlag?: DevicePlatform): EvidenceResult | { error: string } {
  const ev = readEvidence(root);
  if (!ev.ok) return { error: `${EVIDENCE_FILE}: ${ev.reason}` };
  const det = detect(root);
  const web = webUse(root, det);
  const found = detectedPlatforms(det, web);
  const platforms: DevicePlatform[] = platformFlag ? [platformFlag] : found;
  const skipped = platforms.includes('web') ? skippedWebChecks(web) : [];
  const items = evaluateChecklist(platforms, ev.value.entries, skipped);
  const unscoped = found.filter((p) => !platforms.includes(p));

  const a = audit({ root });
  const errors = a.findings.filter((f) => f.severity === 'error');
  // Without a config there is nothing to audit the policy against: that is not a pass.
  const policy: EvidenceSection = {
    id: 'policy',
    status: errors.length ? 'fail' : a.configFound ? 'pass' : 'not-run',
    mode: a.configFound || errors.length ? 'actual' : 'not-run',
    detail: { audit: { errors: errors.length, warnings: a.findings.filter((f) => f.severity === 'warning').length, rules: [...new Set(a.findings.filter((f) => f.severity !== 'info').map((f) => f.id))] }, configFound: a.configFound },
    limitations: ['Static audit of this project (bum audit): it does not run the app.', ...(a.configFound ? [] : ['No monetization.config.json: the policy was not evaluated.'])],
  };

  const provider: EvidenceSection = {
    id: 'provider',
    status: 'not-run',
    mode: 'not-run',
    detail: { adSdks: det.adSdks, iapSdks: det.iapSdks, consentSdks: det.consentSdks },
    limitations: ['SDKs are detected from manifests only. No ad network, store or RevenueCat account was contacted: live provider behaviour is not verified.'],
  };

  const scope = unscoped.length ? [`Scoped to ${platforms.join(', ')} by --platform; the project also has ${unscoped.join(', ')}, which was not evaluated.`] : [];
  const sections = [
    policy,
    checklistSection('consent', CONSENT_CHECKS, items, platforms, [...scope, ...(platforms.includes('web') ? ['Web consent is checked with the real CMP (WEB-CMP-001..007); the fake CMP of the automated tests never counts.'] : [])]),
    checklistSection('entitlement', ENTITLEMENT_CHECKS, items, platforms, [...scope, 'A store or web payment sheet appearing is not entitlement evidence: each check needs the purchase to change what the app grants.', 'Real (non-sandbox) payments are never part of this evidence.', ...(skipped.some((s) => s.startsWith('WEB-IAP-')) ? ['No web purchases (RevenueCat Web Billing) found: the web purchase checks (WEB-IAP) were not evaluated.'] : [])]),
    checklistSection('device', null, items, platforms, scope),
    provider,
  ];
  const inputs = [
    exists(join(root, 'monetization.config.json')) ? digest(root, 'monetization.config.json', 'application/json') : null,
    exists(join(root, EVIDENCE_FILE)) ? digest(root, EVIDENCE_FILE, 'application/json') : null,
  ].filter((x): x is ArtifactDigest => x !== null);
  return { status: overallStatus(sections.map((s) => s.status)), sections, inputs, platforms };
}
