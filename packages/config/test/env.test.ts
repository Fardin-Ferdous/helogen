import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadEnv, EnvError, baseSchema } from '../src/env.ts';

const schema = {
  ...baseSchema,
  DATABASE_URL: { kind: 'url', protocols: ['postgres:', 'postgresql:'] },
  SESSION_SECRET: { kind: 'secret' },
  PORT: { kind: 'int', default: 3000, min: 1, max: 65535 },
  FEATURE_X: { kind: 'bool', optional: true },
} as const;

const good = {
  DATABASE_URL: 'postgres://app@localhost:5432/helogen',
  SESSION_SECRET: 'k'.repeat(16) + 'Q9!x'.repeat(5),
};

test('loads valid env and applies defaults', () => {
  const env = loadEnv(schema, good);
  assert.equal(env.PORT, 3000);
  assert.equal(env.NODE_ENV, 'development');
  assert.equal(env.FEATURE_X, undefined);
  assert.ok(Object.isFrozen(env));
});

test('reports every problem at once', () => {
  try {
    loadEnv(schema, { PORT: 'abc' });
    assert.fail('should throw');
  } catch (e) {
    assert.ok(e instanceof EnvError);
    assert.equal(e.problems.length, 3);
  }
});

test('rejects short and placeholder secrets', () => {
  assert.throws(() => loadEnv(schema, { ...good, SESSION_SECRET: 'short' }), /too short/);
  assert.throws(
    () => loadEnv({ S: { kind: 'secret', minLength: 4 } }, { S: 'changeme' }),
    /placeholder/,
  );
});

test('never leaks secret values in errors', () => {
  const secret = 'abc';
  try {
    loadEnv(schema, { ...good, SESSION_SECRET: secret });
  } catch (e) {
    assert.ok(!(e as Error).message.includes(secret + '\n'));
    assert.ok(!(e as Error).message.includes(`"${secret}"`));
  }
});

test('url protocol allow-list defaults to https', () => {
  assert.throws(() => loadEnv({ U: { kind: 'url' } }, { U: 'http://x.com' }), /must use https:/);
  assert.equal(loadEnv({ U: { kind: 'url' } }, { U: 'https://x.com' }).U, 'https://x.com');
});

test('int range and format', () => {
  assert.throws(() => loadEnv(schema, { ...good, PORT: '70000' }), /<= 65535/);
  assert.throws(() => loadEnv(schema, { ...good, PORT: '1e3' }), /whole number/);
});

test('bool parsing is strict', () => {
  assert.equal(loadEnv(schema, { ...good, FEATURE_X: 'true' }).FEATURE_X, true);
  assert.equal(loadEnv(schema, { ...good, FEATURE_X: '0' }).FEATURE_X, false);
  assert.throws(() => loadEnv(schema, { ...good, FEATURE_X: 'yes' }), /true or false/);
});

test('enum rejects unknown values', () => {
  assert.throws(() => loadEnv(schema, { ...good, APP_ENV: 'prod' }), /one of/);
});
