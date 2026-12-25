-- 0008_support: support (tickets, chat, support PIN), referrals (rewards held 30 days, self-referral checks)
-- and partners (introducing brokers: a separate partner area, commission per lot, held 30 days).
-- Applied by scripts/migrate.ts inside one transaction (do not add BEGIN/COMMIT here).
--
-- Rules the DATABASE enforces here (not only the code):
--  1. Ticket and chat messages are stored encrypted (application key) and can never be edited or deleted.
--  2. A closed ticket stays closed and takes no new messages; one open chat per customer.
--  3. The support PIN is stored only as a scrypt hash; every PIN check by staff is logged, append-only.
--  4. A referral links two DIFFERENT people once (one referrer per new customer, never changed).
--  5. Reward and commission status only moves forward; paid is final; a reward is paid only after its release date.
--  6. Self-referral evidence (same device, same payment, same identity, same network) is append-only and holds no
--     raw data (only which signal matched).
--  7. Money for rewards and commissions moves only through journal entries from a house "promo" account.

/* ---------------- ledger: house account for rewards, entry kinds ---------------- */
ALTER TABLE ledger_accounts DROP CONSTRAINT ledger_accounts_kind_check;
ALTER TABLE ledger_accounts ADD CONSTRAINT ledger_accounts_kind_check
  CHECK (kind IN ('wallet', 'trading', 'psp_clearing', 'withdrawal_hold', 'adjustment', 'investment', 'copy_pnl', 'promo'));
ALTER TABLE journal_entries DROP CONSTRAINT journal_entries_kind_check;
ALTER TABLE journal_entries ADD CONSTRAINT journal_entries_kind_check
  CHECK (kind IN ('deposit', 'withdrawal_hold', 'withdrawal_release', 'withdrawal_payout', 'transfer', 'adjustment',
                  'copy_start', 'copy_pnl', 'copy_fee', 'copy_stop', 'referral_reward', 'partner_commission'));

-- Payment fingerprint: the provider's id for the card / bank account / wallet that paid (hashed with a key).
-- Two customers paying with the same card is a strong sign of one person with two accounts.
ALTER TABLE deposits ADD COLUMN payer_hash char(64) CHECK (payer_hash IS NULL OR payer_hash ~ '^[a-f0-9]{64}$');
CREATE INDEX deposits_payer ON deposits (payer_hash) WHERE payer_hash IS NOT NULL;

