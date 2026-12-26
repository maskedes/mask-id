import type { FastifyInstance } from 'fastify';
import { config, urls } from '../config.js';
import { createEntityConfiguration } from '../lib/federation.js';
import { getSigningKeys } from '../lib/keys.js';

/** Publishes M-ID's OpenID Federation Entity Configuration. */
export async function registerFederationRoutes(app: FastifyInstance) {
  app.get('/.well-known/openid-federation', async (_request, reply) => {
    const keys = await getSigningKeys();
    const authorityHints = (process.env.FEDERATION_AUTHORITY_HINTS ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);

    const statement = await createEntityConfiguration({
      entityId: config.issuer,
      privateKey: keys.privateKey,
      kid: keys.publicJwk.kid,
      alg: 'ES256',
      jwks: { keys: [keys.publicJwk] },
      authorityHints,
      metadata: {
        openid_provider: {
          issuer: config.issuer,
          authorization_endpoint: urls.authorize,
          token_endpoint: urls.token,
          userinfo_endpoint: urls.userinfo,
          jwks_uri: urls.jwks,
          end_session_endpoint: urls.endSession,
          revocation_endpoint: urls.revoke,
          introspection_endpoint: urls.introspect,
          response_types_supported: ['code'],
          grant_types_supported: ['authorization_code', 'refresh_token'],
          id_token_signing_alg_values_supported: ['ES256'],
        },
      },
    });

    reply.header('content-type', 'application/entity-statement+jwt');
    return statement;
  });
}
