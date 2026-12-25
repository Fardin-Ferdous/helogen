import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heroName, nameFromEmail } from '../lib/hero-name.ts';

test('middle name for three or more words', () => {
  assert.equal(heroName('Md Fardin', 'Ferdous'), 'Fardin');
  assert.equal(heroName('Md', 'Fardin Ferdous'), 'Fardin');
  assert.equal(heroName('Md Abdullah Al', 'Mamun'), 'Abdullah');
});
test('two words: first name; one word: that word', () => {
  assert.equal(heroName('Fardin', 'Ferdous'), 'Fardin');
  assert.equal(heroName('Fardin', ''), 'Fardin');
});
test('abuse: empty, markup, huge input', () => {
  assert.equal(heroName(null, undefined), null);
  assert.equal(heroName('   ', ''), null);
  assert.equal(heroName('<script>', '</script>'), 'script');
  assert.equal(heroName('A'.repeat(500), '')!.length, 40);
});

test('name from email when no name is known', () => {
  assert.equal(nameFromEmail('rahimkhan74@gmail.com'), 'Rahimkhan');
  assert.equal(nameFromEmail('ann.lee@x.com'), 'Ann');
  assert.equal(nameFromEmail('12345@x.com'), null);
  assert.equal(nameFromEmail('<script>@x.com'), 'Script');
  assert.equal(nameFromEmail(null), null);
});
