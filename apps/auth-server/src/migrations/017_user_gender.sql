-- Optional gender collected on the profile/onboarding screens.
-- Null means the user has not provided it.
ALTER TABLE users ADD COLUMN gender text
  CHECK (gender IN ('male', 'female', 'other', 'prefer_not_to_say'));

CREATE INDEX IF NOT EXISTS users_created_idx ON users (created_at DESC);
