import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  STUDY_DEFS, studyDef, newStudy, isStudy, isStudyList, isStudyFavs, legacyStudy, studyTitle, computeStudy, inputOk, STUDIES_MAX,
  wma, rma, atr, vwap, stoch, cci, willr, psar, supertrend, obv, mfi, pivots, donchian, adx, stochRsi, ichimoku, type Bar, type Study,
} from '../lib/terminal/studies.ts';
import { isSaved } from '../lib/terminal/config.ts';

const T0 = Date.UTC(2026, 11, 14);
const M = 60_000;
// A fixed, ordinary price path (no randomness): a slow rise with a wave.
const bars: Bar[] = Array.from({ length: 300 }, (_, i) => {
  const c = 100 + i * 0.05 + Math.sin(i / 7) * 2;
  const o = 100 + (i - 1) * 0.05 + Math.sin((i - 1) / 7) * 2;
  return { t: T0 + i * 15 * M, o, h: Math.max(o, c) + 0.3, l: Math.min(o, c) - 0.3, c, v: 1000 + (i % 10) * 100 };
});
const close = (a: number | null | undefined, b: number, eps = 1e-9) => assert.ok(a !== null && a !== undefined && Math.abs(a - b) < eps, `${a} vs ${b}`);

test('studies: every built-in study makes a valid default and runs on real-sized data', () => {
  assert.equal(STUDY_DEFS.length, 23);
  for (const d of STUDY_DEFS) {
    const s = newStudy(d.id, `id${d.id}`);
    assert.ok(isStudy(s), d.id);
    const r = computeStudy(s, bars, 15);
    assert.equal(r.out.length, d.outputs.length, d.id);
    assert.ok(r.out.every((sr) => sr.length === bars.length), d.id);
    // every value is a real number or null (never NaN or Infinity)
    assert.ok(r.out.every((sr) => sr.every((v) => v === null || Number.isFinite(v))), d.id);
    // and each output has a value near the newest bar
    assert.ok(r.out.every((sr, j) => sr[sr.length - 1 - Math.max(0, r.shift[j] ?? 0)] !== null || (d.id === 'supertrend')), d.id);
  }
});

test('studies: values match hand-worked numbers', () => {
  const v = [1, 2, 3, 4, 5];
  assert.deepEqual(wma(v, 3), [null, null, (1 + 4 + 9) / 6, (2 + 6 + 12) / 6, (3 + 8 + 15) / 6]);
  assert.deepEqual(rma([2, 4, 6, 8], 2), [null, 3, 4.5, 6.25]);
  const flat: Bar[] = [0, 1, 2].map((i) => ({ t: T0 + i * M, o: 10, h: 11, l: 9, c: 10, v: 0 }));
  assert.deepEqual(atr(flat, 2), [null, 2, 2]);
  assert.deepEqual(vwap(flat, flat.map((b) => b.c)), [null, null, null]); // no volume, no VWAP
  const vb: Bar[] = [{ t: T0, o: 1, h: 1, l: 1, c: 10, v: 1 }, { t: T0 + M, o: 1, h: 1, l: 1, c: 20, v: 3 }, { t: T0 + 86_400_000, o: 1, h: 1, l: 1, c: 5, v: 2 }];
  assert.deepEqual(vwap(vb, vb.map((b) => b.c)), [10, 17.5, 5]); // starts again each UTC day
  assert.deepEqual(obv([{ ...vb[0]!, c: 1 }, { ...vb[1]!, c: 2 }, { ...vb[2]!, c: 1 }]), [0, 3, 1]);
  // %R and stochastic at the top of the range
  const up: Bar[] = Array.from({ length: 5 }, (_, i) => ({ t: T0 + i * M, o: i, h: i + 1, l: i, c: i + 1, v: 1 }));
  assert.equal(willr(up, 3)[4], -0);
  assert.equal(stoch(up, 3, 1, 1)[0][4], 100);
  close(cci([1, 2, 3], 3)[2], (3 - 2) / (0.015 * (2 / 3)));
  // pivots from the previous day's high, low and close
  const day: Bar[] = [{ t: T0, o: 10, h: 12, l: 8, c: 11, v: 0 }, { t: T0 + 86_400_000, o: 11, h: 11, l: 11, c: 11, v: 0 }];
  const ps = pivots(day, 60, 'std');
  assert.equal(ps[0]![0], null);
  close(ps[0]![1], (12 + 8 + 11) / 3);
  close(ps[1]![1], 2 * ((12 + 8 + 11) / 3) - 8);
  const pf = pivots(day, 60, 'fib');
  close(pf[1]![1], (31 / 3) + 0.382 * 4);
  assert.deepEqual(donchian(up, 2).map((s) => s[4]), [4, 5, 3]);
});

