-- 0020: the name Google gives for the customer (owner, 2026-12-08: show the customer's name on My accounts even before
-- the verification profile is filled). Display only, never used to check identity. Plain text, at most 80 characters.
ALTER TABLE external_identities ADD COLUMN display_name text CHECK (display_name IS NULL OR length(display_name) BETWEEN 1 AND 80);
