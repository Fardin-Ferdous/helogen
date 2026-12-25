-- Staff panel (owner, 2026-12-15): admins page through the newest customers, and the Overview counts new sign-ups
-- by day. Both read users by created_at; this index serves them without scanning the whole table.
CREATE INDEX users_newest ON users (created_at DESC, id DESC);
