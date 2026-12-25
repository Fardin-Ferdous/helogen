'use client';
import { useRouter } from 'next/navigation';
import { useUI, LOCALES } from '@helogen/ui';
import { setPrefAction } from '../prefs-actions';

export function LangSwitch() {
  const { locale } = useUI();
  const router = useRouter();
  const next = locale === 'en' ? 'bn' : 'en';
  return (
    <button type="button" className="link small linkbtn" lang={next} onClick={async () => { await setPrefAction('locale', next); router.refresh(); }}>
      {LOCALES[next].label}
    </button>
  );
}
