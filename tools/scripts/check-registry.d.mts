export interface RegistryPackage { name: string; version: string }
export interface RegistryResult extends RegistryPackage {
  state: 'new' | 'update' | 'already_published' | 'unreachable';
  latest?: string | null;
  detail?: string;
}
export interface PreflightReport {
  status: 'pass' | 'fail' | 'unverified';
  registry: string;
  access: string;
  results: RegistryResult[];
  notes: string[];
}
export function publishablePackages(root: string): RegistryPackage[];
export function preflight(o: { packages: RegistryPackage[]; access: string; registry?: string; fetch?: typeof fetch; timeoutMs?: number }): Promise<PreflightReport>;