test('studies: trend tools behave', () => {
  // Parabolic SAR sits under a rising market and over a falling one
  const rise: Bar[] = Array.from({ length: 30 }, (_, i) => ({ t: T0 + i * M, o: 100 + i, h: 101 + i, l: 99 + i, c: 100.5 + i, v: 1 }));
  const sar = psar(rise, 0.02, 0.02, 0.2);
  assert.ok(sar.slice(2).every((x, i) => x! < rise[i + 2]!.l));
  const fall = rise.map((b, i) => ({ ...b, o: 200 - i, h: 201 - i, l: 199 - i, c: 199.5 - i }));
  const sar2 = psar(fall, 0.02, 0.02, 0.2);
  assert.ok(sar2.slice(3).every((x, i) => x! > fall[i + 3]!.h));
  const [stUp, stDn] = supertrend(rise, 5, 3);
  assert.ok(stUp[29] !== null && stDn[29] === null); // rising: the line is under the price
  const [ad, pdi, mdi] = adx(rise, 5, 5);
  assert.ok(pdi[29]! > mdi[29]! && ad[29]! > 50);
  const [k, d] = stochRsi(rise.map((b) => b.c), 3, 3, 5, 5);
  assert.ok(k.every((x) => x === null || (x >= 0 && x <= 100)) && d.some((x) => x !== null));
  const ich = ichimoku(rise, 9, 26, 52);
  assert.equal(ich.length, 5);
  assert.equal(ich[4]![29], null); // span B needs 52 bars
  assert.ok(mfi(rise, 5).every((x) => x === null || (x >= 0 && x <= 100)));
  const ichS = computeStudy(newStudy('ichimoku', 'ich1'), bars, 15);
  assert.deepEqual(ichS.shift, [0, 0, -25, 25, 25]);
});

test('studies: inputs and colours are checked (abuse)', () => {
  const s = newStudy('rsi', 'abcd1');
  assert.equal(isStudy({ ...s, inputs: [0, 0] }), false); // length below 1
  assert.equal(isStudy({ ...s, inputs: [1e9, 0] }), false);
  assert.equal(isStudy({ ...s, inputs: [14.5, 0] }), false); // whole numbers only
  assert.equal(isStudy({ ...s, inputs: [14, 99] }), false); // unknown source
  assert.equal(isStudy({ ...s, inputs: [14] }), false);
  assert.equal(isStudy({ ...s, inputs: ['14', 0] }), false);
  assert.equal(isStudy({ ...s, colors: ['red'] }), false);
  assert.equal(isStudy({ ...s, colors: ['#7E57C2', '#7E57C2'] }), false);
  assert.equal(isStudy({ ...s, width: 7 }), false);
  assert.equal(isStudy({ ...s, off: [3] }), false);
  assert.equal(isStudy({ ...s, off: [0, 0] }), false);
  assert.equal(isStudy({ ...s, type: 'eval' }), false);
  assert.equal(isStudy({ ...s, id: '"><svg onload=1>' }), false);
  assert.equal(isStudy({ ...s, script: 'x' }), false);
  assert.ok(inputOk(studyDef('bb').inputs[1]!, 2.5));
  assert.equal(inputOk(studyDef('bb').inputs[1]!, Number.NaN), false);
  assert.equal(isStudyList(Array.from({ length: STUDIES_MAX + 1 }, (_, i) => newStudy('sma', `idx${i}`))), false);
  assert.equal(isStudyList([s, s]), false); // ids must differ
  assert.ok(isStudyFavs(['rsi', 'macd']));
  assert.equal(isStudyFavs(['rsi', 'rsi']), false);
  assert.equal(isStudyFavs(['nope']), false);
});

test('studies: the old indicator menu keeps its settings; titles name the inputs', () => {
  assert.deepEqual(legacyStudy('ma').inputs, [20, 0]);
  assert.deepEqual(legacyStudy('ema').inputs, [50, 0]);
  assert.ok((['ma', 'ema', 'bb', 'rsi', 'macd'] as const).every((x) => isStudy(legacyStudy(x))));
  assert.equal(studyTitle(newStudy('rsi', 'abcd1')), 'RSI 14');
  assert.equal(studyTitle({ ...newStudy('sma', 'abcd2'), inputs: [50, 2] } as Study), 'MA 50 high');
  assert.equal(studyTitle(newStudy('bb', 'abcd3')), 'BB 20 2');
  const base = { id: 'abc123', name: 'EURUSD 1m', symbol: 'EURUSD', tf: 1, type: 'candles', indicators: [], drawings: [], at: T0 };
  assert.ok(isSaved({ ...base, studies: [newStudy('macd', 'abcd4')] }));
  assert.equal(isSaved({ ...base, studies: [{ ...newStudy('macd', 'abcd4'), inputs: [-1, 26, 9, 0] }] }), false);
});
