// The notice a public demo always shows (DEMO_SITE=true). It uses the normal announcement bar and always comes first.
import type { Announcement } from '@helogen/content';
export const DEMO_NOTICE: Announcement = {
  id: 'demosite', on: true, audience: 'client', tone: 'pending',
  text: { en: 'Demo site. Practice trading only: no real deposits, withdrawals or real-money trading. Do not upload ID documents.' },
};
export const withDemoNotice = (list: Announcement[], demo: boolean): Announcement[] => (demo ? [DEMO_NOTICE, ...list] : list);
