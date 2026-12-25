import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { t } from '@helogen/ui';
import { currentUser, currentLocale } from '@/lib/session';
import { lookFlags, homePath } from '@/lib/look';
import { siteHome, siteContact } from '@/lib/site-config';
import { Home } from './home/home';
import { HomeStory } from './home/story';

export async function generateMetadata(): Promise<Metadata> {
  const locale = await currentLocale();
  return { title: { absolute: `${t(locale, 'brand.site')} — ${t(locale, 'home.hero.over')}` }, description: t(locale, 'home.hero.lead') };
}

// Signed-in clients go straight to their accounts. Visitors see the home page (flag site.home_page; off = Open an account).
export default async function Page() {
  if (await currentUser()) redirect(homePath());
  if (!lookFlags().isOn('site.home_page')) redirect('/signup');
  const look = lookFlags(), locale = await currentLocale(), coins = look.isOn('fx.coin_drift');
  return look.isOn('home.story') ? <HomeStory locale={locale} coins={coins} smooth={look.isOn('home.smooth_scroll')} live={look.isOn('home.live_markets')} sections={await siteHome()} contact={await siteContact()} /> : <Home locale={locale} coins={coins} />;
}
