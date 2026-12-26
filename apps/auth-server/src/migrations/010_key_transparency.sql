-- Key transparency: an append-only Merkle log of MIRP public keys.
-- Leaves are never deleted (user_id is detached, not cascaded) so tree indexes
-- stay stable and clients can detect silent key substitution by the server.
CREATE TABLE IF NOT EXISTS kt_leaves (
  id bigserial PRIMARY KEY,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  purpose text NOT NULL DEFAULT 'mirp-identity',
  public_key jsonb NOT NULL,
  key_fingerprint text NOT NULL,
  leaf_hash bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS kt_leaves_user_idx ON kt_leaves (user_id, created_at);
CREATE INDEX IF NOT EXISTS kt_leaves_fingerprint_idx ON kt_leaves (key_fingerprint);

-- Cached signed-size tree heads: one row per tree size with its Merkle root.
CREATE TABLE IF NOT EXISTS kt_heads (
  tree_size integer PRIMARY KEY,
  root_hash bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
