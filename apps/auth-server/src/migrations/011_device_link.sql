-- Device-link handoff: sign in on a new device by approving a short code from
-- a device that is already signed in (the QR/device-code pattern).
CREATE TABLE IF NOT EXISTS device_link_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code_hash text NOT NULL UNIQUE,
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'claimed', 'expired')),
  requesting_user_agent text,
  approving_ip inet,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  approved_at timestamptz,
  claimed_at timestamptz
);

CREATE INDEX IF NOT EXISTS device_link_requests_expiry_idx
  ON device_link_requests (expires_at);
