import type { Metadata } from 'next';
import { t, Card, Banner } from '@helogen/ui';
import { KYC_CONFIG } from '@helogen/kyc';
import { requireUser, currentLocale } from '@/lib/session';
import { kyc } from '@/lib/kyc';
import { ProfileForm } from '../forms';
import { countryOptions } from '../shared';

export const metadata: Metadata = { title: 'Profile' };

export default async function ProfilePage() {
  const { user } = await requireUser();
  const locale = await currentLocale();
  const k = await kyc();
  const profile = k ? await k.kyc.profile(user.id) : null;
  const st = k ? await k.kyc.status(user.id) : null;
  return (
    <div className="page">
      <a className="link small back-link" href="/verification">← {t(locale, 'kyc.back')}</a>
      <header className="page__head"><h1>{t(locale, 'kyc.step.profile')}</h1><p>{t(locale, 'kyc.profile.lead')}</p></header>
      {!k ? <Banner tone="error" title={t(locale, 'kyc.needDb')} /> : (
        <Card>
          <ProfileForm initial={profile as Record<string, string> | null} locked={st?.steps.identity === 'done'}
            options={{ countries: countryOptions(locale), economic: KYC_CONFIG.ECONOMIC }} />
        </Card>
      )}
    </div>
  );
}
