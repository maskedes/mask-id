import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import formbody from '@fastify/formbody';
import Fastify from 'fastify';
import { ZodError } from 'zod';
import { config } from './config.js';
import { pool } from './db.js';
import { registerAdminRoutes } from './routes/admin.js';
import { HttpError } from './lib/http.js';
import { getSigningKeys } from './lib/keys.js';
import { startLegacyMonitor } from './lib/legacy.js';
import { TokenError } from './lib/tokens.js';
import { registerAccountRoutes } from './routes/accounts.js';
import { registerDeveloperRoutes } from './routes/developer.js';
import { registerCredentialRoutes } from './routes/credentials.js';
import { registerDeviceLinkRoutes } from './routes/device-link.js';
import { registerFedcmRoutes } from './routes/fedcm.js';
import { registerFederationRoutes } from './routes/federation.js';
import { registerGnapRoutes } from './routes/gnap.js';
import { registerLegacyRoutes } from './routes/legacy.js';
import { registerOauthRoutes } from './routes/oauth.js';
import { registerPasskeyRoutes } from './routes/passkeys.js';
import { registerPreferenceSyncRoutes } from './routes/preferences.js';
import { registerPushRoutes } from './routes/push.js';

async function main() {
  await getSigningKeys();

  const app = Fastify({
    logger: { level: config.isProduction ? 'info' : 'debug' },
    trustProxy: true,
  });

  await app.register(cookie);
  await app.register(formbody);
  // Keep the raw JSON bytes so HTTP Message Signatures can verify content-digest.
  app.addContentTypeParser(
    'application/json',
    { parseAs: 'buffer' },
    (request, body, done) => {
      (request as typeof request & { rawBody?: Buffer }).rawBody = body as Buffer;
      try {
        done(null, JSON.parse((body as Buffer).toString('utf8')));
      } catch (error) {
        done(error as Error, undefined);
      }
    },
  );
  await app.register(cors, {
    origin: config.corsOrigins,
    credentials: true,
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof HttpError) {
      return reply.code(error.status).send({
        error: error.code,
        error_description: error.message,
      });
    }
    if (error instanceof TokenError) {
      return reply.code(400).send({
        error: error.code,
        error_description: error.message,
      });
    }
    if (error instanceof ZodError) {
      return reply.code(400).send({
        error: 'validation_error',
        error_description:
          'Some of the information you entered is not valid. Please check the fields and try again.',
        details: error.flatten(),
      });
    }
    const aggregateErrors = (error as { aggregateErrors?: Array<{ code?: string }> })
      .aggregateErrors;
    const databaseUnavailable =
      !config.isProduction &&
      ((error as { code?: string }).code === 'ECONNREFUSED' ||
        aggregateErrors?.some((nested) => nested.code === 'ECONNREFUSED'));
    if (databaseUnavailable) {
      request.log.error(error);
      return reply.code(503).send({
        error: 'database_unavailable',
        error_description:
          'The identity database is not running yet. Start PostgreSQL, then try again.',
      });
    }

    request.log.error(error);
    return reply.code(500).send({
      error: 'server_error',
      error_description:
        'Something went wrong on our side. Please try again in a moment. If it keeps happening, contact support.',
    });
  });

  await registerOauthRoutes(app);
  await registerAccountRoutes(app);
  await registerFedcmRoutes(app);
  await registerFederationRoutes(app);
  await registerDeviceLinkRoutes(app);
  await registerLegacyRoutes(app);
  await registerCredentialRoutes(app);
  await registerDeveloperRoutes(app);
  await registerAdminRoutes(app);
  await registerPasskeyRoutes(app);
  await registerPushRoutes(app);
  await registerPreferenceSyncRoutes(app);
  await registerGnapRoutes(app);

  const shutdown = async () => {
    await app.close();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  startLegacyMonitor();
  await app.listen({ port: config.port, host: '0.0.0.0' });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
