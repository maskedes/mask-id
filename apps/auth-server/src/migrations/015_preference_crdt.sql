-- Per-field CRDT state for conflict-free preference sync across devices.
ALTER TABLE users ADD COLUMN IF NOT EXISTS preference_crdt jsonb NOT NULL DEFAULT '{}'::jsonb;
