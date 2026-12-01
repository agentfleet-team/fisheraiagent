#!/usr/bin/env node
import { createAuth, createOidcClient } from '../auth.js';
import { loadPosterConfig } from './config.js';
import { createImageModel } from './imagemodels.js';
import { createCopyModel } from './models.js';
import { consoleSink, logLine } from './log.js';
import { createPosterService } from './service.js';

// The poster tool's entry point: `node dist/poster/server.js`.
try {
  const config = loadPosterConfig();
  const server = createPosterService({
    auth: createAuth({ client: createOidcClient(config.oidc), sessionSecret: config.oidc.sessionSecret }),
    invited: () => config.invitedEmails,
    models: config.models,
    imageModels: config.imageModels,
    modelFactory: (provider, apiKey) => createCopyModel({ provider, apiKey, model: config.models[provider] }),
    imageModelFactory: (provider, apiKey) =>
      createImageModel({ provider, apiKey, model: config.imageModels[provider] }),
    commit: config.commit,
    ...(process.env.TENANTS_FILE ? { tenantsFile: process.env.TENANTS_FILE } : {}),
    ...(process.env.TENANTS_JSON ? { tenantsJson: process.env.TENANTS_JSON } : {}),
  });
  server.listen(config.port, () => {
    logLine(consoleSink, 'service_listening', { port: config.port });
  });
} catch {
  logLine(consoleSink, 'startup_failed', { code: 'invalid_config' });
  process.exitCode = 1;
}
