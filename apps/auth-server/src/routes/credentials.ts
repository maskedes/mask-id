import type { FastifyInstance } from 'fastify';
import { config } from '../config.js';
import { audit } from '../lib/audit.js';
import { badRequest } from '../lib/http.js';
import { getSigningKeys } from '../lib/keys.js';
import { issueSdJwt } from '../lib/sd-jwt.js';
import { requireSession } from '../lib/session.js';

/** Age in whole years for a YYYY-MM-DD birth date. */
export function yearsSince(birthDate: string, now = new Date()): number {
  const [year, month, day] = birthDate.split('-').map(Number);
  if (!year || !month || !day) return -1;
  let age = now.getUTCFullYear() - year;
  const beforeBirthday =
    now.getUTCMonth() + 1 < month || (now.getUTCMonth() + 1 === month && now.getUTCDate() < day);
  if (beforeBirthday) age -= 1;
  return age;
}

/**
 * Issues a selectively-disclosable credential that states only a boolean
 * (e.g. "over 18"). Verifiers never learn the date of birth.
 */
export async function registerCredentialRoutes(app: FastifyInstance) {
  app.post('/api/credentials/age', async (request) => {
    const session = await requireSession(request);
    if (!session.user.birth_date) {
      throw badRequest('no_birth_date', 'Add your date of birth before requesting this credential.');
    }
    const age = yearsSince(session.user.birth_date);
    if (age < 18) {
      throw badRequest('not_adult', 'This credential is only issued to adults.');
    }

    const keys = await getSigningKeys();
    const now = Math.floor(Date.now() / 1000);
    const credential = await issueSdJwt({
      privateKey: keys.privateKey,
      protectedHeader: { alg: 'ES256', kid: keys.publicJwk.kid },
      payload: {
        iss: config.issuer,
        sub: session.userId,
        iat: now,
        exp: now + 5 * 60,
        vct: 'age_over_18',
      },
      disclosable: { age_over_18: true },
    });

    await audit('credential.age_issued', {}, session.userId, request.ip);
    return { credential, format: 'vc+sd-jwt' };
  });
}
