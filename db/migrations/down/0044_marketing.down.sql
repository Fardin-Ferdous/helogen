-- Undo 0044. Refuses once any marketing data exists.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM marketing_assets) OR EXISTS (SELECT 1 FROM campaigns) THEN
    RAISE EXCEPTION 'marketing tools were used, so 0044 cannot be rolled back';
  END IF;
END $$;
DROP TABLE campaign_signups;
DROP FUNCTION campaign_signup_check();
DROP TABLE campaign_clicks;
DROP TABLE campaigns;
DROP FUNCTION campaign_check();
DROP TABLE marketing_assets;
DROP FUNCTION marketing_asset_update_check();
