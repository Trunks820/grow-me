import test from 'node:test';
import assert from 'node:assert/strict';
import { changeReviewer } from '../scripts/review-choice.mjs';
import { invocation } from '../scripts/reviewer.mjs';
import { DEFAULT_MODEL } from '../vendor/grow-loop/src/adapters/base.mjs';

const pick = (extra = {}) => ({
  stage: 'pick', ticket: 't', host: 'agy', hostModel: 'gemini-3', explicitHost: 'agy',
  options: [{ tool: 'codex', readOnly: true, ready: true, models: [] }], ...extra
});
const browser = (current, data) => changeReviewer(current, { ticket: 't', ...data }, false);
const host = (current, data) => changeReviewer(current, { ticket: 't', ...data }, true);

test('re-detecting tools keeps the assistant the user confirmed, and rehost asks again', () => {
  assert.equal(browser(pick(), { action: 'refresh' }).explicitHost, 'agy');
  const again = browser(pick(), { action: 'rehost' });
  assert.equal(again.stage, 'discover');
  assert.equal(again.explicitHost, undefined);
  assert.throws(() => browser(pick({ explicitHost: undefined }), { action: 'rehost' }), /选择已变化/);
  // Cursor can host, so the user can name it; it is never offered as a reviewer.
  assert.equal(browser(pick({ host: null }), { action: 'host', host: 'cursor' }).explicitHost, 'cursor');
});

test('the catalog carries each reviewer its model menu, and only valid names', () => {
  const external = host({ stage: 'discover', ticket: 't' }, {
    action: 'catalog', host: 'cursor', discovered: ['unknown-acp', 'unknown-acp', '../invalid'],
    options: [{ tool: 'unknown-acp', detection: 'package', readOnly: true, authorized: true }]
  });
  assert.deepEqual(external.discovered, ['unknown-acp']);
  assert.equal(external.options[0].ready, false);
  assert.throws(() => browser({ ...external, ticket: 't' }, {
    action: 'choose', tool: 'unknown-acp', model: ''
  }), /已登录/);
  const listed = host({ stage: 'discover', ticket: 't' }, {
    action: 'catalog', host: 'cursor', options: [
      { tool: 'codex', readOnly: true, authorized: true, models: ['gpt-6.3-astra', 'two words', 'gpt-6.2-sol'] },
      { tool: 'claude', readOnly: true, authorized: true, models: null },
      { tool: 'zcode', detection: 'desktop', readOnly: true, authorized: true },
      { tool: 'kimi', detection: 'alias' }
    ]
  });
  assert.equal(listed.host, 'cursor');
  assert.deepEqual(listed.options.map(o => [o.tool, o.models]),
    [['codex', ['gpt-6.3-astra', 'gpt-6.2-sol']], ['claude', []], ['kimi', []], ['zcode', []]]);
  for (const option of listed.options.filter(o => o.detection)) {
    assert.equal(option.ready, false);
    assert.equal(option.readOnly, false);
  }
});

test('an empty model keeps the reviewer default and the call then omits --model', () => {
  const choose = model => browser(pick(), { action: 'choose', tool: 'codex', model });
  assert.equal(choose('').model, DEFAULT_MODEL);
  assert.equal(choose('gpt-6.3-astra').model, 'gpt-6.3-astra');
  assert.throws(() => choose('Gemini-3'), /相同/);
  assert.throws(() => choose('two words'), /留空/);
  for (const tool of ['claude', 'codex']) {
    assert.ok(!invocation(tool, DEFAULT_MODEL).includes('--model'));
    const args = invocation(tool, 'sonnet');
    assert.equal(args[args.indexOf('--model') + 1], 'sonnet');
  }
  assert.equal(invocation('codex', DEFAULT_MODEL).at(-1), '-');
});
