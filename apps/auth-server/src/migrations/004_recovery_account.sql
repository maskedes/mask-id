-- Project PHOENIX / MIRP 1.0
-- The server stores a public key and a wrapped private key. The wrapping key is
-- derived from the user's restoration phrase in the browser; plaintext private
-- material and the phrase itself never reach M-ID.
CREATE TABLE mirp_policies (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  version integer NOT NULL DEFAULT 1,
  public_jwk jsonb NOT NULL,
  wrapped_private jsonb NOT NULL,
  hint text,
  min_age_hours integer NOT NULL DEFAULT 0,
  factor_salt text,
  secret_hash text,
  locations jsonb NOT NULL DEFAULT '[]'::jsonb,
  face_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  rotated_at timestamptz,
  last_used_at timestamptz
);

CREATE TABLE mirp_restore_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('restore', 'rotate')),
  nonce text NOT NULL,
  policy_version integer NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mirp_restore_sessions_user_idx ON mirp_restore_sessions (user_id);
