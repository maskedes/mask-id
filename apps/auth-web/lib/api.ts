import { getDemoResponse } from './demo-data';

export const demoMode = process.env.NEXT_PUBLIC_DEMO_MODE === 'true';

/** Complete, human-readable replacements for short API error codes/messages. */
const FRIENDLY_MESSAGES: Record<string, string> = {
  network_error:
    'We could not reach M-ID just now. Check your internet connection and try again.',
  invalid_json: 'M-ID sent an unexpected response. Please try again in a moment.',
  request_failed: 'We could not complete that request. Please try again.',
  server_error:
    'Something went wrong on our side. Please try again in a moment. If it keeps happening, contact support.',
  validation_error:
    'Some of the information you entered is not valid. Please check the fields and try again.',
  unauthorized:
    'Your session has ended or is not authorized for this action. Please sign in and try again.',
  forbidden: 'You do not have permission to do that with this account.',
  admin_only: 'This area is only available to M-ID platform administrators.',
  invalid_credentials:
    'We could not sign you in. Please check your email address and password, then try again.',
  rate_limited:
    'You have made a few attempts very quickly. Please wait a moment and try again.',
  email_taken:
    'That email address already has an M-ID. Sign in instead, or use a different email address.',
  phone_taken:
    'That phone number is already linked to an M-ID. Use a different number or sign in first.',
  invalid_code:
    'That code is not valid any more. Request a fresh one and enter it before it expires.',
  invalid_token:
    'This link or token has expired. Request a new one and try again.',
  identity_unknown:
    'We could not find a reconstruction policy for that identity. Check the email or M-ID you entered.',
  policy_missing:
    'Identity reconstruction has not been set up for this account yet. Please sign in and enroll first.',
  challenge_invalid:
    'This reconstruction session has expired. Start again from the beginning.',
  challenge_purpose:
    'This verification step is no longer valid. Please start the process again.',
  policy_mismatch:
    'Your recovery settings changed while you were verifying. Please start again so we can use the latest policy.',
  factor_invalid:
    'That recovery factor did not match what was enrolled. Check your secret, face scan or location and try again.',
  proof_invalid:
    'We could not verify the ownership proof. Please check your restoration phrase and try again.',
  access_denied: 'You chose not to allow this request. Nothing was changed.',
  invalid_request:
    'That request is incomplete or has expired. Please go back and try again.',
  invalid_client: 'This application is not registered correctly with M-ID.',
  invalid_scope: 'This application requested a permission M-ID does not recognize.',
  location_opt_in_required:
    'Automatic recovery check-ins are turned off. Turn them on in M-ID Management first.',
  public_client: 'Public applications do not have a client secret.',
  protected_client: 'First-party M-ID applications cannot be deleted here.',
  slug_taken: 'That organization slug is already in use. Choose a different one.',
  invalid_redirect_uri:
    'Redirect addresses must use HTTPS, or localhost while you are developing.',
  unknown_client: 'We could not find that application.',
  invalid_target: 'We could not find an application you are allowed to change.',
};

function humanizeCode(code: string): string {
  const words = code
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .trim();
  if (!words) return 'We could not complete that request. Please try again.';
  const sentence = words.charAt(0).toUpperCase() + words.slice(1);
  return `${sentence}. Please try again, or contact support if it keeps happening.`;
}

function friendlyMessage(code: string, serverMessage: string): string {
  if (FRIENDLY_MESSAGES[code]) return FRIENDLY_MESSAGES[code];
  if (!serverMessage || serverMessage === code) return humanizeCode(code);
  const trimmed = serverMessage.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(friendlyMessage(code, message));
    this.name = 'ApiError';
  }
}

async function request<T>(
  path: string,
  init: RequestInit,
  useDemo: boolean,
): Promise<T> {
  if (useDemo) {
    return getDemoResponse(init.method ?? 'GET', path) as T;
  }

  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...init.headers,
      },
    });
  } catch {
    throw new ApiError(0, 'network_error', 'Network request failed');
  }

  const text = await response.text();
  let body: Record<string, unknown> | null = null;
  if (text) {
    try {
      body = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new ApiError(response.status, 'invalid_json', 'Invalid JSON response');
    }
  }

  if (!response.ok) {
    throw new ApiError(
      response.status,
      (body?.error as string) ?? 'request_failed',
      typeof body?.error_description === 'string' ? body.error_description : '',
    );
  }

  return body as T;
}

/** Demo-aware request used by read-only dashboards and previews. */
export function api<T = unknown>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  return request<T>(path, init, demoMode);
}

/** Always calls the real M-ID server, even while demo previews are enabled. */
export function liveApi<T = unknown>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  return request<T>(path, init, false);
}

export function post<T = unknown>(path: string, body: unknown): Promise<T> {
  return api<T>(path, { method: 'POST', body: JSON.stringify(body) });
}

/** Real-server POST for account creation and onboarding. */
export function livePost<T = unknown>(path: string, body: unknown): Promise<T> {
  return liveApi<T>(path, { method: 'POST', body: JSON.stringify(body) });
}
