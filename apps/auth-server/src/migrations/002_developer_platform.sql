-- Developer tenants: first-party internal apps and external developer orgs.
CREATE TABLE tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  kind text NOT NULL CHECK (kind IN ('internal', 'external')),
  website_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO tenants (id, name, slug, kind)
VALUES ('00000000-0000-0000-0000-000000000001', 'MASK ID Internal', 'internal', 'internal')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE tenant_members (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'developer')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id)
);

ALTER TABLE oauth_clients
  ADD COLUMN tenant_id uuid REFERENCES tenants(id),
  ADD COLUMN first_party boolean NOT NULL DEFAULT false,
  ADD COLUMN status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'active', 'suspended')),
  ADD COLUMN app_type text NOT NULL DEFAULT 'web'
    CHECK (app_type IN ('web', 'spa', 'native', 'confidential')),
  ADD COLUMN token_endpoint_auth_method text NOT NULL DEFAULT 'none'
    CHECK (token_endpoint_auth_method IN
      ('none', 'client_secret_basic', 'client_secret_post', 'private_key_jwt')),
  ADD COLUMN description text,
  ADD COLUMN homepage_url text,
  ADD COLUMN logo_url text,
  ADD COLUMN terms_url text,
  ADD COLUMN privacy_url text,
  ADD COLUMN verified_at timestamptz,
  ADD COLUMN created_by uuid REFERENCES users(id);

ALTER TABLE oauth_clients ALTER COLUMN tenant_id SET DEFAULT '00000000-0000-0000-0000-000000000001';
UPDATE oauth_clients SET tenant_id = '00000000-0000-0000-0000-000000000001' WHERE tenant_id IS NULL;
ALTER TABLE oauth_clients ALTER COLUMN tenant_id SET NOT NULL;
UPDATE oauth_clients SET first_party = true, status = 'active'
 WHERE id IN ('homestore', 'nusicplayer', 'envoy', 'demo-confidential');

-- Rotatable client secrets. The legacy client_secret_hash column stays usable
-- until every deployment has migrated.
CREATE TABLE client_secrets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id text NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
  key_id text NOT NULL UNIQUE,
  secret_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE INDEX client_secrets_client_idx ON client_secrets (client_id);

-- Per-client usage limits for the public platform.
CREATE TABLE client_limits (
  client_id text PRIMARY KEY REFERENCES oauth_clients(id) ON DELETE CASCADE,
  requests_per_minute integer NOT NULL DEFAULT 60,
  daily_active_users integer NOT NULL DEFAULT 10000,
  allow_offline_access boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
