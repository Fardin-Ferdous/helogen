import type { Metadata } from 'next';
import { t } from '@helogen/ui';
import { currentLocale } from '@/lib/session';
import { CURRENCY_NAMES } from '@helogen/accounts';
import { accounts, requireActor } from '@/lib/accounts';
import { realOnly } from '@/lib/look';
import { Wizard, type WizardType } from './wizard';
import '../accounts.css';

export const metadata: Metadata = { title: 'Open an account' };

export default async function NewAccountPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireActor();
  const locale = await currentLocale();
  // Real-only dashboard (flag dashboard.real_only): real accounts only, no Real/Demo choice.
  // Otherwise ?kind=demo starts the wizard on Demo (from the Demo tab). Only the two known values count.
  const only = realOnly();
  const startKind = !only && (await searchParams).kind === 'demo' ? 'demo' : 'real';
  // Only plain data goes to the browser: the type list from the database (Admin CMS → Account types).
  const types: WizardType[] = (await (await accounts()).types()).map((ty) => ({
    id: ty.id, name: ty.name, summary: ty.summary, group: ty.group, recommended: Boolean(ty.recommended), spreadFromPips: ty.spreadFromPips,
    commissionPerLotCents: ty.commissionPerLotCents, commissionFrom: Boolean(ty.commissionFrom), minDepositCents: ty.minDepositCents, maxLeverage: ty.maxLeverage,
    leverageOptions: [...ty.leverageOptions], platforms: [...ty.platforms], currencies: [...ty.currencies], kinds: ty.kinds ? [...ty.kinds] : undefined,
  }));
  return (
    <div className="page">
      <header className="page__head">
        <a className="link small" href="/accounts">← {t(locale, 'acc.back')}</a>
        <h1>{t(locale, only ? 'acc.nw.titleReal' : 'acc.wiz.title')}</h1>
      </header>
      <Wizard types={only ? types.filter((ty) => !ty.kinds || ty.kinds.includes('real')) : types} currencyNames={CURRENCY_NAMES} startKind={startKind} realOnly={only} />
    </div>
  );
}
