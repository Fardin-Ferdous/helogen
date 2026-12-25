-- 0063_helogen_everywhere: the old company name is gone from stored names too (owner, 2026-12-25).
-- Only the name changes: staff sign-in addresses of the test team and strategy names. Histories, the audit log and the
-- outbox keep what was true when they were written.
UPDATE staff_users SET email = replace(email, '@halcyon.local', '@helogen.local') WHERE email LIKE '%@halcyon.local';
UPDATE strategies SET name = replace(replace(name, 'Halcyon', 'Helogen'), 'Halogen', 'Helogen') WHERE name LIKE '%Halcyon%' OR name LIKE '%Halogen%';
