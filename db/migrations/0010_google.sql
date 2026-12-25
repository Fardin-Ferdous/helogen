-- 0010_google: sign in with Google (Phase 10, step 3).
-- A Google account is linked to one customer by Google's stable account id ("sub"), never by email alone.
-- Rules: one Google account per customer and one customer per Google account; the link cannot be moved.

ALTER TABLE one_time_tokens DROP CONSTRAINT one_time_tokens_purpose_check;
ALTER TABLE one_time_tokens ADD CONSTRAINT one_time_tokens_purpose_check
  CHECK (purpose IN ('verify_email', 'reset_password', 'mfa_challenge', 'passkey_challenge', 'google_signup'));

CREATE TABLE external_identities (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider    text NOT NULL CHECK (provider IN ('google')),
  subject     text NOT NULL CHECK (subject ~ '^[A-Za-z0-9_-]{1,255}$'),
  email       text NOT NULL CHECK (length(email) BETWEEN 3 AND 254 AND email = lower(email) AND email LIKE '%_@_%'),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT external_identities_one_owner UNIQUE (provider, subject),
  CONSTRAINT external_identities_one_per_user UNIQUE (user_id, provider)
);

CREATE FUNCTION external_identity_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.user_id <> OLD.user_id OR NEW.provider <> OLD.provider OR NEW.subject <> OLD.subject THEN
    RAISE EXCEPTION 'a linked sign-in cannot be moved' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER external_identity_fixed BEFORE UPDATE ON external_identities FOR EACH ROW EXECUTE FUNCTION external_identity_fixed();
