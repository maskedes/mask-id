-- Legacy contact ("dead man's switch"): if the owner stops checking in for
-- `delay_days`, their nominated contact is emailed a message. Only contact
-- details are stored; account access is never handed over automatically.
CREATE TABLE IF NOT EXISTS legacy_contacts (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  contact_email text NOT NULL,
  contact_name text,
  message text,
  delay_days integer NOT NULL DEFAULT 90 CHECK (delay_days BETWEEN 30 AND 365),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'notified')),
  last_check_in timestamptz NOT NULL DEFAULT now(),
  notified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS legacy_contacts_status_idx ON legacy_contacts (status);
