-- 0040: notifications (Step 17).
--  * outbox gains kind 'sms' and what a sending worker needs: user_id (whose email address or phone to use, looked up
--    when sending, so the outbox never holds a phone number), next_attempt_at (back-off), locked_until (a lease, so two
--    workers never send the same row at once), last_error (short, never the message), failed_at (gave up).
--    A row is sent or failed, never both, and stays that way.
--  * notification_templates: staff wording that replaces a built-in template, one row per
--    '<template>:<email|sms>:<en|bn>'. Two-person changes (settings_change_check), history in settings_history, never
--    deleted. Without a row the built-in wording in packages/notify is used.
--  * The database itself queues the customer's email (and SMS when their phone is verified) when a deposit is confirmed
--    and when a withdrawal is completed or rejected, in the same transaction, so a message can never be missed or sent
--    for something that did not happen. The dedupe key makes each one at most once.
-- Defaults (listed in REPORT.md): built-in wording in English and Bangla; SMS only for money events and only to a
-- verified phone; 8 tries over about 4 hours, then the row is marked failed for staff to see.

ALTER TABLE outbox DROP CONSTRAINT outbox_kind_check;
ALTER TABLE outbox ADD CONSTRAINT outbox_kind_check CHECK (kind IN ('email', 'trading', 'sms'));
ALTER TABLE outbox
  ADD COLUMN user_id uuid REFERENCES users(id) ON DELETE RESTRICT,
  ADD COLUMN next_attempt_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN locked_until timestamptz,
  ADD COLUMN last_error text CHECK (last_error IS NULL OR length(last_error) <= 200),
  ADD COLUMN failed_at timestamptz,
  ADD CONSTRAINT outbox_sent_or_failed CHECK (sent_at IS NULL OR failed_at IS NULL),
  ADD CONSTRAINT outbox_sms_shape CHECK (kind <> 'sms' OR (user_id IS NOT NULL AND payload ? 'template' AND NOT payload ? 'to'));
-- Emails queued before any sender existed (older than a day) are not sent late: a days-old sign-in or security
-- message would only confuse. They are marked failed, so staff can still send one again on purpose.
UPDATE outbox SET failed_at = now(), last_error = 'queued before email sending existed'
WHERE kind = 'email' AND sent_at IS NULL AND created_at < now() - interval '1 day';
CREATE INDEX outbox_notify_due ON outbox (next_attempt_at, id) WHERE sent_at IS NULL AND failed_at IS NULL AND kind IN ('email', 'sms');

CREATE FUNCTION outbox_finished_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.sent_at IS NOT NULL AND NEW.sent_at IS DISTINCT FROM OLD.sent_at THEN
    RAISE EXCEPTION 'a sent message stays sent' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.sent_at IS NOT NULL AND NEW.failed_at IS NOT NULL THEN
    RAISE EXCEPTION 'a sent message stays sent' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.kind, NEW.dedupe_key, NEW.user_id, NEW.created_at) IS DISTINCT FROM (OLD.kind, OLD.dedupe_key, OLD.user_id, OLD.created_at) THEN
    RAISE EXCEPTION 'an outbox row keeps its kind, key and person' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER outbox_finished BEFORE UPDATE ON outbox FOR EACH ROW EXECUTE FUNCTION outbox_finished_check();

CREATE TABLE notification_templates (
  scope       text PRIMARY KEY CHECK (scope ~ '^[a-z][a-z_]{2,39}:(email|sms):(en|bn)$'),
  subject     text CHECK (subject IS NULL OR (length(subject) BETWEEN 1 AND 150 AND subject !~ '[\r\n]')),
  body        text NOT NULL CHECK (length(body) BETWEEN 1 AND 3000),
  request_id  uuid REFERENCES approval_requests(id) ON DELETE RESTRICT,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CHECK ((scope LIKE '%:email:%') = (subject IS NOT NULL)),
  CHECK (scope NOT LIKE '%:sms:%' OR length(body) <= 320)
);
CREATE TRIGGER notification_templates_check BEFORE INSERT OR UPDATE ON notification_templates FOR EACH ROW EXECUTE FUNCTION settings_change_check('notification_templates');
CREATE TRIGGER notification_templates_history AFTER INSERT OR UPDATE ON notification_templates FOR EACH ROW EXECUTE FUNCTION settings_history_add('notification_templates', 'scope');
CREATE TRIGGER notification_templates_no_delete BEFORE DELETE ON notification_templates FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER notification_templates_no_truncate BEFORE TRUNCATE ON notification_templates FOR EACH STATEMENT EXECUTE FUNCTION staff_append_only();

-- '12.34 USD' from minor units (all money currencies here have 2 decimals; JPY has none).
CREATE FUNCTION notify_amount(p_minor bigint, p_currency text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_currency = 'JPY' THEN p_minor::text
              ELSE (p_minor / 100)::text || '.' || lpad((p_minor % 100)::text, 2, '0') END || ' ' || p_currency
$$;

-- Queues the email, and the SMS when the phone is verified. ON CONFLICT: each event at most once.
CREATE FUNCTION notify_queue(p_user uuid, p_template text, p_event text, p_vars jsonb) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO outbox (kind, dedupe_key, user_id, payload)
  VALUES ('email', p_template || ':' || p_event, p_user, jsonb_build_object('template', p_template, 'vars', p_vars))
  ON CONFLICT (dedupe_key) DO NOTHING;
  IF EXISTS (SELECT 1 FROM kyc_profiles k WHERE k.user_id = p_user AND k.phone_verified_at IS NOT NULL) THEN
    INSERT INTO outbox (kind, dedupe_key, user_id, payload)
    VALUES ('sms', 'sms:' || p_template || ':' || p_event, p_user, jsonb_build_object('template', p_template, 'vars', p_vars))
    ON CONFLICT (dedupe_key) DO NOTHING;
  END IF;
END $$;

CREATE FUNCTION withdrawal_notify() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'completed' THEN
    PERFORM notify_queue(NEW.user_id, 'withdrawal_completed', NEW.id::text,
      jsonb_build_object('amount', notify_amount(NEW.amount_minor, NEW.currency), 'received', notify_amount(NEW.amount_minor - NEW.fee_minor, NEW.currency)));
  ELSIF NEW.status = 'rejected' THEN
    PERFORM notify_queue(NEW.user_id, 'withdrawal_rejected', NEW.id::text, jsonb_build_object('amount', notify_amount(NEW.amount_minor, NEW.currency)));
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER withdrawals_notify AFTER UPDATE OF status ON withdrawals FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status IN ('completed', 'rejected')) EXECUTE FUNCTION withdrawal_notify();

CREATE FUNCTION deposit_notify() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM notify_queue(NEW.user_id, 'deposit_confirmed', NEW.id::text, jsonb_build_object('amount', notify_amount(NEW.amount_minor, NEW.currency)));
  RETURN NULL;
END $$;
CREATE TRIGGER deposits_notify AFTER INSERT OR UPDATE OF status ON deposits FOR EACH ROW
  WHEN (NEW.status = 'confirmed') EXECUTE FUNCTION deposit_notify();
