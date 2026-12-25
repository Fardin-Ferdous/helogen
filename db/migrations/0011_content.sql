-- 0011_content: every customer-facing text editable in the Admin CMS (Phase 10, step 4), and the company name
-- change Halcyon → Halogen.
-- Only CHANGED texts are stored; everything else comes from the texts shipped with the site. Every change is kept
-- in an append-only history (who, when, before, after), so any text can be put back.

CREATE TABLE site_content (
  locale      text NOT NULL CHECK (locale IN ('en', 'bn')),
  key         text NOT NULL CHECK (key ~ '^[a-z][A-Za-z0-9_.-]{1,99}$'),
  value       text NOT NULL CHECK (length(value) BETWEEN 1 AND 4000),
  updated_by  uuid NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (locale, key)
);

CREATE TABLE site_content_history (
  id          bigserial PRIMARY KEY,
  locale      text NOT NULL CHECK (locale IN ('en', 'bn')),
  key         text NOT NULL,
  old_value   text,             -- NULL = it was the shipped text
  new_value   text,             -- NULL = reset to the shipped text
  staff_id    uuid NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX site_content_history_key ON site_content_history (locale, key, id DESC);

CREATE FUNCTION site_content_history_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'content history is append-only' USING ERRCODE = 'check_violation';
END $$;
CREATE TRIGGER site_content_history_append_only BEFORE UPDATE OR DELETE ON site_content_history
  FOR EACH ROW EXECUTE FUNCTION site_content_history_append_only();

-- Change and history together, in one call (the app never writes the two tables separately).
CREATE FUNCTION content_set(p_locale text, p_key text, p_value text, p_staff uuid) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE old text;
BEGIN
  SELECT value INTO old FROM site_content WHERE locale = p_locale AND key = p_key FOR UPDATE;
  IF old IS NOT DISTINCT FROM p_value THEN RETURN false; END IF;
  INSERT INTO site_content (locale, key, value, updated_by, updated_at) VALUES (p_locale, p_key, p_value, p_staff, now())
    ON CONFLICT (locale, key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now();
  INSERT INTO site_content_history (locale, key, old_value, new_value, staff_id) VALUES (p_locale, p_key, old, p_value, p_staff);
  RETURN true;
END $$;
CREATE FUNCTION content_reset(p_locale text, p_key text, p_staff uuid) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE old text;
BEGIN
  DELETE FROM site_content WHERE locale = p_locale AND key = p_key RETURNING value INTO old;
  IF old IS NULL THEN RETURN false; END IF;
  INSERT INTO site_content_history (locale, key, old_value, new_value, staff_id) VALUES (p_locale, p_key, old, NULL, p_staff);
  RETURN true;
END $$;

-- Company name: Halcyon → Halogen on the server names customers see (new accounts get the new names in code).
UPDATE trading_accounts SET server = replace(server, 'Halcyon-', 'Halogen-') WHERE server LIKE 'Halcyon-%';
