-- Undo 0040. Refuses once staff changed a template or an SMS was queued.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM notification_templates) OR EXISTS (SELECT 1 FROM outbox WHERE kind = 'sms') THEN
    RAISE EXCEPTION 'notifications were used, so 0040 cannot be rolled back';
  END IF;
END $$;
DROP TRIGGER deposits_notify ON deposits;
DROP FUNCTION deposit_notify();
DROP TRIGGER withdrawals_notify ON withdrawals;
DROP FUNCTION withdrawal_notify();
DROP FUNCTION notify_queue(uuid, text, text, jsonb);
DROP FUNCTION notify_amount(bigint, text);
DROP TABLE notification_templates;
DROP TRIGGER outbox_finished ON outbox;
DROP FUNCTION outbox_finished_check();
DROP INDEX outbox_notify_due;
ALTER TABLE outbox DROP CONSTRAINT outbox_sms_shape, DROP CONSTRAINT outbox_sent_or_failed,
  DROP COLUMN failed_at, DROP COLUMN last_error, DROP COLUMN locked_until, DROP COLUMN next_attempt_at, DROP COLUMN user_id;
ALTER TABLE outbox DROP CONSTRAINT outbox_kind_check;
ALTER TABLE outbox ADD CONSTRAINT outbox_kind_check CHECK (kind IN ('email', 'trading'));
