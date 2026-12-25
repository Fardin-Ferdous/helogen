import type { Metadata } from 'next';
import { t, Card, Banner } from '@helogen/ui';
import { requireUser, currentLocale } from '@/lib/session';
import { kyc } from '@/lib/kyc';
import { env } from '@/lib/env';
import { PhoneForms } from '../forms';

export const metadata: Metadata = { title: 'Phone number' };

export default async function PhonePage() {
  const { user } = await requireUser();
  const locale = await currentLocale();
  const k = await kyc();
  const st = k ? await k.kyc.status(user.id) : null;
  const phone = k ? await k.kyc.phoneOnFile(user.id) : null;
  return (
    <div className="page">
      <a className="link small back-link" href="/verification">← {t(locale, 'kyc.back')}</a>
      <header className="page__head"><h1>{t(locale, 'kyc.step.phone')}</h1><p>{t(locale, 'kyc.phone.lead')}</p></header>
      {!k ? <Banner tone="error" title={t(locale, 'kyc.needDb')} /> : (
        <Card><PhoneForms current={phone} verified={st?.steps.phone === 'done'} devNote={env.NODE_ENV !== 'production'} /></Card>
      )}
    </div>
  );
}
