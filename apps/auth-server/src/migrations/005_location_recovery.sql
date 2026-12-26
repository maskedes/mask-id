-- Automatic recovery location check-ins.
-- Only coarse location cells (for example geo:12.34:56.78) are persisted;
-- precise coordinates are discarded by the client before transmission.
CREATE TABLE user_recovery_settings (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  auto_location boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE user_location_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label text NOT NULL,
  cell text NOT NULL,
  source text NOT NULL DEFAULT 'sdk',
  captured_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, cell)
);
CREATE INDEX user_location_history_user_idx ON user_location_history (user_id, captured_at DESC);
