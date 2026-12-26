-- Optional identity names collected after account creation.
-- The birth name is only stored when the user explicitly chooses to provide it.
-- M-ID does not claim document verification here; the user attests that the
-- values match an ID document, passport, or other government-issued document.
ALTER TABLE users ADD COLUMN first_name text;
ALTER TABLE users ADD COLUMN second_name text;
ALTER TABLE users ADD COLUMN birth_name text;
