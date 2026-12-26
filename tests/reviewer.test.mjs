import test from 'node:test';
import assert from 'node:assert/strict';
import { changeReviewer, requestKey, reviewPreference } from '../scripts/review-choice.mjs';
import { runAgent, singleArgs } from '../vendor/grow-loop/src/run-agent.mjs';
import { localReviewDecision } from '../vendor/grow-loop/src/reviewer.mjs';
import { gapTimeoutMs, reviewComparison } from '../assets/presentation.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describeRegistration, saveRegistration } from '../vendor/grow-loop/src/registry.mjs';
import { probeLocalReview } from '../vendor/grow-loop/src/local-probe.mjs';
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
  assert.equal(choose('Gemini-3').remember, false);
  assert.throws(() => choose('two words'), /留空/);
  for (const tool of ['claude', 'codex']) {
    assert.ok(!invocation(tool, DEFAULT_MODEL).includes('--model'));
    const args = invocation(tool, 'sonnet');
    assert.equal(args[args.indexOf('--model') + 1], 'sonnet');
  }
  assert.equal(invocation('codex', DEFAULT_MODEL).at(-1), '-');
});

test('same-host and same-model checks are fresh, advisory and never exported as a reviewer', async () => {
  const catalog = host({stage:'discover',ticket:'t'}, { action:'catalog',host:'codex',hostModel:'gpt-a',
    options:['codex','claude'].map(tool=>({tool,readOnly:true,authorized:true}))});
  const choose=(tool,model)=>browser({...catalog,ticket:'t'}, {action:'choose',tool,model,remember:true});
  for(const [tool,model] of [['codex','gpt-a'],['codex','gpt-b'],['codex',''],['claude','GPT-A']]){
    const choice=choose(tool,model);
    assert.equal(choice.remember,false);
    assert.equal(reviewPreference({...choice,remember:true,stage:'reviewed'},'s'),null);
  }
  assert.equal(choose('claude','sonnet').remember,true);
  assert.equal(reviewComparison('gpt-a','sonnet'),'different_families');
  assert.equal(reviewComparison('gpt-a','default'),'unknown');
  assert.equal(reviewComparison('gpt-a','other'),'different_labels');
  const reviewer={tool:'claude',adapter:'claude',auth_status:'verified_by_cli',adapter_read_only:true};
  const args={reviewer:'claude',reviewerModel:'gpt-a',request:'r'};
  const decide=extra=>localReviewDecision({tool:'codex',model:'GPT-A'},[reviewer],{...args,...extra},'local');
  assert.equal(decide({}).reason,'same_model');
  assert.equal(decide({purpose:'gap'}).selection.model_comparison,'same_label');
  await assert.rejects(runAgent({role:'gap',tool:'codex',prompt:'test',resumeSessionId:'existing'}),{code:'cli_permission'});
});

test('effort follows the selected model, native arguments and opt-in handoff only', () => {
  const catalog = host({stage:'discover',ticket:'t'}, { action:'catalog',host:'agy',options:[
    {tool:'codex',readOnly:true,authorized:true,models:['first','second'],efforts:[
      {model:'first',levels:['high','ultra','invalid']},{model:'second',levels:['high']}]}
  ]});
  const select=(model,effort)=>browser({...catalog,ticket:'t'},{action:'choose',tool:'codex',model,effort,remember:true});
  const choice=select('first','ultra');
  assert.equal(choice.effort,'ultra');
  assert.equal(gapTimeoutMs(select('first','').effort),120_000);
  assert.equal(gapTimeoutMs(select('','high').effort),180_000);
  for (const effort of ['xhigh','max',choice.effort]) assert.equal(gapTimeoutMs(effort),300_000);
  assert.equal(select('','high').effort,'high');
  for (const model of ['second','','custom']) assert.throws(()=>select(model,'ultra'),/思考强度/);
  assert.throws(()=>select('first','invalid'),/思考强度/);
  assert.equal(reviewPreference({...choice,stage:'reviewed'},'s').effort,'ultra');
  assert.equal(reviewPreference({...choice,stage:'reviewed',remember:false},'s'),null);
  assert.ok(singleArgs('codex','first',null,'gap',choice.effort).includes('model_reasoning_effort="ultra"'));
  for (const tool of ['claude','agy']) assert.deepEqual(singleArgs(tool,'default',null,'gap','high').slice(-2),['--effort','high']);
  assert.throws(()=>singleArgs('grok','default',null,'gap','high'),/思考强度/);
  assert.ok(!singleArgs('codex','default').some(a=>a.includes('reasoning_effort')));
});

