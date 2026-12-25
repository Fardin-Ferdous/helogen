-- Undo of 0063 for the staff addresses. Strategy names stay: which ones had the old name is not recorded.
UPDATE staff_users SET email = replace(email, '@helogen.local', '@halcyon.local') WHERE email LIKE '%@helogen.local';
