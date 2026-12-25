-- Undo 0058: drop the 'trader' configuration kind (its rows must be gone first: versions are append-only).
ALTER TABLE site_config_drafts DROP CONSTRAINT site_config_drafts_kind;
ALTER TABLE site_config_drafts ADD CONSTRAINT site_config_drafts_kind CHECK ((kind IN ('design', 'navigation') AND scope IN ('client', 'admin')) OR (kind IN ('settings', 'banners') AND scope = 'all'));
ALTER TABLE site_config_versions DROP CONSTRAINT site_config_scope;
ALTER TABLE site_config_versions ADD CONSTRAINT site_config_scope CHECK ((kind IN ('design', 'navigation') AND scope IN ('client', 'admin')) OR (kind IN ('settings', 'banners') AND scope = 'all'));
ALTER TABLE site_config_versions DROP CONSTRAINT site_config_versions_kind_check;
ALTER TABLE site_config_versions ADD CONSTRAINT site_config_versions_kind_check CHECK (kind IN ('design', 'navigation', 'settings', 'banners'));
