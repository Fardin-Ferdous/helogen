'use client';
// Indicators window (owner's brief 2026-12-14, reference screenshot): search; Personal (Favorites, My indicators =
// the customer's own Helogen Scripts) and Built-in (Popular, All technicals, and each category); a star on every
// row; "Create indicator" opens the script editor. Clicking a row adds it to the chart (the same study can be added
// twice with other settings). A script that does not compile is shown with its error and cannot be added.
// Also here: the settings window of one study (Inputs / Style / Visibility, Defaults, Cancel / Ok).
import { useMemo, useState } from 'react';
import { useUI, type MessageKey } from '@helogen/ui';
import { STUDY_DEFS, STUDY_CATS, SOURCES, STUDY_COLORS, STUDIES_MAX, studyDef, newStudy, inputOk, isStudy, studyTitle, type Study, type StudyCat, type StudyType } from '@/lib/terminal/studies';
import { compile, type SavedScript } from '@/lib/terminal/script';
import { Icon, I } from './icons';
import { Modal } from './modal';
import { Swatches } from './shape-bar';

type View = 'fav' | 'mine' | 'popular' | 'all' | StudyCat;
export const sdName = (id: StudyType) => `tm.sd.${id}` as MessageKey;

export function IndicatorsDialog({ builtIn, count, favs, onFavs, onAdd, scripts, onAddScript, onCreate, onClose }: {
  /** Built-in studies switched on by staff (off: only the customer's own scripts). */
  builtIn: boolean; count: number; favs: readonly StudyType[]; onFavs: (f: StudyType[]) => void; onAdd: (type: StudyType) => void;
  scripts: readonly SavedScript[]; onAddScript: ((s: SavedScript) => void) | null; onCreate: (() => void) | null; onClose: () => void;
}) {
  const { t } = useUI();
  const [view, setView] = useState<View>(builtIn ? 'popular' : 'mine');
  const [q, setQ] = useState('');
  const [added, setAdded] = useState<string | null>(null);
  const full = count >= STUDIES_MAX;
  const query = q.trim().toLowerCase().slice(0, 40);
  const rows = useMemo(() => {
    const all = STUDY_DEFS.map((d) => d.id as StudyType);
    const base = !builtIn ? [] : query ? all : view === 'fav' ? favs : view === 'popular' ? all.filter((id) => (studyDef(id) as { popular?: boolean }).popular) : view === 'all' ? all : view === 'mine' ? [] : all.filter((id) => studyDef(id).cat === view);
    const list = base.filter((id) => !query || t(sdName(id)).toLowerCase().includes(query) || studyDef(id).short.toLowerCase().includes(query));
    return [...list].sort((a, b) => t(sdName(a)).localeCompare(t(sdName(b))));
  }, [builtIn, view, favs, query, t]);
  const mine = useMemo(() => scripts.filter((s) => !query || s.name.toLowerCase().includes(query)).map((s) => ({ s, c: compile(s.code) })), [scripts, query]);
  const navBtn = (v: View, label: MessageKey) => (
    <button key={v} type="button" className={`tm-ind__nav${view === v && !query ? ' is-on' : ''}`} aria-current={view === v && !query ? 'page' : undefined} onClick={() => { setView(v); setQ(''); }}>{t(label)}</button>
  );
  const add = (id: StudyType) => { if (full) return; onAdd(id); setAdded(t('tm.sd.added', { name: t(sdName(id)) })); };
  return (
    <Modal title={t('tm.sd.title')} onClose={onClose} wide className="tm-ind">
      <label className="tm-ind__search">
        <Icon d={I.search} size={18} />
        <input autoFocus value={q} maxLength={40} placeholder={t('tm.sd.search')} aria-label={t('tm.sd.search')} onChange={(e) => setQ(e.target.value)} />
      </label>
      <div className="tm-ind__body">
        <nav className="tm-ind__side" aria-label={t('tm.sd.title')}>
          <div className="tm-ind__group">{t('tm.sd.personal')}</div>
          {navBtn('fav', 'tm.sd.favorites')}
          {navBtn('mine', 'tm.sd.mine')}
          {builtIn ? <>
            <div className="tm-ind__group">{t('tm.sd.builtin')}</div>
            {navBtn('popular', 'tm.sd.popular')}
            {navBtn('all', 'tm.sd.all')}
            {STUDY_CATS.map((c) => navBtn(c, `tm.sd.cat.${c}` as MessageKey))}
          </> : null}
          {onCreate ? <button type="button" className="tm-btn tm-btn--ghost tm-btn--sm tm-ind__create" onClick={() => { onCreate(); onClose(); }}><Icon d={I.code} size={16} />{t('tm.sd.create')}</button> : null}
        </nav>
        <div className="tm-ind__list" role="list">
          {full ? <p className="tm-ind__note" role="status">{t('tm.sd.full', { n: String(STUDIES_MAX) })}</p> : added ? <p className="tm-ind__note" role="status">{added}</p> : null}
          {view === 'mine' && !query ? (
            mine.length ? mine.map(({ s, c }) => (
              <div key={s.id} className="tm-ind__row" role="listitem">
                <button type="button" className="tm-ind__add" disabled={!c.ok || !onAddScript} onClick={() => { if (c.ok && onAddScript) { onAddScript(s); setAdded(t('tm.sd.added', { name: s.name })); } }}>
                  <span>{s.name}</span>{!c.ok ? <small className="tm-ind__err">{t('tm.sd.scriptErr', { line: String(c.errors[0]?.line ?? 1) })}</small> : <small>{t('tm.sd.script')}</small>}
                </button>
              </div>
            )) : <p className="tm-ind__empty">{t('tm.sd.mineEmpty')}</p>
          ) : null}
          {view === 'fav' && !query && !rows.length ? <p className="tm-ind__empty">{t('tm.sd.favEmpty')}</p> : null}
          {view !== 'mine' || query ? rows.map((id) => {
            const fav = favs.includes(id);
            return (
              <div key={id} className="tm-ind__row" role="listitem">
                <button type="button" className={`tm-ind__star${fav ? ' is-on' : ''}`} aria-pressed={fav}
                  aria-label={t(fav ? 'tm.fav.remove' : 'tm.fav.add', { tool: t(sdName(id)) })} title={t(fav ? 'tm.fav.remove' : 'tm.fav.add', { tool: t(sdName(id)) })}
                  onClick={() => onFavs(fav ? favs.filter((x) => x !== id) : [...favs, id])}><Icon d={I.star} size={16} /></button>
                <button type="button" className="tm-ind__add" disabled={full} onClick={() => add(id)}>
                  <span>{t(sdName(id))}</span><small>{t(`tm.sd.cat.${studyDef(id).cat}` as MessageKey)}</small>
                </button>
              </div>
            );
          }) : null}
          {query && !rows.length && !mine.length ? <p className="tm-ind__empty">{t('tm.sd.none', { q: query })}</p> : null}
        </div>
      </div>
    </Modal>
  );
}

