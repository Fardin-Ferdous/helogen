-- Undo 0028: markets are open whenever there is a price again (as before).
DROP TABLE market_holidays;
DROP TABLE market_sessions;
DROP FUNCTION session_windows_ok(jsonb);
