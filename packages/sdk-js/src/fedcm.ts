/**
 * FedCM ("Sign in with M-ID") helper for relying-party web apps.
 *
 * The browser shows M-ID's own account chooser, so the app never sees the
 * user's M-ID cookies. On success you receive a signed ID token; verify its
 * signature against the M-ID JWKS (`/.well-known/jwks.json`), plus `iss`,
 * `aud` and `exp`, before trusting it.
 */

export interface FedCmOptions {
  /** M-ID FedCM config, e.g. `https://id.example.com/fedcm/config.json`. */
  configURL: string;
  /** Your OAuth client id registered with M-ID. */
  clientId: string;
  /** Optional nonce echoed into the ID token to stop replay. */
  nonce?: string;
  mediation?: 'required' | 'optional' | 'silent';
}

interface IdentityProvider {
  configURL: string;
  clientId: string;
  nonce?: string;
}

interface IdentityCredential extends Credential {
  token?: string;
}

interface IdentityCredentialRequestOptions {
  providers: IdentityProvider[];
}

interface CredentialRequestOptionsWithIdentity extends CredentialRequestOptions {
  identity?: IdentityCredentialRequestOptions;
}

export function isFedCmSupported(): boolean {
  return typeof navigator !== 'undefined' && 'IdentityCredential' in globalThis;
}

/**
 * Ask the browser for an M-ID ID token. Resolves with the compact JWT, or
 * rejects when the user cancels or the browser does not support FedCM.
 */
export async function signInWithFedCm(options: FedCmOptions): Promise<string> {
  if (!isFedCmSupported()) {
    throw new Error('This browser does not support FedCM sign-in.');
  }
  const request: CredentialRequestOptionsWithIdentity = {
    identity: {
      providers: [
        {
          configURL: options.configURL,
          clientId: options.clientId,
          ...(options.nonce ? { nonce: options.nonce } : {}),
        },
      ],
    },
    ...(options.mediation ? { mediation: options.mediation } : {}),
  };
  const credential = (await navigator.credentials.get(
    request as CredentialRequestOptions,
  )) as IdentityCredential | null;
  if (!credential?.token) throw new Error('M-ID sign-in was cancelled.');
  return credential.token;
}
