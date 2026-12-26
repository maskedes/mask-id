-- Date of birth collected during onboarding. Stored as a calendar date only;
-- M-ID does not claim that an external document has been verified.
ALTER TABLE users ADD COLUMN birth_date date;