/** Settings of one study. Nothing changes on the chart until Ok, and Ok checks every value again. */
export function StudySettings({ study, onSave, onClose }: { study: Study; onSave: (s: Study) => void; onClose: () => void }) {
  const { t } = useUI();
  const d = studyDef(study.type);
  const [tab, setTab] = useState<'inputs' | 'style' | 'vis'>(d.inputs.length ? 'inputs' : 'style');
  const [s, setS] = useState<Study>(study);
  const [text, setText] = useState<string[]>(() => study.inputs.map(String));
  const [err, setErr] = useState<string | null>(null);
  const save = () => {
    const inputs = d.inputs.map((inp, i) => (inp.kind === 'source' ? s.inputs[i]! : Number(text[i])));
    const bad = d.inputs.findIndex((inp, i) => !inputOk(inp, inputs[i]));
    if (bad >= 0) { const inp = d.inputs[bad]!; setTab('inputs'); setErr(t('tm.sd.bad', { name: t(`tm.si.${inp.key}` as MessageKey), min: String(inp.min), max: String(inp.max) })); return; }
    const next = { ...s, inputs };
    if (!isStudy(next)) { setErr(t('tm.ss.bad')); return; }
    onSave(next);
  };
  const reset = () => { const f = newStudy(study.type, study.id); setS(f); setText(f.inputs.map(String)); setErr(null); };
  return (
    <Modal title={studyTitle(study)} onClose={onClose} className="tm-ss">
      <div className="tm-ss__tabs" role="tablist">
        {(d.inputs.length ? [['inputs', 'tm.sd.inputs']] : []).concat([['style', 'tm.ss.style'], ['vis', 'tm.ss.visibility']]).map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={`tm-ss__tab${tab === k ? ' is-on' : ''}`} onClick={() => setTab(k as typeof tab)}>{t(label as MessageKey)}</button>
        ))}
      </div>
      <div className="tm-ss__body" role="tabpanel">
        {tab === 'inputs' ? d.inputs.map((inp, i) => (
          <label key={inp.key} className="tm-ss__row">
            <span>{t(`tm.si.${inp.key}` as MessageKey)}</span>
            {inp.kind === 'source' ? (
              <select className="tm-ss__input" value={s.inputs[i]} onChange={(e) => setS({ ...s, inputs: s.inputs.map((x, j) => (j === i ? Number(e.target.value) : x)) })}>
                {SOURCES.map((so, j) => <option key={so} value={j}>{t(`tm.src.${so}` as MessageKey)}</option>)}
              </select>
            ) : (
              <input className="tm-ss__input" inputMode={inp.kind === 'int' ? 'numeric' : 'decimal'} value={text[i] ?? ''}
                onChange={(e) => setText(text.map((x, j) => (j === i ? e.target.value.replace(inp.kind === 'int' ? /[^0-9]/g : /[^0-9.]/g, '').slice(0, 10) : x)))} />
            )}
          </label>
        )) : null}
        {tab === 'style' ? (
          <>
            {d.outputs.map((o, j) => (
              <div key={o.key} className="tm-ss__row">
                <label className="tm-ss__check"><input type="checkbox" checked={!s.off.includes(j)} onChange={(e) => setS({ ...s, off: e.target.checked ? s.off.filter((x) => x !== j) : [...s.off, j] })} />{t(`tm.so.${o.key}` as MessageKey)}</label>
                <Swatches colors={STUDY_COLORS} value={s.colors[j]!} onPick={(c) => setS({ ...s, colors: s.colors.map((x, k) => (k === j ? c : x)) })} />
              </div>
            ))}
            <div className="tm-ss__row"><span>{t('tm.sb.width')}</span>
              <div className="tm-ss__seg">{([1, 2, 3, 4] as const).map((w) => <button key={w} type="button" aria-pressed={s.width === w} className={`tm-ss__segb${s.width === w ? ' is-on' : ''}`} onClick={() => setS({ ...s, width: w })}>{w}px</button>)}</div>
            </div>
          </>
        ) : null}
        {tab === 'vis' ? <label className="tm-ss__check"><input type="checkbox" checked={!s.hidden} onChange={(e) => setS({ ...s, hidden: !e.target.checked })} />{t('tm.ss.visible')}</label> : null}
        {err ? <p className="tm-ss__err" role="alert">{err}</p> : null}
      </div>
      <div className="tm-ss__foot">
        <button type="button" className="tm-btn tm-btn--ghost tm-btn--sm tm-ss__defaults" onClick={reset}>{t('tm.sd.defaults')}</button>
        <button type="button" className="tm-btn tm-btn--ghost tm-btn--sm" onClick={onClose}>{t('tm.ss.cancel')}</button>
        <button type="button" className="tm-btn tm-btn--accent tm-btn--sm" onClick={save}>{t('tm.ss.ok')}</button>
      </div>
    </Modal>
  );
}
