-- Undo 0060: the chart workspace tables (shared snapshots, saved layouts, pins and favourites). Display only.
DROP TABLE IF EXISTS chart_prefs;
DROP TABLE IF EXISTS chart_layouts;
DROP TABLE IF EXISTS chart_snapshots;
