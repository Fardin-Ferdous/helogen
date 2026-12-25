import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { t } from '@helogen/ui';
import { currentLocale } from '@/lib/session';
import { lookFlags } from '@/lib/look';
import { siteHome, siteContact } from '@/lib/site-config';
import { Home } from './home';
import { HomeStory } from './story';

export async function generateMetadata(): Promise<Metadata> {
  const locale = await currentLocale();
  return { title: { absolute: `${t(locale, 'brand.site')} — ${t(locale, 'home.hero.over')}` }, description: t(locale, 'home.hero.lead') };
}

// /home always shows the public home page, also to signed-in clients ("/" sends them to their accounts).
// It shows only public text; nothing here reads or depends on the session.
export default async function HomePage() {
  const look = lookFlags();
  if (!look.isOn('site.home_page')) redirect('/login');
  const locale = await currentLocale(), coins = look.isOn('fx.coin_drift');
  return look.isOn('home.story') ? <HomeStory locale={locale} coins={coins} smooth={look.isOn('home.smooth_scroll')} sections={await siteHome()} contact={await siteContact()} /> : <Home locale={locale} coins={coins} />;
}
