-- User-level display and sign-in preferences. These follow the M-ID account
-- across devices instead of being kept only in a browser's local storage.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS preferred_language text NOT NULL DEFAULT 'auto',
  ADD COLUMN IF NOT EXISTS preferred_time_zone text NOT NULL DEFAULT 'auto',
  ADD COLUMN IF NOT EXISTS date_format text NOT NULL DEFAULT 'device',
  ADD COLUMN IF NOT EXISTS sign_in_alerts boolean NOT NULL DEFAULT true;

ALTER TABLE users
  DROP CONSTRAINT IF EXISTS users_preferred_language_check,
  ADD CONSTRAINT users_preferred_language_check
    CHECK (preferred_language IN ('auto', 'en', 'fr', 'es', 'de', 'pt'));

ALTER TABLE users
  DROP CONSTRAINT IF EXISTS users_date_format_check,
  ADD CONSTRAINT users_date_format_check
    CHECK (date_format IN ('device', 'ISO', 'long'));
