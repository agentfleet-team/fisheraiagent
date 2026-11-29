import type { OidcClientConfig } from '../auth.js';
import type { Provider } from './contract.js';

// Poster service configuration, read from the environment. Model ids per
// provider are configuration, not code.

export const DEFAULT_MODELS: Readonly<Record<Provider, string>> = {
  gemini: 'gemini-3.8-flash',
  openai: 'gpt-6.2-astra',
  xai: 'grok-4.7',
};

// Image model ids per provider, the ids the X1 run used (2026-11-30).
export const DEFAULT_IMAGE_MODELS: Readonly<Record<Provider, string>> = {
  gemini: 'gemini-nano-banana-2.1',
  openai: 'gpt-image-2.5-sunburst',
  xai: 'grok-imagine-image-2.0',
};

const MODEL_ENV: Readonly<Record<Provider, string>> = {
  gemini: 'POSTER_GEMINI_MODEL',
  openai: 'POSTER_OPENAI_MODEL',
  xai: 'POSTER_XAI_MODEL',
};

const IMAGE_MODEL_ENV: Readonly<Record<Provider, string>> = {
  gemini: 'POSTER_GEMINI_IMAGE_MODEL',
  openai: 'POSTER_OPENAI_IMAGE_MODEL',
  xai: 'POSTER_XAI_IMAGE_MODEL',
};

export interface PosterConfig {
  port: number;
  models: Record<Provider, string>;
  imageModels: Record<Provider, string>;
  invitedEmails: ReadonlySet<string>;
  oidc: OidcClientConfig & { sessionSecret: string };
  commit: string;
}

export function parseInvitedEmails(raw: string): Set<string> {
  return new Set(
    raw
      .split(/[,\s]+/)
      .map((e) => e.trim().toLowerCase())
      .filter((e) => e.includes('@')),
  );
}

export function loadPosterConfig(env: NodeJS.ProcessEnv = process.env): PosterConfig {
  const need = (name: string): string => {
    const value = (env[name] ?? '').trim();
    if (value === '') throw new Error(`${name} is required`);
    return value;
  };
  const port = Number((env.PORT ?? '8084').trim() || '8084');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT is not a valid port');
  const modelOf = (p: Provider): string => (env[MODEL_ENV[p]] ?? '').trim() || DEFAULT_MODELS[p];
  const models: Record<Provider, string> = { gemini: modelOf('gemini'), openai: modelOf('openai'), xai: modelOf('xai') };
  const imageModelOf = (p: Provider): string => (env[IMAGE_MODEL_ENV[p]] ?? '').trim() || DEFAULT_IMAGE_MODELS[p];
  const imageModels: Record<Provider, string> = {
    gemini: imageModelOf('gemini'),
    openai: imageModelOf('openai'),
    xai: imageModelOf('xai'),
  };
  return {
    port,
    models,
    imageModels,
    invitedEmails: parseInvitedEmails(env.POSTER_INVITED_EMAILS ?? ''),
    oidc: {
      clientId: need('OIDC_CLIENT_ID'),
      clientSecret: need('OIDC_CLIENT_SECRET'),
      redirectUri: need('OIDC_REDIRECT_URI'),
      issuer: (env.OIDC_ISSUER ?? '').trim() || 'https://accounts.google.com',
      sessionSecret: need('SESSION_SECRET'),
    },
    commit: (env.APP_COMMIT ?? '').trim() || 'unknown',
  };
}
