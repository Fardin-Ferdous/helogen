-- 0001_identity: accounts, sign-in, sessions, two-step login, passkeys.
-- Applied by scripts/migrate.ts inside one transaction (do not add BEGIN/COMMIT here).
-- Rules: secrets are never stored in plain text (tokens as SHA-256, TOTP seeds sealed with AES-GCM,
-- passwords as scrypt). Every table has created_at. Times are timestamptz (UTC).


CREATE TABLE users (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email                text NOT NULL CHECK (length(email) BETWEEN 3 AND 254 AND email = lower(email) AND email LIKE '%_@_%'),
  country              char(2) NOT NULL CHECK (country ~ '^[A-Z]{2}$'),
  locale               text NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'bn')),
  status               text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'locked', 'closed')),
  password_hash        text NOT NULL CHECK (password_hash LIKE 'scrypt$%'),
  password_changed_at  timestamptz NOT NULL DEFAULT now(),
  email_verified_at    timestamptz,
  security_changed_at  timestamptz NOT NULL DEFAULT now(),   -- drives the withdrawal lock
  anti_phishing_code   text CHECK (anti_phishing_code IS NULL OR anti_phishing_code ~ '^[A-Za-z0-9-]{4,20}$'),
  partner_code         text CHECK (partner_code IS NULL OR partner_code ~ '^[A-Z0-9]{4,16}$'),
  terms_accepted_at    timestamptz NOT NULL,
  created_at           timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_key ON users (email);

CREATE TABLE sessions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash       char(64) NOT NULL UNIQUE,            -- SHA-256 of the cookie value
  level            text NOT NULL CHECK (level IN ('mfa_pending', 'full')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  last_seen_at     timestamptz NOT NULL DEFAULT now(),
  idle_expires_at  timestamptz NOT NULL,
  expires_at       timestamptz NOT NULL,                 -- absolute limit
  reauth_at        timestamptz,                         -- last step-up (withdrawals, security changes)
  ip               inet,
  user_agent       text CHECK (user_agent IS NULL OR length(user_agent) <= 512),
  revoked_at       timestamptz,
  CHECK (idle_expires_at <= expires_at)
);
CREATE INDEX sessions_user_active ON sessions (user_id) WHERE revoked_at IS NULL;

-- Single-use tokens: email links, password reset, MFA challenges, passkey challenges.
CREATE TABLE one_time_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid REFERENCES users(id) ON DELETE CASCADE,
  purpose     text NOT NULL CHECK (purpose IN ('verify_email', 'reset_password', 'mfa_challenge', 'passkey_challenge')),
  token_hash  char(64) NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  attempts    integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  data        jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX one_time_tokens_user ON one_time_tokens (user_id, purpose) WHERE used_at IS NULL;

CREATE TABLE totp_factors (
  user_id         uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  secret_sealed   text NOT NULL,                        -- AES-256-GCM, bound to the user id
  last_used_step  bigint NOT NULL DEFAULT 0,            -- replay guard
  enabled_at      timestamptz,                          -- NULL until the first code is confirmed
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE recovery_codes (
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash  char(64) NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, code_hash)
);

CREATE TABLE passkeys (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  credential_id  text NOT NULL UNIQUE CHECK (credential_id ~ '^[A-Za-z0-9_-]+$' AND length(credential_id) BETWEEN 22 AND 1366), -- PostgreSQL regex counts max out at 255
  public_key     bytea NOT NULL,                        -- COSE key
  sign_count     bigint NOT NULL DEFAULT 0 CHECK (sign_count >= 0),
  name           text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  backed_up      boolean NOT NULL DEFAULT false,
  last_used_at   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX passkeys_user ON passkeys (user_id);

CREATE TABLE known_devices (
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_hash  char(64) NOT NULL,
  first_seen   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, device_hash)
);

-- Login history shown on the Security page. No passwords, codes or tokens ever stored here.
CREATE TABLE login_events (
  id          bigserial PRIMARY KEY,
  user_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  email_hash  char(64),                                -- for failed attempts on unknown emails
  result      text NOT NULL CHECK (result IN ('success', 'bad_password', 'mfa_failed', 'locked', 'rate_limited', 'mfa_passed')),
  ip          inet,
  user_agent  text CHECK (user_agent IS NULL OR length(user_agent) <= 512),
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX login_events_user_at ON login_events (user_id, at DESC);

-- Outbox for side effects (CLAUDE.md rule 13): emails are queued in the same transaction.
CREATE TABLE outbox (
  id            bigserial PRIMARY KEY,
  kind          text NOT NULL CHECK (kind IN ('email')),
  dedupe_key    text NOT NULL UNIQUE,
  payload       jsonb NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  sent_at       timestamptz,
  attempts      integer NOT NULL DEFAULT 0
);
CREATE INDEX outbox_pending ON outbox (id) WHERE sent_at IS NULL;

