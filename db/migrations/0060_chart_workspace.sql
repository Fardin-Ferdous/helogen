-- 0060 (owner, 2026-12-14: TradingView-level chart brief §7, §9, §12): the customer's chart workspace on the server.
--  • chart_snapshots: a chart picture the customer chose to share by link (Snapshot → Copy link / Share on X). The id is
--    128 random bits, so only someone given the link can open it. The picture is a PNG the browser drew; it is checked
--    again from its bytes and text chunks are dropped before saving. Position, order and alert lines are left out by
--    the browser before upload. At most 100 per customer (oldest go first); removed with the customer.
--  • chart_layouts: saved chart layouts (Save / Open layout): symbol, frame, type, indicators, drawings, panes. Checked
--    by the app before saving; at most 30 per customer, names unique per customer (any letter case).
--  • chart_prefs: one row per customer with pins and favourites (frames, tools, indicators, time zone), so they follow
--    the customer to every device.
-- Display only: nothing here moves money or changes an account.
CREATE TABLE chart_snapshots (
  id          text PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9_-]{22}$'),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  data        bytea NOT NULL CHECK (octet_length(data) BETWEEN 100 AND 3145728),
  width       integer NOT NULL CHECK (width BETWEEN 100 AND 4096),
  height      integer NOT NULL CHECK (height BETWEEN 100 AND 4096),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chart_snapshots_user ON chart_snapshots (user_id, created_at DESC);

CREATE TABLE chart_layouts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  data        jsonb NOT NULL CHECK (octet_length(data::text) <= 262144),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX chart_layouts_name ON chart_layouts (user_id, lower(name));

CREATE TABLE chart_prefs (
  user_id     uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  data        jsonb NOT NULL CHECK (octet_length(data::text) <= 32768),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
