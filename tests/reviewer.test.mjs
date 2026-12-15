import test from 'node:test';
import assert from 'node:assert/strict';
import { changeReviewer, DEFAULT_MODEL } from '../scripts/review-choice.mjs';
import { invocation, probeLocal } from '../scripts/reviewer.mjs';

const pick = (extra = {}) => ({
  stage: 'pick', ticket: 't', host: 'agy', hostModel: 'gemini-3', explicitHost: 'agy',
  options: [{ tool: 'codex', readOnly: true, ready: true }], ...extra
});
const browser = (current, data) => changeReviewer(current, { ticket: 't', ...data }, false);

test('re-detecting tools keeps the assistant the user confirmed, and rehost asks again', () => {
  assert.equal(browser(pick(), { action: 'refresh' }).explicitHost, 'agy');
  const again = browser(pick(), { action: 'rehost' });
  assert.equal(again.stage, 'discover');
  assert.equal(again.explicitHost, undefined);
  assert.throws(() => browser(pick({ explicitHost: undefined }), { action: 'rehost' }), /选择已变化/);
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

test('an unsettled host comes from the closest AI tool above the caller', async t => {
  const saved = { ...process.env };
  t.after(() => {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  });
  for (const key of ['CODEX_THREAD_ID', 'CLAUDE_CODE_SESSION_ID', 'CLAUDECODE', 'DSH_SESSION_ID',
    'DSH_SHELL', 'GROK_SESSION_ID']) delete process.env[key];
  // With nothing on PATH the probe never starts a CLI.
  process.env.PATH = '';
  const chain = top => async () => [
    { pid: process.pid, ppid: 60, name: 'node.exe' },
    { pid: 60, ppid: 50, name: 'language_server.exe' },
    { pid: 50, ppid: 1, name: top }
  ];
  const host = async (options, table) => (await probeLocal(options, table)).host.tool;
  assert.equal(await host({}, chain('Antigravity.exe')), 'agy');
  assert.equal((await probeLocal({}, chain('Antigravity.exe'))).host.source, 'parent_process');
  assert.equal(await host({}, chain('explorer.exe')), null);
  assert.equal(await host({}, async () => { throw Error('denied'); }), null);
  assert.equal(await host({ host: 'codex' }, chain('Antigravity.exe')), 'codex');
  process.env.CLAUDECODE = '1';
  assert.equal(await host({}, chain('Antigravity.exe')), 'claude');
  process.env.CODEX_THREAD_ID = 'inherited';
  assert.equal(await host({}, chain('Antigravity.exe')), 'agy');
});
