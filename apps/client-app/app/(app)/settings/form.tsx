'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useUI, SelectField, Button, Banner, LOCALES, type Locale } from '@helogen/ui';
import { setPrefAction } from '../../prefs-actions';

// Language and trading terminal (one dark theme only, owner 2026-12-08). The server action accepts only known values (prefs-actions.ts).
export function SettingsForm({ locale, terminal }: { locale: Locale; terminal: 'ask' | 'web' | 'desktop' }) {
  const { t } = useUI();
  const router = useRouter();
  const [lang, setLang] = useState<string>(locale);
  const [term, setTerm] = useState<string>(terminal);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  return (
    <form
      className="stack"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true); setSaved(false);
        await setPrefAction('locale', lang);
        await setPrefAction('terminal', term);
        setBusy(false); setSaved(true);
        router.refresh();
      }}
    >
      <div className="grid-2">
        <SelectField label={t('set.lang')} value={lang} onChange={(e) => setLang(e.target.value)}
          options={Object.entries(LOCALES).map(([v, l]) => ({ value: v, label: l.label }))} />
        <SelectField label={t('set.terminal')} value={term} onChange={(e) => setTerm(e.target.value)}
          options={[{ value: 'ask', label: t('set.terminal.ask') }, { value: 'web', label: t('set.terminal.web') }, { value: 'desktop', label: t('set.terminal.desktop') }]} />
      </div>
      {saved ? <Banner tone="success" title={t('set.saved')} /> : null}
      <div><Button type="submit" loading={busy}>{t('set.save')}</Button></div>
    </form>
  );
}