/* ---------------- support PIN ---------------- */
CREATE TABLE support_pins (
  user_id       uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  pin_hash      text NOT NULL CHECK (pin_hash LIKE 'scrypt$%'),
  failed        int NOT NULL DEFAULT 0 CHECK (failed BETWEEN 0 AND 10),
  locked_until  timestamptz,
  set_at        timestamptz NOT NULL DEFAULT now()
);
-- Every PIN check by staff (the customer sees these on their Security page).
CREATE TABLE support_pin_checks (
  id        bigserial PRIMARY KEY,
  user_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  staff_id  uuid NOT NULL REFERENCES staff_users(id) ON DELETE RESTRICT,
  result    text NOT NULL CHECK (result IN ('ok', 'wrong', 'locked', 'not_set')),
  at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_pin_checks_user ON support_pin_checks (user_id, at DESC);
CREATE TRIGGER support_pin_checks_append_only BEFORE UPDATE OR DELETE ON support_pin_checks FOR EACH ROW EXECUTE FUNCTION staff_append_only();

/* ---------------- tickets and chat ---------------- */
CREATE SEQUENCE ticket_number_seq START 100001;
CREATE TABLE tickets (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number       bigint NOT NULL UNIQUE DEFAULT nextval('ticket_number_seq'),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  channel      text NOT NULL CHECK (channel IN ('ticket', 'chat')),
  category     text NOT NULL CHECK (category IN ('account', 'deposit', 'withdrawal', 'verification', 'trading', 'copy', 'partner', 'other')),
  subject_sealed text NOT NULL CHECK (subject_sealed ~ '^k[0-9]+:' AND length(subject_sealed) <= 1000),
  -- waiting_support: the customer wrote last; waiting_customer: staff answered.
  status       text NOT NULL DEFAULT 'waiting_support' CHECK (status IN ('waiting_support', 'waiting_customer', 'closed')),
  assigned_to  uuid REFERENCES staff_users(id) ON DELETE RESTRICT,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  closed_at    timestamptz,
  closed_by    text CHECK (closed_by IN ('customer', 'staff')),
  CHECK ((status = 'closed') = (closed_at IS NOT NULL)),
  CHECK ((status = 'closed') = (closed_by IS NOT NULL))
);
CREATE INDEX tickets_user ON tickets (user_id, updated_at DESC);
CREATE INDEX tickets_queue ON tickets (status, updated_at) WHERE status <> 'closed';
CREATE UNIQUE INDEX tickets_one_open_chat ON tickets (user_id) WHERE channel = 'chat' AND status <> 'closed';

CREATE FUNCTION ticket_update_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'closed' THEN
    RAISE EXCEPTION 'a closed ticket stays closed' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.user_id <> OLD.user_id OR NEW.number <> OLD.number OR NEW.channel <> OLD.channel OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'ticket owner, number and channel cannot change' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ticket_update_check BEFORE UPDATE ON tickets FOR EACH ROW EXECUTE FUNCTION ticket_update_check();
CREATE TRIGGER tickets_no_delete BEFORE DELETE ON tickets FOR EACH ROW EXECUTE FUNCTION staff_append_only();

CREATE TABLE ticket_messages (
  id          bigserial PRIMARY KEY,
  ticket_id   uuid NOT NULL REFERENCES tickets(id) ON DELETE RESTRICT,
  author      text NOT NULL CHECK (author IN ('customer', 'staff', 'system')),
  staff_id    uuid REFERENCES staff_users(id) ON DELETE RESTRICT,
  -- Staff-only note, never shown to the customer.
  internal    boolean NOT NULL DEFAULT false,
  body_sealed text NOT NULL CHECK (body_sealed ~ '^k[0-9]+:' AND length(body_sealed) <= 20000),
  created_at  timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((author = 'staff') = (staff_id IS NOT NULL)),
  CHECK (NOT internal OR author = 'staff')
);
CREATE INDEX ticket_messages_ticket ON ticket_messages (ticket_id, id);
CREATE FUNCTION ticket_message_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM tickets WHERE id = NEW.ticket_id AND status = 'closed') THEN
    RAISE EXCEPTION 'a closed ticket takes no new messages' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ticket_message_check BEFORE INSERT ON ticket_messages FOR EACH ROW EXECUTE FUNCTION ticket_message_check();
CREATE TRIGGER ticket_messages_append_only BEFORE UPDATE OR DELETE ON ticket_messages FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER ticket_messages_no_truncate BEFORE TRUNCATE ON ticket_messages EXECUTE FUNCTION staff_append_only();