test('reviewer --run sends one ACP prompt and removes its private folder on success and failure', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'me-acp-'));
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  const env = { HOME:root, USERPROFILE:root, TMP:root, TEMP:root, TMPDIR:root, PATH:bin, APPDATA:root, LOCALAPPDATA:root, XDG_CONFIG_HOME:root };
  for (const [key,value] of Object.entries(env)) {
    const prior = process.env[key];
    process.env[key] = value;
    t.after(()=>{ if (prior === undefined) delete process.env[key]; else process.env[key] = prior; });
  }
  assert.equal(os.homedir(),root);
  const script = path.join(root,'agent.cjs');
  const log = path.join(root,'calls.txt');
  const actions = [];
  let reviewer;
  const server = createServer(async (req,res)=>{
    res.setHeader('x-grow-me-instance','test');
    if (req.url==='/progress') return res.end(JSON.stringify({session_id:'s',revision:1,gap_check:'checking',reviewer}));
    let raw='';
    for await(const chunk of req) raw+=chunk;
    const body=JSON.parse(raw);
    actions.push(body.action);
    reviewer=changeReviewer(reviewer,body,true);
    res.end(JSON.stringify({reviewer}));
  });
  t.after(()=>{
    server.close();
    fs.rmSync(root,{recursive:true,force:true,maxRetries:5});
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  fs.writeFileSync(script,`const send = obj => console.log(JSON.stringify({jsonrpc:'2.0',...obj}));
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const {id,method}=JSON.parse(line);
      if(method==='initialize') send({id,result:{protocolVersion:1}});
      if(method==='session/new') send({id,result:{sessionId:'sid',modes:{currentModeId:'read-only',availableModes:[{id:'read-only'}]}}});
      if(method==='session/prompt'){
        require('node:fs').appendFileSync(process.argv[2],process.cwd()+'\\n');
        send({method:'session/update',params:{sessionId:'sid',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'checked'}}}});
        send({id,result:{stopReason:process.env.STOP}});
      }
    });`);
  saveRegistration(describeRegistration('local-test',process.execPath,[script,log],true,true));
  const {selection}=await probeLocalReview({host:'cursor',request:requestKey('s'),reviewer:'local-test',reviewerModel:'default'});
  for(const STOP of ['end_turn','max_tokens']){
    reviewer={stage:'ready',ticket:'t',host:'cursor',explicitHost:'cursor',tool:'local-test',model:'default',fingerprint:selection.fingerprint};
    const args=[fileURLToPath(new URL('../scripts/reviewer.mjs',import.meta.url)),'--run','--session','s','--revision','1',
      '--reviewer','local-test','--reviewer-model','default','--instance','test','--ticket',reviewer.ticket,
      '--url','http://127.0.0.1:'+server.address().port];
    const task=promisify(execFile)(process.execPath,args,{cwd:root,env:{...process.env,STOP},timeout:20000});
    task.child.stdin.end('test material');
    if(STOP==='end_turn')assert.equal(JSON.parse((await task).stdout).review,'checked');
    else await assert.rejects(task,/未正常结束/);
  }
  assert.deepEqual(actions,['begin','reviewed','begin','failed']);
  const dirs=fs.readFileSync(log,'utf8').trim().split('\n');
  assert.equal(dirs.length,2);
  for(const dir of dirs){
    assert.match(path.basename(dir),/^grow-review-/);
    assert.equal(fs.existsSync(dir),false);
  }
});
