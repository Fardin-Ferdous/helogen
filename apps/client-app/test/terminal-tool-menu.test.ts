import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHAPE_TOOLS, type ShapeKind } from '../lib/terminal/shapes.ts';
import {
  RAIL, railOf, sectionTools, isRailLast, isCursor, isMagnetMode, SHORTCUTS, shortcutText, toolForKey, isRecentTools, pushRecent, RECENT_MAX,
  isCollapsed, searchTools,
} from '../lib/terminal/tool-menu.ts';

const key = (k: string, o: Partial<{ altKey: boolean; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; code: string }> = {}) =>
  ({ key: k, altKey: true, shiftKey: false, ctrlKey: false, metaKey: false, ...o });

test('tool menu: every tool sits in exactly one rail button, sections in menu order', () => {
  for (const d of SHAPE_TOOLS) {
    if (d.group === 'emoji') { assert.equal(railOf(d.id), null); continue; } // the emoji button has its own panel
    assert.ok(railOf(d.id), `${d.id} has no rail button`);
    assert.equal(RAIL.filter((r) => (r.sections as readonly string[]).includes(d.group)).length, 1);
  }
  for (const r of RAIL) assert.equal(railOf(r.first), r.key);
  assert.deepEqual(sectionTools('lines'), ['trend', 'ray', 'info', 'extended', 'angle', 'hline', 'hray', 'vline', 'crossline']);
});

test('tool menu: stored preferences are checked (abuse: wrong group, unknown keys, junk)', () => {
  assert.ok(isRailLast({ lines: 'channel', forecast: 'daterange' }));
  assert.equal(isRailLast({ lines: 'fib' }), false);
  assert.equal(isRailLast(JSON.parse('{"__proto__":"trend"}')), false);
  assert.equal(isRailLast(['trend']), false);
  assert.equal(isRailLast(null), false);
  assert.ok(isCursor('eraser') && isCursor('demo'));
  assert.equal(isCursor('pointer'), false);
  assert.ok(isMagnetMode('strong'));
  assert.equal(isMagnetMode(true), false);
  assert.ok(isCollapsed(['lines', 'fib']));
  assert.equal(isCollapsed(['lines', 'lines']), false);
  assert.equal(isCollapsed(['nope']), false);
  assert.equal(isCollapsed('lines'), false);
});

test('tool menu: keyboard shortcuts (Alt + letter, not with Ctrl or ⌘)', () => {
  assert.equal(toolForKey(key('t')), 'trend');
  assert.equal(toolForKey(key('†', { code: 'KeyT' })), 'trend'); // Option+T on a Mac types a symbol; the key code still says T
  assert.equal(toolForKey(key('h')), 'hline');
  assert.equal(toolForKey(key('j')), 'hray');
  assert.equal(toolForKey(key('v')), 'vline');
  assert.equal(toolForKey(key('c')), 'crossline');
  assert.equal(toolForKey(key('f')), 'fib');
  assert.equal(toolForKey(key('R', { shiftKey: true })), 'rect');
  assert.equal(toolForKey(key('r')), null); // Alt + R stays "reset chart"
  assert.equal(toolForKey(key('t', { altKey: false })), null);
  assert.equal(toolForKey(key('t', { ctrlKey: true })), null);
  assert.equal(toolForKey(key('t', { metaKey: true })), null);
  assert.equal(toolForKey(key('t', { shiftKey: true })), null);
  assert.equal(shortcutText(SHORTCUTS.trend!, false), 'Alt + T');
  assert.equal(shortcutText(SHORTCUTS.rect!, false), 'Alt + Shift + R');
  assert.equal(shortcutText(SHORTCUTS.trend!, true), '⌥ T');
});

test('tool menu: recent tools stay short and unique', () => {
  let r: ShapeKind[] = [];
  for (const k of ['trend', 'fib', 'trend', 'rect'] as ShapeKind[]) r = pushRecent(r, k);
  assert.deepEqual(r, ['rect', 'trend', 'fib']);
  for (const d of SHAPE_TOOLS) r = pushRecent(r, d.id);
  assert.equal(r.length, RECENT_MAX);
  assert.ok(isRecentTools(r));
  assert.equal(isRecentTools(['trend', 'trend']), false);
  assert.equal(isRecentTools(['x']), false);
  assert.equal(isRecentTools(new Array(RECENT_MAX + 1).fill('trend')), false);
});

test('tool menu: search by name, words in any order, names that start with it first', () => {
  const names: Partial<Record<ShapeKind, string>> = { trend: 'Trend line', fib: 'Fib retracement', fibfan: 'Fib speed resistance fan', angle: 'Trend angle', hline: 'Horizontal line' };
  const nameOf = (k: ShapeKind) => names[k] ?? k;
  assert.deepEqual(searchTools('trend', nameOf).slice(0, 2), ['trend', 'angle']);
  assert.deepEqual(searchTools('line trend', nameOf), ['trend']);
  assert.deepEqual(searchTools('FIB', nameOf).slice(0, 2), ['fib', 'fibext']);
  assert.equal(searchTools('', nameOf).length, SHAPE_TOOLS.length);
  const gann = (k: ShapeKind) => (k === 'gannsqfixed' ? 'Gann square fixed' : k === 'gannsq' ? 'Gann square' : k);
  assert.deepEqual(searchTools('gann square', gann), ['gannsq', 'gannsqfixed']); // the exact name wins
  assert.deepEqual(searchTools('<script>', nameOf), []);
  assert.deepEqual(searchTools('x'.repeat(5000), nameOf), []); // long input is cut, never slow
});
