-- Undo 0048. Refuses once anything was published: the published history is kept for good.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM site_config_versions) THEN
    RAISE EXCEPTION 'published configurations exist, so 0048 cannot be rolled back';
  END IF;
END $$;
DROP FUNCTION site_config_publish(text, text, jsonb, text, uuid, bigint, bigint);
DROP TABLE design_presets;
DROP TABLE site_config_drafts;
DROP TABLE site_config_versions;
DROP FUNCTION site_config_append_only();
