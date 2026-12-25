-- Trader section settings published from the staff panel (owner, 2026-12-13): a new configuration kind 'trader'
-- (scope 'client') in the same append-only version history as the look, menus, settings and announcements.
ALTER TABLE site_config_versions DROP CONSTRAINT site_config_versions_kind_check;
ALTER TABLE site_config_versions ADD CONSTRAINT site_config_versions_kind_check CHECK (kind IN ('design', 'navigation', 'settings', 'banners', 'trader'));
ALTER TABLE site_config_versions DROP CONSTRAINT site_config_scope;
ALTER TABLE site_config_versions ADD CONSTRAINT site_config_scope CHECK ((kind IN ('design', 'navigation') AND scope IN ('client', 'admin')) OR (kind IN ('settings', 'banners') AND scope = 'all') OR (kind = 'trader' AND scope = 'client'));
ALTER TABLE site_config_drafts DROP CONSTRAINT site_config_drafts_kind;
ALTER TABLE site_config_drafts ADD CONSTRAINT site_config_drafts_kind CHECK ((kind IN ('design', 'navigation') AND scope IN ('client', 'admin')) OR (kind IN ('settings', 'banners') AND scope = 'all') OR (kind = 'trader' AND scope = 'client'));
