-- DPoP sender-constrained tokens: the JWK thumbprint ("jkt") an access or
-- refresh token is bound to. NULL means an ordinary bearer token.
ALTER TABLE access_tokens ADD COLUMN IF NOT EXISTS dpop_jkt text;
ALTER TABLE refresh_tokens ADD COLUMN IF NOT EXISTS dpop_jkt text;
