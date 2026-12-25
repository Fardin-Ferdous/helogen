-- 0014_helogen_name: the company is now called Helogen (owner, 2026-12-07; was Halogen). The trading server names
-- customers see change with it (new accounts get the new names in code).
-- Texts edited in the Admin CMS are not rewritten here: every CMS change must name the staff member who made it, so
-- any edited text that still says "Halogen" is changed by staff in the Admin CMS (with its history). Shipped texts
-- already say Helogen. Customer-made names (copy strategies) are the customer's own and are not touched.
UPDATE trading_accounts SET server = replace(server, 'Halogen-', 'Helogen-') WHERE server LIKE 'Halogen-%';
