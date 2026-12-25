-- Undo 0038. Safe at any time: it adds checks only, no data.
DROP TRIGGER transfers_margin ON transfers;
DROP FUNCTION transfer_margin_check();
DROP TRIGGER withdrawals_margin ON withdrawals;
DROP FUNCTION withdrawal_margin_check();
DROP FUNCTION trading_margin_guard(uuid, bigint);
