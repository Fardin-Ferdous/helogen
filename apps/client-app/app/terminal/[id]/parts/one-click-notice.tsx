'use client';
// Order-form mode notices (owner, 2026-12-14): shown before One-click trading or the Risk calculator is switched on.
// The customer must agree to how orders are then sent. Cancel keeps the form they had. The text scrolls when long.
import { useState } from 'react';
import { useUI, type MessageKey } from '@helogen/ui';
import { Modal } from './modal';

export type NoticeKind = 'oneClick' | 'risk';
const TEXT: Record<NoticeKind, { title: MessageKey; paras: MessageKey[][]; how?: MessageKey; steps?: MessageKey[] }> = {
  oneClick: { title: 'tm.oneClick.title', paras: [['tm.oneClick.text1'], ['tm.oneClick.text2', 'tm.oneClick.text3', 'tm.oneClick.text4', 'tm.oneClick.text5']] },
  risk: {
    title: 'tm.riskMode.title',
    paras: [['tm.riskMode.text1'], ['tm.riskMode.text2'], ['tm.riskMode.text3', 'tm.riskMode.text4'], ['tm.oneClick.text4', 'tm.oneClick.text5']],
    how: 'tm.riskMode.how', steps: ['tm.riskMode.step1', 'tm.riskMode.step2', 'tm.riskMode.step3', 'tm.riskMode.step4'],
  },
};

export function FormNotice({ kind, onCancel, onProceed }: { kind: NoticeKind; onCancel: () => void; onProceed: (never: boolean) => void }) {
  const { t } = useUI();
  const [never, setNever] = useState(false);
  const x = TEXT[kind];
  return (
    <Modal title={t(x.title)} onClose={onCancel} className="tm-oneclick">
      <div className="tm-oneclick__body" tabIndex={0}>
        {x.paras.map((keys) => <p key={keys[0]} className="tm-oneclick__text">{keys.map((k) => t(k)).join(' ')}</p>)}
        {x.how ? <p className="tm-oneclick__text">{t(x.how)}</p> : null}
        {x.steps ? <ul className="tm-oneclick__steps">{x.steps.map((k) => <li key={k}>{t(k)}</li>)}</ul> : null}
        <label className="tm-oneclick__never">
          <input type="checkbox" checked={never} onChange={(e) => setNever(e.target.checked)} />
          <span>{t('tm.oneClick.never')}</span>
        </label>
      </div>
      <div className="tm-oneclick__acts">
        <button type="button" className="tm-btn tm-btn--ghost" onClick={onCancel}>{t('ht.cancel')}</button>
        <button type="button" className="tm-btn tm-btn--accent" onClick={() => onProceed(never)}>{t('tm.oneClick.proceed')}</button>
      </div>
    </Modal>
  );
}
