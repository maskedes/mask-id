-- GNAP (RFC 9635) grants and issued access tokens.
CREATE TABLE IF NOT EXISTS gnap_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  continue_hash text NOT NULL UNIQUE,
  client_name text,
  client_jwk jsonb,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  interact_ref text,
  finish_uri text,
  state text NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'approved', 'completed', 'denied')),
  requested_access jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS gnap_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  grant_id uuid NOT NULL REFERENCES gnap_grants(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  manage_hash text NOT NULL UNIQUE,
  label text,
  access jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);

CREATE INDEX IF NOT EXISTS gnap_grants_expiry_idx ON gnap_grants (expires_at);
CREATE INDEX IF NOT EXISTS gnap_tokens_grant_idx ON gnap_tokens (grant_id);
