-- 0044: partner marketing tools (Step 21).
--  * marketing_assets: banners (PNG, JPEG or WebP, at most 1 MB, kept in the database) and ad texts that staff add
--    for partners. Never deleted; staff archive them (who and when kept).
--  * campaigns: a partner's own tracking links, /r/<code>. Up to 50 active per partner; only active partners.
--  * campaign_clicks: one row per campaign, day and visitor, where the visitor is a keyed hash of the IP address and
--    the day (no IP address is stored, and the same visitor cannot be linked across days). Counts repeat visits.
--  * campaign_signups: a new customer who signed up after a campaign link with that partner's code.

CREATE TABLE marketing_assets (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind         text NOT NULL CHECK (kind IN ('banner', 'text')),
  title        text NOT NULL CHECK (length(title) BETWEEN 2 AND 80),
  body         text CHECK (body IS NULL OR length(body) BETWEEN 2 AND 2000),
  mime         text CHECK (mime IS NULL OR mime IN ('image/png', 'image/jpeg', 'image/webp')),
  data         bytea CHECK (data IS NULL OR octet_length(data) BETWEEN 100 AND 1048576),
  width        integer CHECK (width IS NULL OR width BETWEEN 1 AND 4000),
  height       integer CHECK (height IS NULL OR height BETWEEN 1 AND 4000),
  status       text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_by   uuid NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  created_at   timestamptz NOT NULL DEFAULT now(),
  archived_by  uuid REFERENCES staff_users(id) ON DELETE RESTRICT,
  archived_at  timestamptz,
  CHECK ((kind = 'banner') = (data IS NOT NULL AND mime IS NOT NULL AND width IS NOT NULL AND height IS NOT NULL AND body IS NULL)),
  CHECK ((kind = 'text') = (body IS NOT NULL AND data IS NULL AND mime IS NULL)),
  CHECK ((status = 'archived') = (archived_by IS NOT NULL AND archived_at IS NOT NULL))
);
CREATE INDEX marketing_assets_active ON marketing_assets (created_at DESC) WHERE status = 'active';
CREATE FUNCTION marketing_asset_update_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT (OLD.status = 'active' AND NEW.status = 'archived')
     OR (to_jsonb(NEW) - 'status' - 'archived_by' - 'archived_at') <> (to_jsonb(OLD) - 'status' - 'archived_by' - 'archived_at') THEN
    RAISE EXCEPTION 'a marketing asset can only be archived' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER marketing_assets_update BEFORE UPDATE ON marketing_assets FOR EACH ROW EXECUTE FUNCTION marketing_asset_update_check();
CREATE TRIGGER marketing_assets_no_delete BEFORE DELETE ON marketing_assets FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER marketing_assets_no_truncate BEFORE TRUNCATE ON marketing_assets FOR EACH STATEMENT EXECUTE FUNCTION staff_append_only();

CREATE TABLE campaigns (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id   uuid NOT NULL REFERENCES partners(user_id) ON DELETE RESTRICT,
  name         text NOT NULL CHECK (length(name) BETWEEN 2 AND 60),
  code         text NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9]{10}$'),
  status       text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  archived_at  timestamptz,
  CHECK ((status = 'archived') = (archived_at IS NOT NULL))
);
CREATE INDEX campaigns_partner ON campaigns (partner_id, created_at DESC);
CREATE FUNCTION campaign_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NOT (OLD.status = 'active' AND NEW.status = 'archived')
       OR (to_jsonb(NEW) - 'status' - 'archived_at') <> (to_jsonb(OLD) - 'status' - 'archived_at') THEN
      RAISE EXCEPTION 'a campaign can only be archived' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('campaigns:' || NEW.partner_id::text));
  IF NEW.status <> 'active' OR NOT EXISTS (SELECT 1 FROM partners p WHERE p.user_id = NEW.partner_id AND p.status = 'active') THEN
    RAISE EXCEPTION 'only an active partner can add a campaign' USING ERRCODE = 'check_violation';
  END IF;
  IF (SELECT count(*) FROM campaigns c WHERE c.partner_id = NEW.partner_id AND c.status = 'active') >= 50 THEN
    RAISE EXCEPTION 'campaign_limit' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER campaigns_check BEFORE INSERT OR UPDATE ON campaigns FOR EACH ROW EXECUTE FUNCTION campaign_check();
CREATE TRIGGER campaigns_no_delete BEFORE DELETE ON campaigns FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER campaigns_no_truncate BEFORE TRUNCATE ON campaigns FOR EACH STATEMENT EXECUTE FUNCTION staff_append_only();

CREATE TABLE campaign_clicks (
  campaign_id  uuid NOT NULL REFERENCES campaigns(id) ON DELETE RESTRICT,
  day          date NOT NULL,
  visitor      char(64) NOT NULL CHECK (visitor ~ '^[0-9a-f]{64}$'),
  clicks       integer NOT NULL DEFAULT 1 CHECK (clicks BETWEEN 1 AND 1000000),
  first_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (campaign_id, day, visitor)
);
CREATE INDEX campaign_clicks_day ON campaign_clicks (day);

CREATE TABLE campaign_signups (
  user_id      uuid PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT,
  campaign_id  uuid NOT NULL REFERENCES campaigns(id) ON DELETE RESTRICT,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX campaign_signups_campaign ON campaign_signups (campaign_id);
-- Only a customer who signed up in the last hour with the campaign partner's own code.
CREATE FUNCTION campaign_signup_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM users u JOIN campaigns c ON c.id = NEW.campaign_id JOIN referral_codes rc ON rc.user_id = c.partner_id
    WHERE u.id = NEW.user_id AND u.partner_code = rc.code AND u.created_at > now() - interval '1 hour' AND c.partner_id <> u.id) THEN
    RAISE EXCEPTION 'a campaign signup needs a new customer with the partner''s code' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER campaign_signups_check BEFORE INSERT ON campaign_signups FOR EACH ROW EXECUTE FUNCTION campaign_signup_check();
CREATE TRIGGER campaign_signups_append_only BEFORE UPDATE OR DELETE ON campaign_signups FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER campaign_signups_no_truncate BEFORE TRUNCATE ON campaign_signups FOR EACH STATEMENT EXECUTE FUNCTION staff_append_only();
