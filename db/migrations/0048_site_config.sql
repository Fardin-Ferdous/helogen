-- 0048_site_config: the published look, menus, platform settings and announcements of both sites, managed in the
-- staff panel (owner's "fully dynamic platform" brief, 2026-12-12).
--
-- One source of truth per (kind, scope): the NEWEST row of site_config_versions. Publishing, restoring an old
-- version and "back to the previous one" all ADD a row; no row is ever changed or deleted, so every published
-- configuration, who published it and when stays on record. Drafts are one per (kind, scope) and may change freely.
-- Only presentation lives here: no balances, orders, prices, trading switches or customer data (those keep their
-- own tables and rules). The app checks every value against a fixed list of allowed settings before it writes.

CREATE TABLE site_config_versions (
  id             bigserial PRIMARY KEY,
  kind           text NOT NULL CHECK (kind IN ('design', 'navigation', 'settings', 'banners')),
  scope          text NOT NULL CHECK (scope IN ('client', 'admin', 'all')),
  data           jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object' AND pg_column_size(data) < 65536),
  note           text CHECK (note IS NULL OR length(note) BETWEEN 1 AND 200),
  restored_from  bigint REFERENCES site_config_versions(id),
  created_by     uuid NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT site_config_scope CHECK ((kind IN ('design', 'navigation') AND scope IN ('client', 'admin')) OR (kind IN ('settings', 'banners') AND scope = 'all'))
);
CREATE INDEX site_config_versions_live ON site_config_versions (kind, scope, id DESC);

CREATE FUNCTION site_config_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'published configurations are kept for good and never changed' USING ERRCODE = 'check_violation';
END $$;
CREATE TRIGGER site_config_versions_append_only BEFORE UPDATE OR DELETE ON site_config_versions
  FOR EACH ROW EXECUTE FUNCTION site_config_append_only();
CREATE TRIGGER site_config_versions_no_truncate BEFORE TRUNCATE ON site_config_versions
  FOR EACH STATEMENT EXECUTE FUNCTION site_config_append_only();

CREATE TABLE site_config_drafts (
  kind        text NOT NULL,
  scope       text NOT NULL,
  data        jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object' AND pg_column_size(data) < 65536),
  base_id     bigint REFERENCES site_config_versions(id), -- the version the draft started from (NULL = shipped look)
  updated_by  uuid NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, scope),
  CONSTRAINT site_config_drafts_kind CHECK ((kind IN ('design', 'navigation') AND scope IN ('client', 'admin')) OR (kind IN ('settings', 'banners') AND scope = 'all'))
);

-- Saved looks ("Dark Professional", a custom brand look, ...). Design values only: applying one never touches
-- content, menus or settings. The shipped presets live in code; these are the ones staff saved.
CREATE TABLE design_presets (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL UNIQUE CHECK (length(name) BETWEEN 2 AND 40 AND name !~ '[<>[:cntrl:]]'),
  data        jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object' AND pg_column_size(data) < 32768),
  created_by  uuid NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Publish in one call: refuses when someone else published since the editor loaded (p_expected = the newest id the
-- editor saw, NULL = none yet), adds the version and clears that draft. Serialised per (kind, scope).
CREATE FUNCTION site_config_publish(p_kind text, p_scope text, p_data jsonb, p_note text, p_staff uuid, p_expected bigint, p_restored bigint)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE newest bigint; new_id bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('site_config:' || p_kind || ':' || p_scope));
  SELECT id INTO newest FROM site_config_versions WHERE kind = p_kind AND scope = p_scope ORDER BY id DESC LIMIT 1;
  IF newest IS DISTINCT FROM p_expected THEN
    RAISE EXCEPTION 'someone published a newer version; reload and try again' USING ERRCODE = 'serialization_failure', DETAIL = 'site_config_conflict';
  END IF;
  IF p_restored IS NOT NULL AND NOT EXISTS (SELECT 1 FROM site_config_versions WHERE id = p_restored AND kind = p_kind AND scope = p_scope) THEN
    RAISE EXCEPTION 'that version belongs to another setting' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO site_config_versions (kind, scope, data, note, restored_from, created_by)
    VALUES (p_kind, p_scope, p_data, p_note, p_restored, p_staff) RETURNING id INTO new_id;
  DELETE FROM site_config_drafts WHERE kind = p_kind AND scope = p_scope;
  RETURN new_id;
END $$;
