'use client';
// { } Script editor (owner's screenshot 2026-12-13): the script's name as the title with Share, ⋮ and ×; line numbers
// with red markers on lines that have errors; coloured code that scrolls sideways; a footer with "Powered by Helogen
// Script", the console (red dot when there are errors), Save and Add to chart.
// Honest about what runs: Helogen Script is a small Pine-like language run by our own reader (lib/terminal/script.ts,
// no eval, size and work limits). Code it does not know is an error with its line, never ignored. Scripts stay in this
// browser only and draw on this chart only; they never place orders.
import { useMemo, useRef, useState } from 'react';
import { useUI } from '@helogen/ui';
import { compile, highlight, scriptName, DEFAULT_SCRIPT, SCRIPT_LIMITS, SCRIPTS_MAX, type SavedScript, type ScriptError } from '@/lib/terminal/script';
import { localId } from '@/lib/terminal/config';
import { Icon, I } from './icons';
import { Pop } from './pop';

export function CodePanel({ saved, onSaved, onAdd, onClose, say }: {
  saved: readonly SavedScript[]; onSaved: (v: SavedScript[]) => void; onAdd: (name: string, code: string) => void; onClose: () => void;
  say: (tone: 'ok' | 'error', text: string) => void;
}) {
  const { t } = useUI();
  const [id, setId] = useState<string | null>(saved[0]?.id ?? null);
  const [code, setCode] = useState(saved[0]?.code ?? DEFAULT_SCRIPT);
  const [consoleOn, setConsoleOn] = useState(false);
  const gutter = useRef<HTMLDivElement>(null);
  const shown = useRef<HTMLPreElement>(null);
  const name = scriptName(code);
  const checked = useMemo(() => compile(code), [code]);
  const errors: ScriptError[] = checked.ok ? [] : checked.errors;
  const bad = new Set(errors.map((e) => e.line));
  const lines = code.split('\n');

  const sync = (e: React.UIEvent<HTMLTextAreaElement>) => {
    const { scrollTop, scrollLeft } = e.currentTarget;
    if (gutter.current) gutter.current.scrollTop = scrollTop;
    if (shown.current) { shown.current.scrollTop = scrollTop; shown.current.scrollLeft = scrollLeft; }
  };
  const save = () => {
    const at = Date.now();
    const keep = id && saved.some((s) => s.id === id);
    if (!keep && saved.length >= SCRIPTS_MAX) { say('error', t('tm.code.full', { n: String(SCRIPTS_MAX) })); return; }
    const me: SavedScript = { id: keep ? id! : localId(), name, code, at };
    onSaved(keep ? saved.map((s) => (s.id === me.id ? me : s)) : [me, ...saved]);
    setId(me.id);
    say('ok', t('tm.code.saved', { name }));
  };
  const add = () => {
    if (!checked.ok) { setConsoleOn(true); say('error', t('tm.code.hasErrors', { n: String(errors.length) })); return; }
    onAdd(name, code);
    say('ok', t('tm.code.added', { name }));
  };
  const share = async () => {
    try { await navigator.clipboard.writeText(code); say('ok', t('tm.code.copied')); } catch { say('error', t('tm.code.copyFail')); }
  };
  const open = (s: SavedScript | null) => { setId(s?.id ?? null); setCode(s?.code ?? DEFAULT_SCRIPT); };

  return (
    <aside className="tm-panel tm-code" aria-label={t('tm.code.label')}>
      <div className="tm-panel__head">
        <h2 title={name}>{name.toUpperCase()}</h2>
        <span className="tm-code__acts">
          <button type="button" className="tm-ib tm-ib--text" onClick={() => void share()} title={t('tm.code.shareTip')}>{t('tm.code.share')}</button>
          <Pop label={t('tm.code.more')} align="end" trigger={<Icon d={I.dots} size={20} />}>
            {(close) => (
              <>
                <button type="button" role="menuitem" className="tm-menu__item" onClick={() => { open(null); close(); }}>{t('tm.code.new')}</button>
                {saved.length ? <p className="tm-menu__title">{t('tm.code.mine')}</p> : null}
                {saved.map((s) => (
                  <span key={s.id} className="tm-menu__row">
                    <button type="button" role="menuitem" className={`tm-menu__item${s.id === id ? ' is-on' : ''}`} onClick={() => { open(s); close(); }}>{s.name}</button>
                    <button type="button" className="tm-ib tm-ib--sm" aria-label={t('tm.save.delete', { name: s.name })} title={t('tm.save.delete', { name: s.name })}
                      onClick={() => { onSaved(saved.filter((x) => x.id !== s.id)); if (s.id === id) setId(null); }}><Icon d={I.trash} size={15} /></button>
                  </span>
                ))}
                <p className="tm-menu__note tm-small">{t('tm.code.limits', { lines: String(SCRIPT_LIMITS.lines), chars: String(SCRIPT_LIMITS.chars) })}</p>
              </>
            )}
          </Pop>
          <button type="button" className="tm-ib" aria-label={t('tm.close')} title={t('tm.close')} onClick={onClose}><Icon d={I.close} size={20} /></button>
        </span>
      </div>
      <div className="tm-code__ed">
        <div className="tm-code__gut" ref={gutter} aria-hidden="true">
          {lines.map((_, i) => <span key={i} className={bad.has(i + 1) ? 'is-bad' : undefined}>{bad.has(i + 1) ? <i className="tm-code__mark" /> : null}{i + 1}</span>)}
        </div>
        <div className="tm-code__box">
          <pre className="tm-code__hl" ref={shown} aria-hidden="true">
            {lines.map((l, i) => (
              <span key={i} className={`tm-code__ln${bad.has(i + 1) ? ' is-bad' : ''}`}>{highlight(l).map((p, j) => <span key={j} className={`tk-${p.kind}`}>{p.text}</span>)}{'\n'}</span>
            ))}
          </pre>
          <textarea className="tm-code__ta" value={code} spellCheck={false} autoCapitalize="off" autoComplete="off" wrap="off" aria-label={t('tm.code.editor')}
            maxLength={SCRIPT_LIMITS.chars} onChange={(e) => setCode(e.target.value)} onScroll={sync}
            onKeyDown={(e) => {
              if (e.key !== 'Tab') return;
              e.preventDefault();
              const el = e.currentTarget, a = el.selectionStart, b = el.selectionEnd;
              const next = `${code.slice(0, a)}    ${code.slice(b)}`;
              if (next.length > SCRIPT_LIMITS.chars) return;
              setCode(next);
              window.requestAnimationFrame(() => { el.selectionStart = el.selectionEnd = a + 4; });
            }} />
        </div>
      </div>
      {consoleOn ? (
        <div className="tm-code__console" role="log" aria-label={t('tm.code.console')}>
          {errors.length ? errors.map((e, i) => <p key={i} className="tm-err">{t('tm.code.line', { n: String(e.line) })}: {e.msg}</p>) : <p className="tm-ok">{t('tm.code.noErrors')}</p>}
        </div>
      ) : null}
      <div className="tm-code__foot">
        <span className="tm-code__by"><Icon d={<path d="M13 3L5 13h6l-1 8 8-10h-6z" />} size={16} />{t('tm.code.powered')}</span>
        <button type="button" className={`tm-ib${consoleOn ? ' is-on' : ''}`} aria-pressed={consoleOn} aria-label={t('tm.code.console')} title={t('tm.code.console')} onClick={() => setConsoleOn(!consoleOn)}>
          <Icon d={<><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M7 9l3 3-3 3M12 15h5" /></>} size={20} />
          {errors.length ? <span className="tm-dot" aria-hidden="true" /> : null}
        </button>
        <span className="tm-code__gap" />
        <button type="button" className="tm-btn tm-btn--soft" onClick={save}>{t('ht.save')}</button>
        <button type="button" className="tm-btn tm-btn--accent" onClick={add}>{t('tm.code.add')}</button>
      </div>
    </aside>
  );
}
