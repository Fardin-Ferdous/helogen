'use client';
// Open-account flow (owner, 2026-12-08): 1) choose the account type from two groups, 2) set up the account (real or
// demo, currency, starting balance, nickname, max leverage, platform, trading password) with the type's summary on
// the side. The browser only helps: the server checks every choice again (type, kind, currency, leverage range,
// platform, password rules) and hashes the trading password.
import { useActionState, useEffect, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { Button, TextField, SelectField, Banner, Card, Money, useUI } from '@helogen/ui';
import { openAccountAction, type AccState } from '../actions';

export type WizardPlatform = 'helogen' | 'mt5';
export interface WizardType {
  id: string; name: string; summary: string; group: 'standard' | 'professional'; recommended: boolean;
  spreadFromPips: string; commissionPerLotCents: number; commissionFrom: boolean; minDepositCents: number;
  maxLeverage: number; leverageOptions: number[]; platforms: WizardPlatform[]; currencies: string[]; kinds?: ('real' | 'demo')[];
}

/** Same rules as the server (tradingPasswordOk); shown live while typing. */
export function passwordChecks(pw: string) {
  return {
    len: pw.length >= 8 && pw.length <= 15 && /^[\x21-\x7E]*$/.test(pw),
    case: /[a-z]/.test(pw) && /[A-Z]/.test(pw),
    num: /\d/.test(pw),
    special: /[^A-Za-z0-9]/.test(pw),
  };
}

function Submit({ children }: { children: string }) {
  const { pending } = useFormStatus();
  return <Button type="submit" size="lg" loading={pending}>{children}</Button>;
}

export function Wizard({ types, currencyNames, startKind = 'real', realOnly = false }: { types: WizardType[]; currencyNames: Record<string, string>; startKind?: 'real' | 'demo'; realOnly?: boolean }) {
  const { t } = useUI();
  const [step, setStep] = useState<1 | 2>(1);
  const [kind, setKind] = useState<'real' | 'demo'>(startKind);
  const [typeId, setTypeId] = useState<string>(types.find((ty) => ty.recommended)?.id ?? types[0]!.id);
  const [state, action] = useActionState(openAccountAction, {} as AccState);
  const type = types.find((ty) => ty.id === typeId) ?? types[0]!;
  const demoAllowed = !type.kinds || type.kinds.includes('demo');
  const realAllowed = !type.kinds || type.kinds.includes('real');
  const v = state.values ?? {};
  const [levChoice, setLevChoice] = useState<string>(v.leverage || String(type.maxLeverage));
  const [custom, setCustom] = useState('');
  const [platform, setPlatform] = useState<WizardPlatform>((v.platform as WizardPlatform) || type.platforms[0]!);
  const [pw, setPw] = useState('');
  const [showPw, setShowPw] = useState(false);
  const checks = passwordChecks(pw);
  useEffect(() => { if (state.ok || state.message) window.scrollTo({ top: 0 }); }, [state]);
  // A type that is real-only (Standard Cent) switches the toggle to Real.
  useEffect(() => { if (!demoAllowed && kind === 'demo') setKind('real'); if (!realAllowed && kind === 'real') setKind('demo'); }, [demoAllowed, realAllowed, kind]);

  const money = (cents: number) => `${(cents / 100).toFixed(cents % 100 ? 2 : 0)} USD`;
  const commissionText = (ty: WizardType) => !ty.commissionPerLotCents ? t('acc.nw.noCommission')
    : t(ty.commissionFrom ? 'acc.nw.from' : 'acc.nw.upTo', { amount: `${(ty.commissionPerLotCents / 100).toFixed(2)} USD` });
  const levText = (ty: WizardType) => `1:${ty.maxLeverage}`;

  if (state.ok && state.number) {
    return (
      <Card hero title={t('acc.wiz.done')}>
        <div className="stack">
          <p className="big-number num">#{state.number}</p>
          <p>{t('acc.wiz.doneText')}</p>
          <div className="row">
            {/* Owner, 2026-12-13: only "Back to accounts" after opening an account (no Manage button). */}
            <a className="h-btn h-btn--primary h-btn--md" href="/accounts">{t('acc.back')}</a>
          </div>
        </div>
      </Card>
    );
  }

  if (step === 1) {
    return (
      <div className="nacc">
        {(['standard', 'professional'] as const).map((g) => (
          <fieldset key={g} className="nacc__group">
            <div className="nacc__head" aria-hidden="true">
              <span className="nacc__gtitle">{t(g === 'standard' ? 'acc.nw.groupStandard' : 'acc.nw.groupPro')}</span>
              <span>{t('acc.nw.minDeposit')}</span><span>{t('acc.nw.minSpread')}</span><span>{t('acc.nw.maxLev')}</span><span>{t('acc.nw.commission')}</span>
            </div>
            <legend className="h-sr">{t(g === 'standard' ? 'acc.nw.groupStandard' : 'acc.nw.groupPro')}</legend>
            {types.filter((ty) => ty.group === g).map((ty) => (
              <label key={ty.id} className={`nacc__row${type.id === ty.id ? ' nacc__row--on' : ''}`}>
                <input type="radio" name="type-pick" value={ty.id} checked={type.id === ty.id} onChange={() => setTypeId(ty.id)} />
                <span className="nacc__name">
                  <strong>{ty.name}{ty.recommended ? <span className="nacc__badge">{t('acc.nw.recommended')}</span> : null}</strong>
                  <span>{ty.summary}</span>
                </span>
                <span className="nacc__cell" data-label={t('acc.nw.minDeposit')}>{money(ty.minDepositCents)}</span>
                <span className="nacc__cell" data-label={t('acc.nw.minSpread')}>{t('acc.nw.pips', { n: ty.spreadFromPips })}</span>
                <span className="nacc__cell" data-label={t('acc.nw.maxLev')}>{levText(ty)}</span>
                <span className="nacc__cell" data-label={t('acc.nw.commission')}>{commissionText(ty)}</span>
              </label>
            ))}
          </fieldset>
        ))}
        <div className="row">
          <a className="h-btn h-btn--secondary h-btn--lg" href="/accounts">{t('acc.nw.cancel')}</a>
          <Button size="lg" onClick={() => { setLevChoice(String(type.maxLeverage)); setPlatform(type.platforms[0]!); setStep(2); window.scrollTo({ top: 0 }); }}>{t('acc.nw.continue')}</Button>
        </div>
      </div>
    );
  }

  const leverage = levChoice === 'custom' ? custom : levChoice;
  const platText: Record<WizardPlatform, string> = { helogen: t('acc.nw.plat.helogenText'), mt5: t('acc.nw.plat.mt5Text') };
  return (
    <div className="nacc-setup">
      <form action={action} className="stack nacc-setup__form" noValidate key={JSON.stringify(state.values ?? {}) + (state.message ?? '')}>
        <h2 className="nacc-setup__title">{t('acc.nw.setup')}</h2>
        {state.message ? <Banner tone="error" title={state.message} /> : null}
        <input type="hidden" name="kind" value={kind} />
        <input type="hidden" name="typeId" value={type.id} />
        <input type="hidden" name="leverage" value={leverage} />
        <input type="hidden" name="platform" value={platform} />
        {realOnly ? null : <div className="seg nacc-setup__kind" role="radiogroup" aria-label={t('acc.wiz.kind')}>
          {(['real', 'demo'] as const).map((k) => {
            const off = k === 'demo' ? !demoAllowed : !realAllowed;
            return (
              <button key={k} type="button" role="radio" aria-checked={kind === k} disabled={off} className="seg__item" aria-current={kind === k ? 'true' : undefined} onClick={() => setKind(k)}>
                {kind === k ? '✓ ' : ''}{t(k === 'real' ? 'acc.nw.real' : 'acc.nw.demo')}
              </button>
            );
          })}
        </div>}
        {realOnly ? null : <p>{!demoAllowed ? t('acc.nw.centDemo') : t(kind === 'real' ? 'acc.nw.realText' : 'acc.nw.demoText')}</p>}
        <SelectField label={t('acc.currency')} name="currency" defaultValue={v.currency || type.currencies[0]} error={state.code === 'currency' ? state.message : undefined}
          options={type.currencies.map((c) => ({ value: c, label: `${c} - ${currencyNames[c] ?? c}` }))} />
        {kind === 'demo' ? (
          <TextField label={t('acc.demoAmount')} name="demoBalanceUnits" inputMode="numeric" defaultValue={v.demoBalanceUnits || '500'} maxLength={7} numeric error={state.code === 'demo' ? state.message : undefined} />
        ) : null}
        <TextField label={t('acc.nw.nickOpt')} name="nickname" maxLength={40} autoComplete="off" placeholder={t('acc.nw.nickPh')} defaultValue={v.nickname} error={state.code === 'nickname' ? state.message : undefined} />
        <SelectField label={t('acc.nw.maxLev')} hint={`${t('acc.nw.levInfo')} ${t('acc.nw.unlimitedInfo')}`} value={levChoice} onChange={(e) => setLevChoice(e.target.value)}
          error={state.code === 'leverage' ? state.message : undefined}
          options={[{ value: 'custom', label: t('acc.nw.custom') }, { value: 'unlimited', label: `${t('acc.nw.unlimited')} ⓘ`, disabled: true },
            ...[...type.leverageOptions].sort((a, b) => b - a).map((l) => ({ value: String(l), label: `1:${l}` }))]} />
        {levChoice === 'custom' ? (
          <TextField label={t('acc.nw.customLabel', { max: type.maxLeverage })} inputMode="numeric" maxLength={4} numeric value={custom} onChange={(e) => setCustom(e.target.value.replace(/\D/g, '').slice(0, 4))} />
        ) : null}
        <SelectField label={t('acc.platform')} hint={platText[platform]} value={platform} onChange={(e) => setPlatform(e.target.value as WizardPlatform)} error={state.code === 'platform' ? state.message : undefined}
          options={type.platforms.map((p) => ({ value: p, label: p === 'helogen' ? `${t('acc.nw.plat.helogen')} · ${t('acc.nw.recommended')}` : p.toUpperCase() }))} />
        <div className="nacc-pw">
          <TextField label={t('acc.tradingPw')} name="tradingPassword" type={showPw ? 'text' : 'password'} autoComplete="new-password" required maxLength={15}
            value={pw} onChange={(e) => setPw(e.target.value)} hint={t('acc.tradingPwNote')} error={state.code === 'password' ? state.message : undefined} />
          <button type="button" className="nacc-pw__eye" onClick={() => setShowPw((s) => !s)} aria-label={t(showPw ? 'acc.nw.hide' : 'acc.nw.show')} aria-pressed={showPw}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
              {showPw ? <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Zm10-3a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z" /> : <path d="M3 10c2.5 3 5.5 4.5 9 4.5s6.5-1.5 9-4.5M6 13l-1.5 2M12 14.5V17M18 13l1.5 2" />}
            </svg>
          </button>
          <ul className="nacc-pw__rules" aria-live="polite">
            {(['len', 'case', 'num', 'special'] as const).map((r) => (
              <li key={r} data-ok={checks[r] ? 'true' : 'false'}>{t(`acc.nw.pw.${r}`)}{r === 'len' ? <span className="nacc-pw__count num">{pw.length}</span> : null}</li>
            ))}
          </ul>
        </div>
        <div className="row">
          <Button variant="secondary" size="lg" onClick={() => setStep(1)}>{t('acc.wiz.back')}</Button>
          <Submit>{t(kind === 'real' ? 'acc.nw.createReal' : 'acc.nw.createDemo')}</Submit>
        </div>
      </form>
      <aside className="nacc-setup__side" aria-label={type.name}>
        <h3>{type.name}</h3>
        <dl>
          {kind === 'real' ? <div><dt>{t('acc.nw.minDeposit')}</dt><dd><Money minor={type.minDepositCents} currency="USD" /></dd></div> : null}
          <div><dt>{t('acc.nw.minSpread')}</dt><dd>{t('acc.nw.pips', { n: type.spreadFromPips })}</dd></div>
          <div><dt>{t('acc.nw.maxLev')}</dt><dd>{levText(type)}</dd></div>
          <div><dt>{t('acc.nw.commission')}</dt><dd>{commissionText(type)}</dd></div>
        </dl>
        <a className="link" href="/contract-specifications" target="_blank" rel="noopener">{t('acc.nw.specs')}</a>
      </aside>
    </div>
  );
}
