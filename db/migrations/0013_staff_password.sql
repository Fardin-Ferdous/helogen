-- 0013_staff_password: staff can sign in to the Admin CMS with email + password (owner's request, 2026-12-07), like
-- Halogen Trader. Development only for now: production staff keep the hardware security key (see BUILD_LOG #129).
-- Only a scrypt hash is stored (same scheme as customer passwords), never the password.
ALTER TABLE staff_users
  ADD COLUMN password_hash   text CHECK (password_hash IS NULL OR (password_hash LIKE 'scrypt$1$%' AND length(password_hash) BETWEEN 60 AND 300)),
  ADD COLUMN password_set_at timestamptz;
