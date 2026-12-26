-- Settings screen preferences extracted from the account settings design:
-- appearance theme, dashboard density, content interests and email notifications.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS theme text NOT NULL DEFAULT 'light',
  ADD COLUMN IF NOT EXISTS compact_dashboard boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS content_interests jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS email_notifications boolean NOT NULL DEFAULT true;

ALTER TABLE users
  DROP CONSTRAINT IF EXISTS users_theme_check,
  ADD CONSTRAINT users_theme_check CHECK (theme IN ('light', 'dark', 'system'));
