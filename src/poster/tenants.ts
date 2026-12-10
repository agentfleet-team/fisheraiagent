import {
  loadTenantsFile as loadSharedTenantsFile,
  parseTenantsJson as parseSharedTenantsJson,
  type Tenant as SharedTenant,
} from '../tenants.js';

export interface TenantPoster {
  provider: 'gemini';
  brand_profile: unknown;
}

export type TenantPosterState = TenantPoster | { invalid: true };
export interface Tenant extends SharedTenant {
  poster?: TenantPosterState;
}

function parsePoster(value: unknown): TenantPosterState | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null) return { invalid: true };
  const provider: unknown = Reflect.get(value, 'provider');
  const brand_profile: unknown = Reflect.get(value, 'brand_profile');
  if (
    provider !== 'gemini' ||
    typeof brand_profile !== 'object' ||
    brand_profile === null ||
    Array.isArray(brand_profile)
  ) {
    return { invalid: true };
  }
  return { provider: 'gemini', brand_profile };
}

// A malformed poster block disables only that poster, not the shared tenant.
function parseTenant(tenant: SharedTenant, entry: object): Tenant {
  const poster = parsePoster(Reflect.get(entry, 'poster'));
  return poster === undefined ? tenant : { ...tenant, poster };
}

export function loadTenantsFile(path: string): Tenant[] {
  return loadSharedTenantsFile(path, parseTenant);
}

export function parseTenantsJson(text: string, source: string): Tenant[] {
  return parseSharedTenantsJson(text, source, parseTenant);
}