/* ---------------- referral codes, partners, referrals ---------------- */
-- Every customer's own invite code (shown on the Invite page). One code per customer, never reused.
CREATE TABLE referral_codes (
  code        text PRIMARY KEY CHECK (code ~ '^[A-Z0-9]{8}$'),
  user_id     uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER referral_codes_append_only BEFORE UPDATE OR DELETE ON referral_codes FOR EACH ROW EXECUTE FUNCTION staff_append_only();

-- Partners (introducing brokers). Staff approve; the commission rate is set on approval.
CREATE TABLE partners (
  user_id          uuid PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT,
  status           text NOT NULL DEFAULT 'applied' CHECK (status IN ('applied', 'active', 'rejected', 'suspended')),
  website          text NOT NULL CHECK (length(website) BETWEEN 4 AND 200),
  plan             text NOT NULL CHECK (length(plan) BETWEEN 10 AND 600),
  -- USD cents per 1.00 lot traded by the partner's clients on real accounts (0–20 USD).
  rate_minor_per_lot bigint CHECK (rate_minor_per_lot IS NULL OR rate_minor_per_lot BETWEEN 0 AND 2000),
  applied_at       timestamptz NOT NULL DEFAULT now(),
  decided_at       timestamptz,
  decided_by       uuid REFERENCES staff_users(id) ON DELETE RESTRICT,
  reason           text CHECK (reason IS NULL OR length(reason) <= 300),
  CHECK ((status = 'applied') = (decided_at IS NULL)),
  CHECK (status <> 'active' OR rate_minor_per_lot IS NOT NULL)
);
CREATE FUNCTION partner_update_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT ((OLD.status = NEW.status AND OLD.status = 'applied')
       OR (OLD.status = 'applied' AND NEW.status IN ('active', 'rejected'))
       OR (OLD.status = 'active' AND NEW.status = 'suspended')
       OR (OLD.status = 'suspended' AND NEW.status = 'active')) THEN
    RAISE EXCEPTION 'partner status cannot go from % to %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> 'applied' AND NEW.decided_by IS NULL THEN
    RAISE EXCEPTION 'a partner decision needs a staff member' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER partner_update_check BEFORE UPDATE ON partners FOR EACH ROW EXECUTE FUNCTION partner_update_check();
CREATE TRIGGER partners_no_delete BEFORE DELETE ON partners FOR EACH ROW EXECUTE FUNCTION staff_append_only();

-- Who invited whom. kind 'friend' = one-time reward; kind 'partner' = the partner earns commission per lot.
CREATE TABLE referrals (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  referred_id   uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
  referrer_id   uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  kind          text NOT NULL CHECK (kind IN ('friend', 'partner')),
  -- friend:  waiting → held (qualified; release date set) → paid
  --          waiting/held → blocked (self-referral) | review (staff decide) | cancelled
  --          review → held | blocked
  -- partner: active → blocked | review; review → active | blocked
  status        text NOT NULL CHECK (status IN ('waiting', 'held', 'paid', 'blocked', 'review', 'cancelled', 'active')),
  reason        text CHECK (reason IS NULL OR reason IN ('same_device', 'same_payment', 'same_identity', 'same_network', 'limit', 'staff', 'account_closed')),
  reward_minor  bigint CHECK (reward_minor IS NULL OR reward_minor BETWEEN 1 AND 100000),
  currency      char(3) CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  qualified_at  timestamptz,
  release_at    timestamptz,
  paid_at       timestamptz,
  decided_by    uuid REFERENCES staff_users(id) ON DELETE RESTRICT,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (referred_id <> referrer_id),
  CHECK ((kind = 'partner' AND status IN ('active', 'blocked', 'review'))
      OR (kind = 'friend' AND status IN ('waiting', 'held', 'paid', 'blocked', 'review', 'cancelled'))),
  CHECK (status NOT IN ('held', 'paid') OR (reward_minor IS NOT NULL AND currency IS NOT NULL AND qualified_at IS NOT NULL AND release_at IS NOT NULL)),
  CHECK (release_at IS NULL OR release_at >= qualified_at + interval '30 days'),
  CHECK ((status = 'paid') = (paid_at IS NOT NULL)),
  CHECK (paid_at IS NULL OR paid_at >= release_at),
  CHECK (status NOT IN ('blocked', 'review', 'cancelled') OR reason IS NOT NULL)
);
CREATE INDEX referrals_referrer ON referrals (referrer_id, created_at DESC);
CREATE INDEX referrals_due ON referrals (release_at) WHERE status = 'held';

CREATE FUNCTION referral_update_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.referred_id <> OLD.referred_id OR NEW.referrer_id <> OLD.referrer_id OR NEW.kind <> OLD.kind OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'who invited whom cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status IN ('held', 'paid') AND (NEW.reward_minor IS DISTINCT FROM OLD.reward_minor OR NEW.currency IS DISTINCT FROM OLD.currency
      OR NEW.qualified_at IS DISTINCT FROM OLD.qualified_at OR NEW.release_at IS DISTINCT FROM OLD.release_at) THEN
    RAISE EXCEPTION 'reward terms are fixed once held' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status <> NEW.status AND NOT (
       (OLD.status = 'waiting' AND NEW.status IN ('held', 'blocked', 'review', 'cancelled'))
    OR (OLD.status = 'held' AND NEW.status IN ('paid', 'blocked', 'review', 'cancelled'))
    OR (OLD.status = 'review' AND NEW.status IN ('held', 'blocked', 'active'))
    OR (OLD.status = 'active' AND NEW.status IN ('blocked', 'review'))) THEN
    RAISE EXCEPTION 'referral status cannot go from % to %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'paid' AND OLD.status <> 'paid' AND NEW.release_at > now() THEN
    RAISE EXCEPTION 'a reward is paid only after its 30-day hold' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'review' AND NEW.status <> 'review' AND NEW.decided_by IS NULL THEN
    RAISE EXCEPTION 'a reviewed referral needs a staff decision' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER referral_update_check BEFORE UPDATE ON referrals FOR EACH ROW EXECUTE FUNCTION referral_update_check();
