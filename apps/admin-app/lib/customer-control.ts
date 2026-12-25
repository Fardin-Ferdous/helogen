/**
 * Customer controls (owner, 2026-12-15): what the staff panel may ask to do to one customer, wired to the packages that
 * own each part (identity: sign-in; accounts: trading accounts; social: copy strategies). Used only through the
 * approval engine: check() runs when someone asks, apply() only after an admin approved (or an admin asked).
 * Who may ask for which action is in @helogen/staff (CUSTOMER_ACTIONS). No database access of its own and no
 * server-only import, so the tests use it exactly as the app does.
 */
import type { CustomerSecurity } from '@helogen/identity';
import type { AccountsService } from '@helogen/accounts';
import type { SocialRepo } from '@helogen/social';
import type { CustomerAction, CustomerOps } from '@helogen/staff';

/** Button and list names (verb + noun). */
export const CUSTOMER_ACTION_LABEL: Record<CustomerAction, string> = {
  lock: 'Lock sign-in',
  unlock: 'Unlock sign-in',
  sign_out: 'Sign out everywhere',
  reset_two_step: 'Turn off 2-step sign-in',
  leverage: 'Change leverage',
  archive_account: 'Archive account',
  reinstate_account: 'Reinstate account',
  close_strategy: 'Close copy strategy',
};

const short = (id: string) => `${id.slice(0, 8)}…`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export interface CustomerControlDeps {
  security: Pick<CustomerSecurity, 'state' | 'lock' | 'unlock' | 'signOut' | 'resetTwoStep'>;
  accounts: Pick<AccountsService, 'staffView' | 'staffSetLeverage' | 'staffArchive' | 'staffReinstate'>;
  social: Pick<SocialRepo, 'strategy' | 'closeStrategy'>;
}

export function customerControlOps(d: CustomerControlDeps): CustomerOps {
  const account = async (customerId: string, accountId: string | undefined) => (accountId ? d.accounts.staffView(customerId, accountId) : null);
  const strategy = async (customerId: string, strategyId: string | undefined) => {
    const s = strategyId ? await d.social.strategy(strategyId) : null;
    return s && s.userId === customerId ? s : null; // a strategy of another customer is "not found"
  };
  return {
    async check(action, t) {
      const who = `customer ${short(t.customerId)}`;
      const state = await d.security.state(t.customerId);
      if (!state) return 'Customer not found.';
      switch (action) {
        case 'lock':
          if (state.status === 'locked') return 'This customer is locked already.';
          if (state.status !== 'active') return 'This account is closed.';
          return { summary: `Lock sign-in of ${who} and end ${plural(state.sessions, 'session')} now` };
        case 'unlock':
          if (state.status === 'active') return 'This customer is not locked.';
          if (state.status !== 'locked') return 'A closed account cannot be opened again here.';
          return { summary: `Unlock sign-in of ${who}` };
        case 'sign_out':
          if (!state.sessions) return 'This customer is not signed in anywhere.';
          return { summary: `Sign ${who} out everywhere (${plural(state.sessions, 'session')})` };
        case 'reset_two_step':
          if (!state.twoStep) return 'This customer has no 2-step sign-in.';
          return { summary: `Turn off 2-step sign-in of ${who} (lost phone). Withdrawals pause for 24 hours` };
        case 'leverage': case 'archive_account': case 'reinstate_account': {
          const a = await account(t.customerId, t.accountId);
          if (!a) return 'Account not found.';
          const name = `${a.kind} account #${a.number}`;
          if (action === 'reinstate_account') return a.status === 'archived' ? { summary: `Reinstate ${name} of ${who}` } : 'This account is active already.';
          if (a.status !== 'active') return 'This account is archived. Reinstate it first.';
          if (action === 'archive_account') return a.archiveBlocked ?? { summary: `Archive ${name} of ${who}` };
          if (t.leverage === a.leverage) return `The leverage is 1:${a.leverage} already.`;
          if (!t.leverage || !a.leverageOptions.includes(t.leverage)) return 'Choose a leverage from the list.';
          return { summary: `Change leverage of ${name} (${who}) from 1:${a.leverage} to 1:${t.leverage}` };
        }
        case 'close_strategy': {
          const s = await strategy(t.customerId, t.strategyId);
          if (!s) return 'Strategy not found.';
          if (s.status !== 'active') return 'This strategy is closed already.';
          return { summary: `Close copy strategy "${s.name}" of ${who}. ${plural(s.investors, 'investor')} get their money back` };
        }
      }
    },

    async apply(action, t, requestId) {
      switch (action) {
        case 'lock': {
          const r = await d.security.lock(t.customerId);
          return { done: r.result === 'locked' || r.result === 'already', result: r.result, sessionsEnded: r.sessionsEnded };
        }
        case 'unlock': {
          const r = await d.security.unlock(t.customerId);
          return { done: r.result === 'active' || r.result === 'already', result: r.result };
        }
        case 'sign_out': {
          const r = await d.security.signOut(t.customerId);
          return { done: r.result === 'done', sessionsEnded: r.sessionsEnded };
        }
        case 'reset_two_step': {
          const r = await d.security.resetTwoStep(t.customerId, requestId);
          return { done: r.result === 'done', authenticator: r.authenticator, passkeys: r.passkeys, sessionsEnded: r.sessionsEnded };
        }
        case 'leverage': {
          const r = await d.accounts.staffSetLeverage(t.customerId, t.accountId, t.leverage, requestId);
          return r.ok ? { done: true, changed: r.changed, from: r.from, to: r.to } : { done: false, reason: r.message };
        }
        case 'archive_account': {
          const r = await d.accounts.staffArchive(t.customerId, t.accountId, requestId);
          return r.ok ? { done: true, changed: r.changed } : { done: false, reason: r.message };
        }
        case 'reinstate_account': {
          const r = await d.accounts.staffReinstate(t.customerId, t.accountId, requestId);
          return r.ok ? { done: true, changed: r.changed } : { done: false, reason: r.message };
        }
        case 'close_strategy': {
          const s = await strategy(t.customerId, t.strategyId);
          if (!s) return { done: false, reason: 'Strategy not found.' };
          const changed = s.status === 'active' && (await d.social.closeStrategy(s.userId, s.id));
          // The copy engine stops every copy of a closed strategy and pays the investors back on its next run.
          return { done: true, changed, investors: s.investors };
        }
      }
    },
  };
}