CREATE TRIGGER referrals_no_delete BEFORE DELETE ON referrals FOR EACH ROW EXECUTE FUNCTION staff_append_only();

-- Self-referral evidence: which signal matched and when. No device ids, card numbers or addresses here.
CREATE TABLE referral_signals (
  referral_id  uuid NOT NULL REFERENCES referrals(id) ON DELETE RESTRICT,
  signal       text NOT NULL CHECK (signal IN ('same_device', 'same_payment', 'same_identity', 'same_network')),
  found_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (referral_id, signal)
);
CREATE TRIGGER referral_signals_append_only BEFORE UPDATE OR DELETE ON referral_signals FOR EACH ROW EXECUTE FUNCTION staff_append_only();

-- Partner commission: one row per client deal (a deal earns commission once).
CREATE TABLE partner_commissions (
  deal_id           bigint PRIMARY KEY REFERENCES trade_deals(id) ON DELETE RESTRICT,
  partner_id        uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  client_id         uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  volume_centilots  integer NOT NULL CHECK (volume_centilots BETWEEN 1 AND 100000),
  amount_minor      bigint NOT NULL CHECK (amount_minor BETWEEN 0 AND 2000000),
  currency          char(3) NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
  status            text NOT NULL DEFAULT 'held' CHECK (status IN ('held', 'paid', 'blocked')),
  release_at        timestamptz NOT NULL,
  paid_at           timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (partner_id <> client_id),
  CHECK ((status = 'paid') = (paid_at IS NOT NULL)),
  CHECK (release_at >= created_at + interval '30 days' - interval '1 minute')
);
CREATE INDEX partner_commissions_partner ON partner_commissions (partner_id, status, release_at);
CREATE FUNCTION partner_commission_update_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.deal_id <> OLD.deal_id OR NEW.partner_id <> OLD.partner_id OR NEW.client_id <> OLD.client_id OR NEW.amount_minor <> OLD.amount_minor
     OR NEW.volume_centilots <> OLD.volume_centilots OR NEW.release_at <> OLD.release_at THEN
    RAISE EXCEPTION 'commission terms cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status <> 'held' AND NEW.status <> OLD.status THEN
    RAISE EXCEPTION 'paid or blocked commission is final' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'paid' AND OLD.status = 'held' AND NEW.release_at > now() THEN
    RAISE EXCEPTION 'commission is paid only after its 30-day hold' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER partner_commission_update_check BEFORE UPDATE ON partner_commissions FOR EACH ROW EXECUTE FUNCTION partner_commission_update_check();
CREATE TRIGGER partner_commissions_no_delete BEFORE DELETE ON partner_commissions FOR EACH ROW EXECUTE FUNCTION staff_append_only();
CREATE TRIGGER partner_commissions_no_truncate BEFORE TRUNCATE ON partner_commissions EXECUTE FUNCTION staff_append_only();
