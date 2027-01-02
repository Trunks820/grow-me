import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn,execFile} from 'node:child_process';
import {once} from 'node:events';
import {promisify} from 'node:util';
import {createServer} from 'node:http';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {validateAnswer,validateTree,publishRound,reopenDecision,editDecision,submitRound} from '../scripts/model.mjs';
import {checkOnce} from '../scripts/check.mjs';
import {fingerprint,validateDocument} from '../scripts/document.mjs';
import {renderChapter,expectedDecisionsForTree} from '../scripts/render-chapter.mjs';
import {composeDocument} from '../scripts/compose-document.mjs';
import {chapters,chapterIdsByNode} from '../assets/topics.mjs';
import {followupNote,inFlightQuestionIds,recommendationBasis,replacedQuestionIds,supersededBy} from '../assets/answers.mjs';
import {recommendationDigest,recommendationView} from '../scripts/recommendations.mjs';
import {interviewContext} from '../scripts/context.mjs';

const run=promisify(execFile),server=fileURLToPath(new URL('../scripts/server.mjs',import.meta.url)),checker=fileURLToPath(new URL('../scripts/check.mjs',import.meta.url));
const options=[{id:'a',label:'邮件通知'},{id:'b',label:'站内通知'},{id:'none',label:'都不需要',exclusive:true}];
const node=(id='delivery',extra={})=>({id,question:'需要哪些通知方式？',rationale:'决定首版需要开发和验收哪些通知渠道。',input:'multi_choice',options:structuredClone(options),answer:null,depends_on:[],status:'pending',round:1,...extra});
const tree=(nodes=[node()])=>({schema_version:2,session_id:'v2-regression',topic:'通知范围',revision:0,current_round:1,status:'active',nodes});
async function service(t,seed=tree()){
  const root=mkdtempSync(join(tmpdir(),'grow-v2-')),file=join(root,'tree.json'),document=join(root,'task.html');writeFileSync(file,JSON.stringify(seed)+'\n');
  const children=[],detached=[];
  async function start(){const child=spawn(process.execPath,[server,'--state',file,'--document',document]);children.push(child);let errors='';child.stderr.on('data',d=>errors+=d);return{child,...await Promise.race([once(child.stdout,'data').then(([d])=>JSON.parse(String(d))),once(child,'exit').then(()=>{throw Error(errors);})])};}
  const started=await start();
  t.after(async()=>{
    for(const pid of detached){try{process.kill(pid);}catch{}for(let i=0;i<100;i++){try{process.kill(pid,0);}catch{break;}await new Promise(r=>setTimeout(r,20));}}
    for(const child of children)if(child.exitCode===null&&child.signalCode===null){child.kill();await once(child,'exit');}
    // Windows can retain the killed process's cwd handle briefly after process.kill(0) stops seeing it.
    for(let i=0;i<50;i++){try{rmSync(root,{recursive:true,force:true});break;}catch(error){if(i===49||!['EPERM','EBUSY','ENOTEMPTY'].includes(error.code))throw error;await new Promise(r=>setTimeout(r,30));}}
  });
  return{...started,root,file,document,start,track:pid=>detached.push(pid),async state(){return(await fetch(this.url+'/state')).json();},async post(path,data){return fetch(this.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({expected_session_id:seed.session_id,...data})});}};
}

function legacyV2() {
  return JSON.parse(readFileSync(new URL('fixtures/legacy-v2.tree.json', import.meta.url), 'utf8'));
}

test('older tentative choices stay unresolved, and other branches can proceed', () => {
  const base = tree([
    node('maybe', { status: 'answered', answer: { option_ids: ['a'], deferred: true, text: '' } }),
    node('yes', { status: 'answered', answer: { option_ids: ['b'], text: '' } })
  ]);
  const publish = n => publishRound(base, { expected_revision: 0, round: 2, nodes: [n] });
  assert.throws(() => publish(node('detail', { round: 2, depends_on: ['maybe'] })), /deferred/);
  assert.throws(() => publish(node('advice', { round: 2, recommendation: {
    option_ids: ['a'], reason: '暂选不能做前提', source_ids: ['maybe']
  } })), /recommendation/);
  const ctx = interviewContext(publish(node('other', { round: 2, depends_on: ['yes'] })));
  assert.deepEqual(ctx.decision_index.map(x => x.decision), ['deferred', 'confirmed', 'pending']);
  assert.equal(ctx.earlier_decisions[0].decision, 'deferred');
  assert.match(ctx.earlier_decisions[0].summary, /待定.*邮件通知/s);
});

test('a restored review decision gates the only final ideas offer and survives reload', async t => {
  const s = await service(t,tree([node('a',{status:'answered',answer:{option_ids:['b'],text:''}})]));
  const gap = action => s.post('/gap-check',{action,expected_revision:0});
  const offer = () => s.post('/document/control',{action:'offer',expected_revision:0,
    ideas:[{id:'I1',title:'站内信',reason:'保留原来的渠道',sources:['a']}]});
  assert.equal((await gap('choose')).status,200);
  assert.equal((await offer()).status,409);
  assert.equal((await s.state()).core_ideas,undefined);
  const restored=await s.start();
  s.url=restored.url;
  const check=()=>checkOnce({url:s.url,sessionId:'v2-regression'});
  assert.equal((await check()).status,'waiting_for_user');
  assert.equal((await gap('skip')).status,200);
  assert.equal((await gap('start')).status,409);
  assert.equal((await check()).status,'ready_for_ai');
  assert.equal((await offer()).status,200);
  assert.equal((await check()).status,'waiting_for_save');
  assert.equal((await s.post('/document/control',{action:'offer',ideas:[],expected_revision:1})).status,409);
  assert.equal((await s.post('/gap-check',{action:'start',expected_revision:1})).status,409);
});

test('idea opt-in is a browser event, survives a restart and bounds only the AI proposal', async t => {
  const s=await service(t,tree([node('a',{status:'answered',answer:{option_ids:['b'],text:''}})]));
  const send=(body,origin=true)=>fetch(s.url+'/document/control',{method:'POST',
    headers:{'content-type':'application/json',...(origin&&{origin:new URL(s.url).origin})},
    body:JSON.stringify({expected_session_id:'v2-regression',expected_revision:0,...body})});
  const check=()=>checkOnce({url:s.url,sessionId:'v2-regression'});
  assert.equal((await send({action:'offer'})).status,200);
  assert.equal((await check()).ideas_requested,undefined);
  assert.equal((await send({action:'request_ideas'},false)).status,403);
  assert.equal((await send({action:'request_ideas'})).status,200);
  assert.equal((await send({action:'request_ideas'})).status,409);
  assert.equal((await send({action:'save'})).status,409);
  s.url=(await s.start()).url;
  const receipt=await check();
  assert.equal(receipt.ideas_requested,true);
  assert.equal(receipt.status,'ready_for_ai');
  const idea={id:'I1',title:'保留站内信',reason:'沿用已有渠道',sources:['a']};
  for(const ideas of [[{...idea,title:'长'.repeat(33)}],[{...idea,reason:'长'.repeat(61)}],
    Array.from({length:4},(_,i)=>({...idea,id:'I'+i,reason:'长'.repeat(50)}))]){
    assert.equal((await send({action:'offer',ideas})).status,400);
    assert.equal((await s.state()).revision,0);
  }
  assert.equal((await send({action:'offer',ideas:[idea]})).status,200);
  const items=[{...idea,title:'用户自己写的'.repeat(20)}];
  assert.equal((await send({action:'save',expected_revision:1,confirm_ideas:true,items})).status,200);
  assert.deepEqual((await s.state()).core_ideas.items,items);
});

test('idea offers require settled evidence and cannot authorize themselves', async t => {
  const s = await service(t, tree([
    node('pending', { status: 'answered', answer: { option_ids: ['a'], deferred: true, text: '' } }),
    node('a', { status: 'answered', answer: { option_ids: ['b'], text: '' } })
  ]));
  const idea = { id: 'I1', title: '使用站内信', reason: '不需要外部账号', sources: ['a'] };
  const send = data => s.post('/document/control', { expected_revision: 0, action: 'offer', ...data });
  assert.equal((await send({ ideas: [{ ...idea, sources: ['pending'] }] })).status, 400);
  assert.equal((await send({ ideas: [idea, idea] })).status, 400);
  assert.equal((await send({ ideas: [idea] })).status, 200);
  assert.equal((await send({ action: 'save' })).status, 409);
  assert.equal((await send({ action: 'save', expected_revision: 1, confirm_ideas: true, items: [idea] })).status, 403);
  const restarted = await s.start();
  const status = await (await fetch(restarted.url + '/document/status')).json();
  assert.equal(status.phase, 'offered');
  assert.equal(status.offered_revision, 1);
  assert.equal((await send({ action: 'save', expected_revision: 1 })).status, 200);
  assert.deepEqual((await s.state()).core_ideas, { proposed: [idea], confirmed: false, items: [] });
});

test('v2 validates optional mascot replies without changing the answer source digest', () => {
  const seed = tree([
    node('single', { input: 'single_choice', options: [{ id: 'a', label: '邮件通知' }],
      answer: { option_ids: ['a'], text: '' }, status: 'answered' }),
    node('multi', { answer: { option_ids: ['a', 'b'], text: '' }, status: 'answered' }),
    node('text', { input: 'text', options: [], answer: { option_ids: [], text: '七天' }, status: 'answered' })
  ]);
  validateTree(seed);
  const sources = seed.nodes.map(node => node.id), digest = recommendationDigest(seed, sources);
  seed.nodes[0].options[0].reply = '好';
  seed.nodes[1].options[0].reply = '收到';
  seed.nodes[1].reply = '这几项都记下啦。';
  seed.nodes[2].reply = '🌱'.repeat(40);
  validateTree(seed);
  assert.equal(recommendationDigest(seed, sources), digest);

  for (const target of [seed.nodes[0].options[0], seed.nodes[1], seed.nodes[2]]) {
    const original = target.reply;
    for (const invalid of ['', '  ', '🌱'.repeat(41), 42, null]) {
      target.reply = invalid;
      assert.throws(() => validateTree(seed), /reply must be a nonblank string of 1–40 characters/);
    }
    target.reply = original;
  }
  seed.nodes[0].reply = '这句应写在选项里。';
  assert.throws(() => validateTree(seed), /single_choice uses option replies/);
});

test('unclear answers allow optional notes, exclude deferral and preserve existing digest encoding', () => {
  const answer = { option_ids: [], text: '', unclear: true };
  for (const input of ['text', 'single_choice', 'multi_choice']) {
    const question = node('delivery', { input });
    validateAnswer(question, answer);
    validateAnswer(question, { ...answer, text: '  哪一类通知？\n想看个例子  ' });
    assert.throws(() => validateAnswer(question, { ...answer, unclear: false }));
    assert.throws(() => validateAnswer(question, { ...answer, unclear: 'true' }), /unclear must be a boolean/);
    assert.throws(() => validateAnswer(question, { ...answer, deferred: true }), /cannot both be true/);
  }
  assert.throws(() => validateAnswer(node(), answer, false), /invalid answer fields/);

  const ordinary = { option_ids: ['a'], text: '补充' };
  const seed = tree([node('ordinary', { answer: { ...ordinary, unclear: false } }),
    node('deferred', { answer: { ...ordinary, deferred: true } }), node('unclear', { answer })]);
  assert.equal(recommendationBasis(seed, ['ordinary', 'deferred', 'unclear']), JSON.stringify([
    { id: 'ordinary', answer: ordinary },
    { id: 'deferred', answer: { ...ordinary, deferred: true } },
    { id: 'unclear', answer }
  ]));
});

async function generateTask(s, revision) {
  const control = body => s.post('/document/control', body);
  assert.equal((await control({ action: 'offer', expected_revision: revision })).status, 200);
  const saved = await control({ action: 'save', expected_revision: revision });
  assert.equal(saved.status, 200);
  const requested = await saved.json();
  const job = { expected_revision: revision + 1, job_id: requested.job_id };
  const claimed = await control({ action: 'claim', ...job });
  assert.equal(claimed.status, 200);
  const status = await claimed.json(),
    frozen = JSON.parse(readFileSync(s.file, 'utf8'));
  assert.equal(frozen.status, 'complete');
  assert.equal(frozen.revision, revision + 1);
  const chapter = renderChapter(status, frozen, 'signup', '<p>统一报名入口的方案说明。</p>');
  const source = chapter.source;
  const parts = [
    chapter,
    { source, view: 'design', html: '<article id="R1" data-kind="requirement">统一报名入口</article>' },
    { source, view: 'plan', html: '<article id="W1" data-kind="work" data-requirements="R1" data-criteria="AC1"><span data-field="status">planned</span>提供报名入口</article>' },
    { source, view: 'acceptance', html: '<article id="AC1" data-kind="criterion" data-requirements="R1"><span data-field="status">unverified</span>可以从统一入口报名</article>' }
  ];
  writeFileSync(s.document, composeDocument(status, parts, { tree: frozen }).html, 'utf8');
  assert.equal((await control({ action: 'ready', ...job })).status, 200);
  const output = await fetch(s.url + '/document');
  assert.equal(output.status, 200);
  return { frozen, chapter, html: await output.text() };
}

test('AC3 a deferred round submits and lists unresolved questions before the design chapters', async t => {
  const seed = legacyV2(),
    note = '  还要核对 <发送时间>\n保留原话  ',
    deferred = { option_ids: [], text: '', deferred: true };
  seed.nodes.push(
    node('timing', { question: '哪天开放报名？', input: 'text', options: [], depends_on: ['signup'], round: 2 }),
    node('delivery', { depends_on: ['signup'], round: 2 })
  );
  const s = await service(t, seed),
    submit = answers => s.post('/submit', { round: 2, expected_revision: seed.revision, answers }),
    answers = [
      { id: 'confirmation', answer: deferred },
      { id: 'timing', answer: { ...deferred, text: note } },
      { id: 'delivery', answer: { ...deferred, option_ids: ['a'] } }
    ];
  const before = readFileSync(s.file);
  for (const answer of [{ ...deferred, deferred: 'true' }, { ...deferred, deferred: false }]) {
    assert.equal((await submit([{ id: 'confirmation', answer }, ...answers.slice(1)])).status, 400);
    assert.deepEqual(readFileSync(s.file), before);
  }
  assert.equal((await submit(answers)).status, 200);
  const round = await (await fetch(s.url + '/wait?round=2')).json();
  assert.equal(round.status, 'answered');
  assert.deepEqual(round.answers.map(({ id, answer }) => ({ id, answer })), answers);

  const { frozen, chapter, html } = await generateTask(s, seed.revision + 1);
  assert.equal(frozen.schema_version, 2);
  const [prose, transcript] = chapter.html.split('<details class="interview">');
  assert.doesNotMatch(prose, /data-source-node/);
  assert.match(transcript, /^<summary>访谈原话（4 问）<\/summary>/);
  assert.match(transcript, /data-source-node="signup" id="decided-signup" data-kind="decision"><p><strong>问<\/strong>/);
  assert.match(transcript, /你暂选<\/strong><\/p><ul><li data-field="choice">邮件通知<\/li>/);
  assert.match(transcript, /  还要核对 &lt;发送时间&gt;\n保留原话  /);
  const list = html.match(/<section id="decisions"[\s\S]*?<\/section>/)?.[0];
  assert.match(list, /<h2>还没定的（3 件）<\/h2>/);
  assert.equal(html.match(/data-kind="question"/g).length, 3);
  for (const node of seed.nodes.slice(1)) {
    assert.equal(transcript.split(node.question).length - 1, 1);
    assert.ok(list.includes(`>${node.question}</a>`), node.question);
  }
});

test('round accepts a link to an unclear question and replaces it only after the rephrase is submitted', async t => {
  const seed = legacyV2();
  const original = seed.nodes.find(n => n.id === 'confirmation');
  original.input = 'multi_choice';
  const unclear = { option_ids: [], text: '要我确认什么？', unclear: true };
  const s = await service(t, seed);
  assert.equal((await s.post('/submit', {
    round: 2, expected_revision: seed.revision,
    answers: [{ id: 'confirmation', answer: unclear }]
  })).status, 200);
  const submitted = await (await fetch(s.url + '/wait?round=2')).json();
  assert.equal(submitted.status, 'answered');
  assert.deepEqual(submitted.answers[0].answer, unclear);
  const context = await (await fetch(s.url + '/context')).json();
  assert.deepEqual(context.recent_answers[0].unclear_options, original.options);
  assert.deepEqual(context.recent_answers[0].selected_options, []);
  assert.equal(context.earlier_decisions[0].unclear_options, undefined);

  const follow = node('confirmation-again', {
    question: '报名成功后，你希望页面上写什么？',
    input: 'text', options: [], depends_on: ['confirmation'], round: 3, rephrases: 'confirmation'
  });
  const timing = node('timing', {
    question: '哪天开放报名？', input: 'text', options: [], depends_on: ['signup'], round: 3
  });
  const publish = candidate => s.post('/round', {
    round: 3, expected_revision: submitted.revision, nodes: [candidate, timing]
  });
  const before = readFileSync(s.file);
  for (const rephrases of ['missing', 'signup', 'timing', '', null, 2]) {
    const rejected = await publish({ ...follow, rephrases });
    assert.equal(rejected.status, 400);
    assert.match((await rejected.json()).error, /rephrases/);
    assert.deepEqual(readFileSync(s.file), before);
  }
  assert.equal((await publish(follow)).status, 200);
  const pending = await s.state();
  assert.equal(pending.nodes.find(n => n.id === follow.id).rephrases, 'confirmation');
  assert.ok(chapters({ ...pending, status: 'complete' })[0].nodes.some(n => n.id === 'confirmation'));
  const sameRound = structuredClone(pending);
  sameRound.nodes.find(n => n.id === follow.id).rephrases = 'timing';
  assert.throws(() => validateTree(sameRound), /earlier round/);

  const answer = { option_ids: [], text: '报名成功，请留意页面通知。' };
  const note = { ...unclear, text: '  开放是指 <给谁看>？\n我想看个例子  ' };
  assert.equal((await s.post('/request-plan', {
    round: 3, expected_revision: pending.revision,
    answers: [{ id: follow.id, answer }, { id: timing.id, answer: note }]
  })).status, 200);
  const { frozen, chapter, html } = await generateTask(s, pending.revision + 1);
  assert.deepEqual(frozen.nodes.find(n => n.id === 'confirmation').answer, unclear);
  const replaced = interviewContext(frozen).earlier_decisions.find(d => d.id === 'confirmation');
  assert.equal(replaced.decision, 'replaced');
  assert.deepEqual(replaced.unclear_options, original.options);
  assert.deepEqual(frozen.nodes.find(n => n.id === timing.id).answer, note);
  assert.doesNotMatch(chapter.html, /data-source-node="confirmation"/);
  const transcript = chapter.html.split('<details class="interview">')[1];
  assert.match(transcript, /data-source-node="confirmation-again" id="decided-confirmation-again" data-kind="decision"><p>/);
  assert.match(transcript, /data-source-node="timing" data-pending-answer="true"/);
  assert.match(transcript, /  开放是指 &lt;给谁看&gt;？\n我想看个例子  /);
  const list = html.match(/<section id="decisions"[\s\S]*?<\/section>/)?.[0];
  assert.ok(list?.includes(`>${timing.question}</a>`));
  assert.equal(html.match(/data-kind="question"/g).length, 1);

  const deferredOld = structuredClone(frozen);
  deferredOld.nodes.find(n => n.id === 'confirmation').answer = { option_ids: [], text: '', deferred: true };
  validateTree(deferredOld);
  assert.ok(chapters(deferredOld)[0].nodes.some(n => n.id === 'confirmation' && n.answer.deferred));
});

test('rephrases accepts choice questions with written text, drops text-only intermediates upon confirmation, and annotates option-bearing choices', async t => {
  const seed = tree([
    node('clean', {
      question: '要默认开启暗色模式吗？',
      input: 'single_choice',
      options: [{ id: 'yes', label: '开启' }, { id: 'no', label: '关闭' }],
      answer: { option_ids: ['no'], text: '' },
      status: 'answered'
    }),
    node('deferred_choice', {
      question: '以后要不要多语言？',
      input: 'single_choice',
      options: [{ id: 'zh', label: '只做中文' }, { id: 'i18n', label: '支持双语' }],
      answer: { option_ids: [], text: '再想想', deferred: true },
      status: 'answered'
    }),
    node('protocol', {
      question: '工人底层走哪条协议？',
      input: 'single_choice',
      options: [{ id: 'cli', label: '复用 CLI' }, { id: 'sdk', label: '走 SDK' }],
      answer: { option_ids: [], text: '这个我还真不知道怎么挑' },
      status: 'answered'
    }),
    node('entry', {
      question: '怎么处理右侧聊天栏？',
      input: 'single_choice',
      options: [
        { id: 'drop_chat', label: '不做聊天栏；配一个终端快捷按钮' },
        { id: 'full_chat', label: '保留聊天栏' }
      ],
      answer: { option_ids: ['drop_chat'], text: '终端快捷按钮是干嘛？' },
      status: 'answered'
    })
  ]);
  const s = await service(t, seed);

  // Clean option-only choice and deferred choice must still be rejected as rephrases targets.
  for (const target of ['clean', 'deferred_choice']) {
    const res = await s.post('/round', {
      round: 2,
      expected_revision: 0,
      nodes: [
        node('bad', {
          question: '不该被允许的换问',
          input: 'single_choice',
          options: [{ id: 'x', label: '项' }],
          depends_on: [target],
          rephrases: target,
          round: 2
        })
      ]
    });
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /rephrases/);
  }

  // Round 2: rephrases both zero-option text-only (protocol) and option+text (entry).
  const r2Nodes = [
    node('protocol_r2', {
      question: '按自用两周前提再比一次，工人走哪条协议？',
      input: 'single_choice',
      options: [{ id: 'cli', label: '复用 CLI' }, { id: 'sdk', label: '走 SDK' }],
      depends_on: ['protocol'],
      chapter_id: 'protocol',
      rephrases: 'protocol',
      round: 2
    }),
    node('shortcut_r2', {
      question: '终端按钮就是一键弹 PowerShell，这类按钮留哪种？',
      input: 'single_choice',
      options: [{ id: 'keep', label: '保留' }, { id: 'none', label: '都不放' }],
      depends_on: ['entry'],
      chapter_id: 'entry',
      rephrases: 'entry',
      round: 2
    })
  ];
  assert.equal((await s.post('/round', { round: 2, expected_revision: 0, nodes: r2Nodes })).status, 200);

  // Before round 2 is confirmed (or if deferred), neither old choice is replaced or annotated.
  const pendingR2 = await s.state();
  assert.equal(replacedQuestionIds(pendingR2.nodes).size, 0);
  assert.equal(supersededBy(pendingR2.nodes).size, 0);
  const deferredR2 = structuredClone(pendingR2);
  deferredR2.nodes.find(n => n.id === 'protocol_r2').status = 'answered';
  deferredR2.nodes.find(n => n.id === 'protocol_r2').answer = { option_ids: [], text: '', deferred: true };
  assert.equal(replacedQuestionIds(deferredR2.nodes).has('protocol'), false);

  // User replies with text-only follow-up on both in round 2, then confirms options in round 3.
  assert.equal(
    (await s.post('/submit', {
      round: 2,
      expected_revision: 1,
      answers: [
        { id: 'protocol_r2', answer: { option_ids: [], text: '所以不需要看日志？' } },
        { id: 'shortcut_r2', answer: { option_ids: [], text: '感觉都可以不做，为啥要做？' } }
      ]
    })).status,
    200
  );
  const r3Nodes = [
    node('protocol_r3', {
      question: '先解个误会：CLI 一样能看实时日志，第一版怎么定？',
      input: 'single_choice',
      options: [{ id: 'cli', label: '复用 CLI 并隔成独立接口' }, { id: 'sdk', label: '直接上 SDK' }],
      depends_on: ['protocol_r2'],
      chapter_id: 'protocol',
      rephrases: 'protocol_r2',
      round: 3
    }),
    node('shortcut_r3', {
      question: '第一版干脆不放外部快捷按钮，顶栏保持干净？',
      input: 'single_choice',
      options: [{ id: 'none', label: '对，都不放' }, { id: 'folder', label: '留打开文件夹' }],
      depends_on: ['shortcut_r2'],
      chapter_id: 'entry',
      rephrases: 'shortcut_r2',
      round: 3
    })
  ];
  assert.equal((await s.post('/round', { round: 3, expected_revision: 2, nodes: r3Nodes })).status, 200);
  assert.equal(
    (await s.post('/submit', {
      round: 3,
      expected_revision: 3,
      answers: [
        { id: 'protocol_r3', answer: { option_ids: ['cli'], text: '' } },
        { id: 'shortcut_r3', answer: { option_ids: ['none'], text: '' } }
      ]
    })).status,
    200
  );

  const settled = await s.state();
  const replaced = replacedQuestionIds(settled.nodes);
  assert.deepEqual([...replaced].sort(), ['protocol', 'protocol_r2', 'shortcut_r2']);
  // Option-bearing `entry` is NEVER dropped, and its supersession chain skips replaced `shortcut_r2` to `shortcut_r3`.
  assert.equal(replaced.has('entry'), false);
  assert.deepEqual(supersededBy(settled.nodes).get('entry')?.map(n => n.id), ['shortcut_r3']);

  // Reopening protocol_r3 dynamically restores protocol_r2 without mutating historical answers.
  const reopened = structuredClone(settled);
  reopened.nodes.find(n => n.id === 'protocol_r3').status = 'needs_review';
  assert.equal(replacedQuestionIds(reopened.nodes).has('protocol_r2'), false);
  assert.equal(replacedQuestionIds(reopened.nodes).has('protocol'), true);

  // Freeze, render chapters, compose document and export manifest; verify followup note survives validation.
  const control = payload => s.post('/document/control', payload);
  assert.equal((await control({ action: 'offer', expected_revision: 4 })).status, 200);
  assert.equal((await control({ action: 'save', expected_revision: 4 })).status, 200);
  let status = await (await fetch(s.url + '/document/status')).json();
  const job = { expected_revision: 5, job_id: status.job_id };
  assert.equal((await control({ action: 'claim', ...job })).status, 200);
  status = await (await fetch(s.url + '/document/status')).json();
  const frozen = await s.state();

  const chClean = renderChapter(status, frozen, 'clean', '<p>主题设置。</p>');
  const chDeferred = renderChapter(status, frozen, 'deferred_choice', '<p>多语言待定。</p>');
  const chProtocol = renderChapter(status, frozen, 'protocol', '<p>工人协议。</p>');
  const chEntry = renderChapter(status, frozen, 'entry', '<p>主界面入口。</p>');

  assert.doesNotMatch(chProtocol.html, /data-source-node="protocol"/);
  assert.doesNotMatch(chProtocol.html, /data-source-node="protocol_r2"/);
  assert.match(chProtocol.html, /data-source-node="protocol_r3"/);
  assert.match(chEntry.html, /data-source-node="entry"/);
  assert.doesNotMatch(chEntry.html, /data-source-node="shortcut_r2"/);
  assert.match(chEntry.html, /data-field="followup"/);
  assert.ok(chEntry.html.includes(followupNote(r3Nodes[1])));

  const source = chEntry.source;
  const partsDir = join(s.root, 'parts');
  const statusFile = join(s.root, 'status.json');
  writeFileSync(statusFile, JSON.stringify(status, null, 2) + '\n', 'utf8');
  const allParts = {
    'ch-clean.json': chClean,
    'ch-deferred.json': chDeferred,
    'ch-protocol.json': chProtocol,
    'ch-entry.json': chEntry,
    'design.json': { source, view: 'design', html: '<article id="R1" data-kind="requirement">精简主界面与协议</article>' },
    'plan.json': {
      source,
      view: 'plan',
      html: '<article id="W1" data-kind="work" data-requirements="R1" data-criteria="AC1" data-questions="deferred-deferred_choice" data-decisions="decided-entry decided-protocol_r3"><span data-field="status">planned</span>实现主界面和工人驱动</article><article id="W2" data-kind="work" data-depends="W1" data-requirements="R1" data-criteria="AC1" data-decisions="decided-shortcut_r3"><span data-field="status">planned</span>确认顶栏按钮收口</article>'
    },
    'acceptance.json': { source, view: 'acceptance', html: '<article id="AC1" data-kind="criterion" data-requirements="R1"><span data-field="status">unverified</span>主界面无快捷按钮且复用 CLI<span data-field="evidence" data-evidence="screenshot">证据：主界面截图</span></article>' }
  };
  const { mkdirSync } = await import('node:fs');
  mkdirSync(partsDir, { recursive: true });
  for (const [name, payload] of Object.entries(allParts))
    writeFileSync(join(partsDir, name), JSON.stringify(payload, null, 2) + '\n', 'utf8');
  const composer = fileURLToPath(new URL('../scripts/compose-document.mjs', import.meta.url));
  await run(process.execPath, [composer, '--context', statusFile, '--tree', s.file, '--parts', partsDir]);
  const manifest = JSON.parse(readFileSync(join(s.root, 'task.manifest.json'), 'utf8'));
  const w1 = manifest.packs.find(p => p.id === 'W1');
  const entryDecision = w1.decisions.find(d => d.question === '怎么处理右侧聊天栏？');
  assert.ok(entryDecision, 'option-bearing decision must be preserved');
  assert.match(entryDecision.decision, /不做聊天栏/);
  assert.match(entryDecision.decision, /后续第 3 轮追问已定：「第一版干脆不放外部快捷按钮，顶栏保持干净？」，两处冲突时以那条为准。/);
  // Even though W1 only cited decided-entry and W2 cited decided-shortcut_r3, W1 automatically carries shortcut_r3's full answer.
  const carried = w1.decisions.find(d => d.question === '第一版干脆不放外部快捷按钮，顶栏保持干净？');
  assert.ok(carried, 'superseded decision pack must auto-carry the final resolution');
  assert.match(carried.decision, /对，都不放/);
  assert.equal(w1.decisions.some(d => d.decision.includes('这个我还真不知道怎么挑')), false);
  assert.equal(w1.decisions.some(d => d.decision.includes('感觉都可以不做')), false);

  // Tampering 1: stripping the code-generated followup note fails both compose-document and validateDocument (ready/preview).
  const tampered = structuredClone(chEntry);
  tampered.html = tampered.html.replace(/<p class="decision-followup"[^>]*>.*?<\/p>/, '');
  writeFileSync(join(partsDir, 'ch-entry.json'), JSON.stringify(tampered, null, 2) + '\n', 'utf8');
  await assert.rejects(
    run(process.execPath, [composer, '--context', statusFile, '--tree', s.file, '--parts', partsDir]),
    /decision does not match a confirmed frozen answer/
  );
  const badHtml = readFileSync(s.document, 'utf8').replace(/<p class="decision-followup"[^>]*>.*?<\/p>/, '');
  const badPreview = s.document + '.preview.html';
  writeFileSync(badPreview, badHtml.replace('<article id="topic-', '<article data-chapter-ready="true" id="topic-'), 'utf8');
  assert.throws(() => validateDocument(badPreview, frozen, status.job_id, { partial: true, chapterId: 'entry' }), /decision does not match/);

  // Tampering 2: merging followup text into data-field="answer" OR nesting data-field="followup" inside answer must fail.
  const merged = structuredClone(chEntry);
  merged.html = merged.html
    .replace(
      /<div class="frozen-answer" data-field="answer">(.*?)<\/div><p class="decision-followup" data-field="followup">(.*?)<\/p>/,
      '<div class="frozen-answer" data-field="answer">$1\n$2</div>'
    );
  writeFileSync(join(partsDir, 'ch-entry.json'), JSON.stringify(merged, null, 2) + '\n', 'utf8');
  await assert.rejects(
    run(process.execPath, [composer, '--context', statusFile, '--tree', s.file, '--parts', partsDir]),
    /decision does not match a confirmed frozen answer/
  );
  const nested = structuredClone(chEntry);
  nested.html = nested.html.replace(
    /<div class="frozen-answer" data-field="answer">(.*?)<\/div><p class="decision-followup" data-field="followup">(.*?)<\/p>/,
    '<div class="frozen-answer" data-field="answer">$1<p class="decision-followup" data-field="followup">$2</p></div>'
  );
  writeFileSync(join(partsDir, 'ch-entry.json'), JSON.stringify(nested, null, 2) + '\n', 'utf8');
  await assert.rejects(
    run(process.execPath, [composer, '--context', statusFile, '--tree', s.file, '--parts', partsDir]),
    /decision does not match a confirmed frozen answer/
  );

  // Tampering 3: moving chEntry's decisions into chClean's chapter must fail both preview and final validation.
  const entryDecisionsBlock = chEntry.html.match(/<section data-source-node="entry"[\s\S]*<\/section>/)[0];
  const emptyEntry = structuredClone(chEntry);
  emptyEntry.html = emptyEntry.html.replace(entryDecisionsBlock, '');
  const stuffedClean = structuredClone(chClean);
  stuffedClean.html = stuffedClean.html.replace('</div></details>', '\n' + entryDecisionsBlock + '</div></details>');
  writeFileSync(join(partsDir, 'ch-entry.json'), JSON.stringify(emptyEntry, null, 2) + '\n', 'utf8');
  writeFileSync(join(partsDir, 'ch-clean.json'), JSON.stringify(stuffedClean, null, 2) + '\n', 'utf8');
  await assert.rejects(
    run(process.execPath, [composer, '--context', statusFile, '--tree', s.file, '--parts', partsDir]),
    /decided-entry: decision does not match a confirmed frozen answer/
  );
  writeFileSync(join(partsDir, 'ch-clean.json'), JSON.stringify(chClean, null, 2) + '\n', 'utf8');

  // An unassigned interview answer must not drag a later package's decision into W1.
  writeFileSync(join(partsDir, 'ch-entry.json'), JSON.stringify(chEntry, null, 2) + '\n', 'utf8');
  writeFileSync(
    join(partsDir, 'plan.json'),
    JSON.stringify(
      {
        source,
        view: 'plan',
        html: '<article id="W1" data-kind="work" data-requirements="R1" data-criteria="AC1" data-questions="deferred-deferred_choice" data-decisions="decided-protocol_r3"><span data-field="status">planned</span>实现主界面和工人驱动</article><article id="W2" data-kind="work" data-depends="W1" data-requirements="R1" data-criteria="AC1" data-decisions="decided-shortcut_r3"><span data-field="status">planned</span>确认顶栏按钮收口</article>'
      },
      null,
      2
    ) + '\n',
    'utf8'
  );
  await run(process.execPath, [composer, '--context', statusFile, '--tree', s.file, '--parts', partsDir]);
  const defaultManifest = JSON.parse(readFileSync(join(s.root, 'task.manifest.json'), 'utf8'));
  const defaultW1 = defaultManifest.packs.find(p => p.id === 'W1');
  assert.equal(defaultW1.decisions.some(d => d.question === '怎么处理右侧聊天栏？'), false);
  assert.equal(defaultW1.decisions.some(d => d.question === '第一版干脆不放外部快捷按钮，顶栏保持干净？'), false);

  // Tampering 4: dropping an entire confirmed decision section (even if unreferenced) must fail completeness validation.
  const dropped = structuredClone(chProtocol);
  dropped.html = dropped.html.replace(/<section data-source-node="protocol_r3"[\s\S]*?<\/section>/, '');
  writeFileSync(join(partsDir, 'ch-protocol.json'), JSON.stringify(dropped, null, 2) + '\n', 'utf8');
  await assert.rejects(
    run(process.execPath, [composer, '--context', statusFile, '--tree', s.file, '--parts', partsDir]),
    /decided-protocol_r3: missing confirmed frozen answer/
  );

  // Tampering 5: stripping the ENTIRE interview transcript block from ALL chapters on a rephrases tree must STILL fail --parts!
  for (const [name, payload] of Object.entries(allParts)) {
    if (!name.startsWith('ch-')) continue;
    const stripped = structuredClone(payload);
    stripped.html = '<div class="writer-explanation"><p>只留说明，删光访谈原话。</p></div>';
    writeFileSync(join(partsDir, name), JSON.stringify(stripped, null, 2) + '\n', 'utf8');
  }
  await assert.rejects(
    run(process.execPath, [composer, '--context', statusFile, '--tree', s.file, '--parts', partsDir]),
    /missing confirmed frozen answer/
  );
});

test('rephrases edge cases: review propagation, in-flight request-plan, branching, guidance/context, historical compat and cross-chapter roots', async t => {
  // 1. publishRound requires rephrases to appear in depends_on; reopen propagates across rephrases; reverse impact flags siblings.
  const base = tree([
    node('a', {
      question: '保留快捷按钮吗？',
      input: 'single_choice',
      options: [{ id: 'keep', label: '保留' }, { id: 'drop', label: '取消' }],
      answer: { option_ids: ['keep'], text: '按钮干嘛用？' },
      status: 'answered',
      round: 1
    }),
    node('other', {
      question: '无关根题',
      input: 'text',
      options: [],
      answer: { option_ids: [], text: '确定' },
      status: 'answered',
      round: 1
    })
  ]);
  assert.throws(
    () =>
      publishRound(base, {
        round: 2,
        expected_revision: 0,
        nodes: [
          node('orphan_rephrase', {
            question: '只依赖 other 却换问 a',
            input: 'single_choice',
            options: [{ id: 'drop', label: '取消' }],
            depends_on: ['other'],
            rephrases: 'a',
            round: 2
          })
        ]
      }),
    /rephrases must also appear in depends_on/
  );

  // Sibling `color` depends on `a` (answered in R2); R3 `refine_a` rephrases `a` -> `color` must become needs_review,
  // and recommendations citing `a` become stale while /context exposes rephrases & superseded_by.
  let cur = publishRound(base, {
    round: 2,
    expected_revision: 0,
    nodes: [
      node('color', {
        question: '快捷按钮什么颜色？',
        input: 'single_choice',
        options: [{ id: 'blue', label: '蓝色' }, { id: 'gray', label: '灰色' }],
        depends_on: ['a'],
        chapter_id: 'a',
        recommendation: { option_ids: ['blue'], reason: '沿用保留按钮的设定', source_ids: ['a'] },
        round: 2
      })
    ]
  });
  cur = submitRound(cur, {
    round: 2,
    expected_revision: cur.revision,
    answers: [{ id: 'color', answer: { option_ids: ['blue'], text: '' } }]
  });
  assert.equal(recommendationView(cur, cur.nodes.find(n => n.id === 'color')).stale, false);

  cur = publishRound(cur, {
    round: 3,
    expected_revision: cur.revision,
    nodes: [
      node('refine_a', {
        question: '快捷按钮最后怎么处理？',
        input: 'single_choice',
        options: [{ id: 'keep', label: '保留' }, { id: 'drop', label: '取消' }],
        depends_on: ['a'],
        chapter_id: 'a',
        rephrases: 'a',
        round: 3
      })
    ]
  });
  cur = submitRound(cur, {
    round: 3,
    expected_revision: cur.revision,
    answers: [{ id: 'refine_a', answer: { option_ids: ['drop'], text: '' } }]
  });
  assert.equal(cur.nodes.find(n => n.id === 'color').status, 'needs_review');
  assert.equal(recommendationView(cur, cur.nodes.find(n => n.id === 'color')).stale, true);
  assert.deepEqual(recommendationView(cur, cur.nodes.find(n => n.id === 'color')).option_ids, []);

  // Reopening `a` marks `refine_a` needs_review even if an old tree lacked `a` in `refine_a.depends_on`.
  const legacyNoDep = structuredClone(cur);
  legacyNoDep.nodes.find(n => n.id === 'color').status = 'answered';
  legacyNoDep.nodes.find(n => n.id === 'refine_a').depends_on = ['other'];
  legacyNoDep.nodes.find(n => n.id === 'refine_a').chapter_id = 'other';
  const reopenedLegacy = reopenDecision(legacyNoDep, { id: 'a', expected_revision: legacyNoDep.revision });
  assert.equal(reopenedLegacy.nodes.find(n => n.id === 'refine_a').status, 'needs_review');

  const ctx = interviewContext(cur);
  assert.deepEqual(ctx.decision_index.find(d => d.id === 'a').superseded_by, ['refine_a']);
  assert.equal(ctx.recent_answers.find(d => d.id === 'refine_a').rephrases, 'a');

  // 2. Same-round conflict (D + B both answered in R2): confirming B must still mark D needs_review.
  let sameRoundTree = publishRound(base, {
    round: 2,
    expected_revision: 0,
    nodes: [
      node('d_same', {
        question: '按钮颜色？',
        input: 'single_choice',
        options: [{ id: 'blue', label: '蓝色' }],
        depends_on: ['a'],
        chapter_id: 'a',
        round: 2
      }),
      node('b_same', {
        question: '按钮最后保留吗？',
        input: 'single_choice',
        options: [{ id: 'drop', label: '取消' }],
        depends_on: ['a'],
        chapter_id: 'a',
        rephrases: 'a',
        round: 2
      })
    ]
  });
  sameRoundTree = submitRound(sameRoundTree, {
    round: 2,
    expected_revision: sameRoundTree.revision,
    answers: [
      { id: 'd_same', answer: { option_ids: ['blue'], text: '' } },
      { id: 'b_same', answer: { option_ids: ['drop'], text: '' } }
    ]
  });
  assert.equal(sameRoundTree.nodes.find(n => n.id === 'd_same').status, 'needs_review');
  assert.equal(sameRoundTree.nodes.find(n => n.id === 'b_same').status, 'answered');

  // Reverting confirmed B to deferred via webpage flow (/reopen then /decision) must mark D needs_review on /reopen!
  sameRoundTree = editDecision(sameRoundTree, {
    id: 'd_same',
    expected_revision: sameRoundTree.revision,
    answer: { option_ids: ['blue'], text: '' }
  });
  assert.equal(sameRoundTree.nodes.find(n => n.id === 'd_same').status, 'answered');
  const reopenedB = reopenDecision(sameRoundTree, {
    id: 'b_same',
    expected_revision: sameRoundTree.revision
  });
  assert.equal(reopenedB.nodes.find(n => n.id === 'd_same').status, 'needs_review');
  const deferredAfterReopen = editDecision(reopenedB, {
    id: 'b_same',
    expected_revision: reopenedB.revision,
    answer: { option_ids: [], text: '', deferred: true }
  });
  assert.equal(deferredAfterReopen.nodes.find(n => n.id === 'd_same').status, 'needs_review');

  // Publishing a new follow-up C on a text-only intermediate B makes B in-flight and marks D needs_review.
  let pubTree = publishRound(base, {
    round: 2,
    expected_revision: 0,
    nodes: [
      node('d_pub', {
        question: '按钮样式？',
        input: 'single_choice',
        options: [{ id: 'flat', label: '扁平' }],
        depends_on: ['a'],
        chapter_id: 'a',
        round: 2
      }),
      node('b_pub', {
        question: '解释按钮',
        input: 'single_choice',
        options: [{ id: 'drop', label: '取消' }],
        depends_on: ['a'],
        chapter_id: 'a',
        rephrases: 'a',
        round: 2
      })
    ]
  });
  pubTree = submitRound(pubTree, {
    round: 2,
    expected_revision: pubTree.revision,
    answers: [
      { id: 'd_pub', answer: { option_ids: ['flat'], text: '' } },
      { id: 'b_pub', answer: { option_ids: [], text: '还是没懂' } }
    ]
  });
  pubTree = editDecision(pubTree, {
    id: 'd_pub',
    expected_revision: pubTree.revision,
    answer: { option_ids: ['flat'], text: '' }
  });
  pubTree = publishRound(pubTree, {
    round: 3,
    expected_revision: pubTree.revision,
    nodes: [
      node('c_pub', {
        question: '再解释按钮',
        input: 'single_choice',
        options: [{ id: 'drop', label: '取消' }],
        depends_on: ['b_pub'],
        chapter_id: 'a',
        rephrases: 'b_pub',
        round: 3
      })
    ]
  });
  assert.equal(pubTree.nodes.find(n => n.id === 'd_pub').status, 'needs_review');

  // Unrelated replaced branch (A -> D replaced by E): confirming B (rephrases A) propagates through replaced D to E!
  let twoBranch = publishRound(base, {
    round: 2,
    expected_revision: 0,
    nodes: [
      node('d_old', {
        question: '按钮放哪边？',
        input: 'single_choice',
        options: [{ id: 'left', label: '左边' }],
        depends_on: ['a'],
        chapter_id: 'a',
        round: 2
      })
    ]
  });
  twoBranch = submitRound(twoBranch, {
    round: 2,
    expected_revision: twoBranch.revision,
    answers: [{ id: 'd_old', answer: { option_ids: [], text: '不太懂' } }]
  });
  twoBranch = publishRound(twoBranch, {
    round: 3,
    expected_revision: twoBranch.revision,
    nodes: [
      node('e_live', {
        question: '按钮放左还是放右？',
        input: 'single_choice',
        options: [{ id: 'left', label: '左边' }],
        depends_on: ['d_old'],
        chapter_id: 'a',
        rephrases: 'd_old',
        round: 3
      })
    ]
  });
  twoBranch = submitRound(twoBranch, {
    round: 3,
    expected_revision: twoBranch.revision,
    answers: [{ id: 'e_live', answer: { option_ids: ['left'], text: '' } }]
  });
  twoBranch = publishRound(twoBranch, {
    round: 4,
    expected_revision: twoBranch.revision,
    nodes: [
      node('b_cancel', {
        question: '按钮干脆取消？',
        input: 'single_choice',
        options: [{ id: 'drop', label: '取消' }],
        depends_on: ['a'],
        chapter_id: 'a',
        rephrases: 'a',
        round: 4
      })
    ]
  });
  twoBranch = submitRound(twoBranch, {
    round: 4,
    expected_revision: twoBranch.revision,
    answers: [{ id: 'b_cancel', answer: { option_ids: ['drop'], text: '' } }]
  });
  assert.equal(twoBranch.nodes.find(n => n.id === 'd_old').status, 'answered');
  assert.equal(twoBranch.nodes.find(n => n.id === 'e_live').status, 'needs_review');

  // Same-round unrelated F.rephrases=E (deferred) must NOT shield E when B.rephrases=A confirms!
  let twoBranchSame = publishRound(base, {
    round: 2,
    expected_revision: 0,
    nodes: [
      node('d_old', {
        question: '按钮放哪边？',
        input: 'single_choice',
        options: [{ id: 'left', label: '左边' }],
        depends_on: ['a'],
        chapter_id: 'a',
        round: 2
      })
    ]
  });
  twoBranchSame = submitRound(twoBranchSame, {
    round: 2,
    expected_revision: twoBranchSame.revision,
    answers: [{ id: 'd_old', answer: { option_ids: [], text: '不太懂' } }]
  });
  twoBranchSame = publishRound(twoBranchSame, {
    round: 3,
    expected_revision: twoBranchSame.revision,
    nodes: [
      node('e_live', {
        question: '按钮放左还是放右？',
        input: 'single_choice',
        options: [{ id: 'left', label: '左边' }],
        depends_on: ['d_old'],
        chapter_id: 'a',
        rephrases: 'd_old',
        round: 3
      })
    ]
  });
  twoBranchSame = submitRound(twoBranchSame, {
    round: 3,
    expected_revision: twoBranchSame.revision,
    answers: [{ id: 'e_live', answer: { option_ids: ['left'], text: '左边具体放哪？' } }]
  });
  twoBranchSame = publishRound(twoBranchSame, {
    round: 4,
    expected_revision: twoBranchSame.revision,
    nodes: [
      node('b_cancel', {
        question: '按钮干脆取消？',
        input: 'single_choice',
        options: [{ id: 'drop', label: '取消' }],
        depends_on: ['a'],
        chapter_id: 'a',
        rephrases: 'a',
        round: 4
      }),
      node('f_defer', {
        question: '左边顶部还是底部？',
        input: 'single_choice',
        options: [{ id: 'top', label: '顶部' }],
        depends_on: ['e_live'],
        chapter_id: 'a',
        rephrases: 'e_live',
        round: 4
      })
    ]
  });
  twoBranchSame = submitRound(twoBranchSame, {
    round: 4,
    expected_revision: twoBranchSame.revision,
    answers: [
      { id: 'b_cancel', answer: { option_ids: ['drop'], text: '' } },
      { id: 'f_defer', answer: { option_ids: [], text: '', deferred: true } }
    ]
  });
  assert.equal(twoBranchSame.nodes.find(n => n.id === 'e_live').status, 'needs_review');
  assert.equal(twoBranchSame.nodes.find(n => n.id === 'f_defer').status, 'needs_review');

  // Diamond graph: D depends on A; B (rephrases A) depends on A and D; C (rephrases B) confirms ->
  // D becomes needs_review, while B and newly submitted C remain answered.
  let diamond = publishRound(base, {
    round: 2,
    expected_revision: 0,
    nodes: [
      node('d', {
        question: '按钮样式？',
        input: 'single_choice',
        options: [{ id: 'flat', label: '扁平' }],
        depends_on: ['a'],
        chapter_id: 'a',
        round: 2
      })
    ]
  });
  diamond = submitRound(diamond, {
    round: 2,
    expected_revision: diamond.revision,
    answers: [{ id: 'd', answer: { option_ids: ['flat'], text: '' } }]
  });
  diamond = publishRound(diamond, {
    round: 3,
    expected_revision: diamond.revision,
    nodes: [
      node('b', {
        question: '过渡追问 B',
        input: 'single_choice',
        options: [{ id: 'drop', label: '取消' }],
        depends_on: ['a', 'd'],
        chapter_id: 'a',
        rephrases: 'a',
        round: 3
      })
    ]
  });
  diamond = submitRound(diamond, {
    round: 3,
    expected_revision: diamond.revision,
    answers: [{ id: 'b', answer: { option_ids: [], text: '还是没懂' } }]
  });
  // Answering b changes a's effective resolution, so d is marked needs_review; user reconfirms d before round 4.
  assert.equal(diamond.nodes.find(n => n.id === 'd').status, 'needs_review');
  diamond = editDecision(diamond, {
    id: 'd',
    expected_revision: diamond.revision,
    answer: { option_ids: ['flat'], text: '' }
  });
  diamond = publishRound(diamond, {
    round: 4,
    expected_revision: diamond.revision,
    nodes: [
      node('c', {
        question: '最终追问 C',
        input: 'single_choice',
        options: [{ id: 'drop', label: '取消' }],
        depends_on: ['b'],
        chapter_id: 'a',
        rephrases: 'b',
        round: 4
      })
    ]
  });
  diamond = submitRound(diamond, {
    round: 4,
    expected_revision: diamond.revision,
    answers: [{ id: 'c', answer: { option_ids: ['drop'], text: '' } }]
  });
  assert.equal(diamond.nodes.find(n => n.id === 'd').status, 'needs_review');
  assert.equal(diamond.nodes.find(n => n.id === 'b').status, 'answered');
  assert.equal(diamond.nodes.find(n => n.id === 'c').status, 'answered');

  // 3. In-flight intermediate (A -> B text-only -> C deferred via request-plan):
  // A must NOT cite B as settled, AND B must NOT leak into confirmed decisions.
  const inflight = tree([
    node('a', {
      question: 'A 题',
      input: 'single_choice',
      options: [{ id: 'x', label: '选 X' }],
      answer: { option_ids: ['x'], text: 'X 是啥？' },
      status: 'answered',
      round: 1
    }),
    node('b', {
      question: 'B 解释',
      input: 'single_choice',
      options: [{ id: 'x', label: '选 X' }],
      answer: { option_ids: [], text: '我还是没懂' },
      depends_on: ['a'],
      rephrases: 'a',
      status: 'answered',
      round: 2
    }),
    node('c', {
      question: 'C 再解释',
      input: 'single_choice',
      options: [{ id: 'x', label: '选 X' }],
      answer: { option_ids: [], text: '', deferred: true },
      depends_on: ['b'],
      rephrases: 'b',
      status: 'answered',
      round: 3
    })
  ]);
  inflight.current_round = 3;
  assert.equal(supersededBy(inflight.nodes).has('a'), false);
  assert.equal(inFlightQuestionIds(inflight.nodes).has('b'), true);
  assert.equal(expectedDecisionsForTree(inflight).has('decided-b'), false);

  // 4. Branching refinements on the same parent: exact order and followupNote text are independent of publish array order.
  const branchNodes = order => [
    node('a', {
      question: '原题 A',
      input: 'single_choice',
      options: [{ id: 'x', label: '原选' }],
      answer: { option_ids: ['x'], text: '两个细节没懂' },
      status: 'answered',
      round: 1
    }),
    ...order.map(([id, question]) =>
      node(id, {
        question,
        input: 'single_choice',
        options: [{ id: 'ok', label: '定下' }],
        answer: { option_ids: ['ok'], text: '' },
        depends_on: ['a'],
        rephrases: 'a',
        status: 'answered',
        round: 2
      })
    )
  ];
  const order1 = supersededBy(branchNodes([['b1', '细节一'], ['b2', '细节二']])).get('a');
  const order2 = supersededBy(branchNodes([['b2', '细节二'], ['b1', '细节一']])).get('a');
  assert.deepEqual(order1.map(n => n.id), ['b1', 'b2']);
  assert.deepEqual(order2.map(n => n.id), ['b1', 'b2']);
  assert.equal(followupNote(order1), followupNote(order2));

  // 5. Historical compatibility (single-hop AND multi-hop A -> B(clean option-only) -> C):
  // Dead edge B -> C stops traversal at B so A points to B (never C), and recommendations citing [A, B] stay fresh.
  const hist = tree([
    node('a', {
      question: '历史题 A',
      input: 'single_choice',
      options: [{ id: 'x', label: '选 X' }],
      answer: { option_ids: ['x'], text: '' },
      status: 'answered',
      round: 1
    }),
    node('b', {
      question: '历史换问 B',
      input: 'single_choice',
      options: [{ id: 'y', label: '选 Y' }],
      answer: { option_ids: ['y'], text: '' },
      depends_on: ['a'],
      rephrases: 'a',
      status: 'answered',
      round: 2
    })
  ]);
  hist.current_round = 2;
  assert.equal(supersededBy(hist.nodes).has('a'), false);

  const multiHop = tree([
    node('a', {
      question: 'A 题',
      input: 'single_choice',
      options: [{ id: 'x', label: '选 X' }],
      answer: { option_ids: ['x'], text: '问一下' },
      status: 'answered',
      round: 1
    }),
    node('b', {
      question: 'B 题（已改回纯选项）',
      input: 'single_choice',
      options: [{ id: 'y', label: '选 Y' }],
      answer: { option_ids: ['y'], text: '' },
      depends_on: ['a'],
      rephrases: 'a',
      status: 'answered',
      round: 2
    }),
    node('c', {
      question: 'C 题（历史失效边）',
      input: 'single_choice',
      options: [{ id: 'z', label: '选 Z' }],
      answer: { option_ids: ['z'], text: '' },
      depends_on: ['b'],
      rephrases: 'b',
      status: 'answered',
      round: 3
    }),
    node('d', {
      question: '基于 A 和 B 的新推荐题',
      input: 'single_choice',
      options: [{ id: 'ok', label: '好' }],
      depends_on: ['a', 'b'],
      recommendation: { option_ids: ['ok'], reason: '结合 A 与 B', source_ids: ['a', 'b'] },
      status: 'pending',
      round: 4
    })
  ]);
  multiHop.current_round = 4;
  multiHop.nodes[3].recommendation.source_digest = recommendationDigest(multiHop, ['a', 'b']);
  assert.deepEqual(supersededBy(multiHop.nodes).get('a')?.map(n => n.id), ['b']);
  assert.equal(supersededBy(multiHop.nodes).has('b'), false);
  assert.deepEqual(interviewContext(multiHop).decision_index.find(x => x.id === 'a').superseded_by, ['b']);
  assert.equal(recommendationView(multiHop, multiHop.nodes[3]).stale, false);

  // Replaced text-only/unclear A paired with its confirmed replacement B in source_ids must also stay fresh (stale: false).
  const replacedFresh = structuredClone(multiHop);
  replacedFresh.nodes[0].answer = { option_ids: [], text: '不太懂' };
  replacedFresh.nodes[3].recommendation.source_digest = recommendationDigest(replacedFresh, ['a', 'b']);
  assert.equal(recommendationView(replacedFresh, replacedFresh.nodes[3]).stale, false);

  // Legacy 737d3a4-style HTMLs (including option+text edited A + B AND cross-chapter unclear->deferred without A anchor) pass validateDocument.
  const legacyFrozen = structuredClone(hist);
  legacyFrozen.status = 'complete';
  const legacyDir = mkdtempSync(join(tmpdir(), 'grow-legacy-737-'));
  try {
    const legacyHtml = join(legacyDir, 'task.html');
    const anchorA = chapters(legacyFrozen)[0].anchor;
    writeFileSync(
      legacyHtml,
      `<main data-task-record data-revision="r1" data-source-session="${legacyFrozen.session_id}" data-source-revision="0" data-source-digest="${fingerprint(legacyFrozen)}"><section id="design-view"><article id="${anchorA}"><details class="interview"><div class="interview-answers"><section data-source-node="a"><p>旧版原话</p></section></div></details></article><p id="R1" data-kind="requirement">需求</p></section><section id="plan-view"><p id="W1" data-kind="work">开发</p></section><section id="acceptance-view"><p id="AC1" data-kind="criterion">验收</p></section></main>`,
      'utf8'
    );
    assert.doesNotThrow(() => validateDocument(legacyHtml, legacyFrozen));

    // Legacy 737d3a4 case B: A edited to option+text + B reconfirmed, no decision IDs in old HTML.
    const legacyOptText = structuredClone(legacyFrozen);
    legacyOptText.nodes[0].answer = { option_ids: ['x'], text: '历史补充' };
    const legacyOptHtml = join(legacyDir, 'task-opt.html');
    writeFileSync(
      legacyOptHtml,
      `<main data-task-record data-revision="r1" data-source-session="${legacyOptText.session_id}" data-source-revision="0" data-source-digest="${fingerprint(legacyOptText)}"><section id="design-view"><article id="${anchorA}"><details class="interview"><div class="interview-answers"><section data-source-node="a"><p>旧版原话</p></section></div></details></article><p id="R1" data-kind="requirement">需求</p></section><section id="plan-view"><p id="W1" data-kind="work">开发</p></section><section id="acceptance-view"><p id="AC1" data-kind="criterion">验收</p></section></main>`,
      'utf8'
    );
    assert.doesNotThrow(() => validateDocument(legacyOptHtml, legacyOptText));

    // Legacy 737d3a4 case C: cross-chapter unclear->deferred old HTML containing only chapter X (no moved_to chapter A),
    // even when prose code examples or HTML comments mention `data-kind="decision"` or `data-decision-contract="v2"`.
    const legacyCross = tree([
      node('a', { question: '根 A', input: 'single_choice', options: [{ id: 'x', label: 'X' }], answer: { option_ids: [], text: '不懂', unclear: true }, chapter_id: 'a', status: 'answered', round: 1 }),
      node('x', { question: '根 X', input: 'text', options: [], answer: { option_ids: [], text: '确定 X' }, chapter_id: 'x', status: 'answered', round: 1 }),
      node('b', { question: '并入 X', input: 'single_choice', options: [{ id: 'ok', label: '好' }], answer: { option_ids: [], text: '补充原话', deferred: true }, depends_on: ['a', 'x'], rephrases: 'a', chapter_id: 'x', status: 'answered', round: 2 })
    ]);
    legacyCross.current_round = 2;
    legacyCross.status = 'complete';
    const anchorX = chapters(legacyCross).find(c => c.id === 'x').anchor;
    const legacyCrossHtml = join(legacyDir, 'task-cross.html');
    writeFileSync(
      legacyCrossHtml,
      `<main data-task-record data-revision="r1" data-source-session="${legacyCross.session_id}" data-source-revision="0" data-source-digest="${fingerprint(legacyCross)}"><!-- data-decision-contract="v2" --><section id="design-view"><article id="${anchorX}"><p>示例：<code>&lt;section data-kind="decision"&gt;</code></p><details class="interview"><div class="interview-answers"><section data-source-node="x"><p>旧版 X</p></section></div></details></article><p id="R1" data-kind="requirement">需求</p></section><section id="plan-view"><p id="W1" data-kind="work">开发</p></section><section id="acceptance-view"><p id="AC1" data-kind="criterion">验收</p></section></main>`,
      'utf8'
    );
    assert.doesNotThrow(() => validateDocument(legacyCrossHtml, legacyCross));

    // Modern v2 document with deferred-only rephrase must reject stripping `<details class="interview">` (preserving verbatim note).
    const deferredOnly = tree([
      node('a', { question: '根 A', input: 'single_choice', options: [{ id: 'x', label: 'X' }], answer: { option_ids: [], text: '不懂', unclear: true }, chapter_id: 'a', status: 'answered', round: 1 }),
      node('b', { question: '换问 A', input: 'single_choice', options: [{ id: 'x', label: 'X' }], answer: { option_ids: [], text: '保留这段待定补充', deferred: true }, depends_on: ['a'], rephrases: 'a', chapter_id: 'a', status: 'answered', round: 2 })
    ]);
    deferredOnly.current_round = 2;
    deferredOnly.status = 'complete';
    const defAnchor = chapters(deferredOnly)[0].anchor;
    const defHtml = join(legacyDir, 'task-def-stripped.html');
    writeFileSync(
      defHtml,
      `<main data-source-session="${deferredOnly.session_id}" data-source-revision="0" data-source-digest="${fingerprint(deferredOnly)}" data-decision-contract="v2" data-task-record data-revision="r1"><section id="design-view"><article id="${defAnchor}"><div class="writer-explanation"><p>只留说明，删掉访谈原话</p></div></article><p id="R1" data-kind="requirement">需求</p></section><section id="plan-view"><p id="W1" data-kind="work">开发</p></section><section id="acceptance-view"><p id="AC1" data-kind="criterion">验收</p></section></main>`,
      'utf8'
    );
    assert.throws(() => validateDocument(defHtml, deferredOnly), /b: missing frozen interview answer/);
  } finally {
    rmSync(legacyDir, { recursive: true, force: true });
  }

  // 6. Cross-chapter replacement keeps root A's chapter anchor and /context chapter_id (both confirmed AND unclear->deferred).
  const cross = tree([
    node('a', {
      question: '根题 A',
      input: 'single_choice',
      options: [{ id: 'x', label: '选 X' }],
      answer: { option_ids: [], text: '没看懂' },
      chapter_id: 'a',
      status: 'answered',
      round: 1
    }),
    node('x', {
      question: '根题 X',
      input: 'text',
      options: [],
      answer: { option_ids: [], text: '确定 X' },
      chapter_id: 'x',
      status: 'answered',
      round: 1
    }),
    node('b', {
      question: '并入 X 重问 A',
      input: 'single_choice',
      options: [{ id: 'ok', label: '定下' }],
      answer: { option_ids: ['ok'], text: '' },
      depends_on: ['a', 'x'],
      rephrases: 'a',
      chapter_id: 'x',
      status: 'answered',
      round: 2
    })
  ]);
  cross.current_round = 2;
  cross.status = 'complete';
  const chs = chapters(cross);
  assert.deepEqual(chs.map(c => c.id), ['a', 'x']);
  assert.equal(chs[0].nodes.length, 0);
  assert.deepEqual(chs[0].moved_to.map(m => m.id), ['x']);
  assert.equal(chapterIdsByNode(cross).get('a'), 'a');
  assert.equal(interviewContext(cross).decision_index.find(d => d.id === 'a').chapter_id, 'a');

  const crossDeferred = structuredClone(cross);
  crossDeferred.nodes[0].answer = { option_ids: [], text: '没看懂', unclear: true };
  crossDeferred.nodes[2].answer = { option_ids: [], text: '', deferred: true };
  const chsDef = chapters(crossDeferred);
  assert.deepEqual(chsDef.map(c => c.id), ['a', 'x']);
  assert.deepEqual(chsDef[0].moved_to.map(m => m.id), ['x']);
});

test('AC6 a half-answered v0.2 v2 tree resumes, saves and generates a validated document', async t => {
  const seed = legacyV2(), s = await service(t, seed);
  assert.deepEqual(await s.state(), seed);
  const answer = { option_ids: ['page'], text: '页面要显示活动日期。' };
  assert.equal((await s.post('/submit', {
    round: seed.current_round,
    expected_revision: seed.revision,
    answers: [{ id: 'confirmation', answer }]
  })).status, 200);
  const { frozen, html } = await generateTask(s, seed.revision + 1);
  assert.deepEqual(frozen.nodes, [seed.nodes[0], { ...seed.nodes[1], answer, status: 'answered' }]);
  assert.equal(frozen.session_id, seed.session_id);
  assert.equal(frozen.schema_version, seed.schema_version);
  assert.match(html, /  统一报名入口\n方便读者找到报名页  /);
  assert.match(html, /在页面显示成功/);
  assert.match(html, /页面要显示活动日期。/);
  assert.doesNotMatch(html, /class="deferred-questions"/);
});

test('v2 multi-choice preserves several selections and exact notes; invalid/exclusive combinations never write',async t=>{
  const s=await service(t),bytes=readFileSync(s.file),text='  原文\n都不需要不是未回答：<>&" 🌱  ';
  for(const [ids,note] of [[[],' \n '],[['a','a'],text],[['missing'],text],[['none','a'],text],[['none','b','a'],text]]){
    const response=await s.post('/submit',{round:1,expected_revision:0,answers:[{id:'delivery',answer:{option_ids:ids,text:note}}]});assert.equal(response.status,400);assert.deepEqual(readFileSync(s.file),bytes);
  }
  assert.equal((await s.post('/submit',{round:1,expected_revision:0,answers:[{id:'delivery',answer:{option_ids:['a','b'],text}}]})).status,200);
  const current=await s.state();assert.deepEqual(current.nodes[0].answer,{option_ids:['a','b'],text});
  const context=await(await fetch(s.url+'/context')).json();assert.deepEqual(context.recent_answers[0].selected_options.map(o=>o.label),['邮件通知','站内通知']);assert.equal(context.recent_answers[0].answer.text,text);
  assert.equal((await s.post('/decision',{id:'delivery',expected_revision:1,answer:{option_ids:['none'],text:'明确都不要'}})).status,200);
  assert.deepEqual((await s.state()).nodes[0].answer.option_ids,['none']);
});

test('a choice question answered only in the user\'s own words is a confirmed answer kept verbatim', async t => {
  for (const input of ['single_choice', 'multi_choice']) {
    const choice = node('delivery', { input });
    assert.doesNotThrow(() => validateAnswer(choice, { option_ids: [], text: '都不合适，先用短信' }));
    assert.throws(() => validateAnswer(choice, { option_ids: [], text: '都不合适，先用短信' }, false), /listed option/);
    assert.throws(() => validateAnswer(choice, { option_ids: [], text: ' \n ' }), /write your own answer/);
  }
  const signup = node('signup', { question: '报名入口放在哪？', input: 'single_choice', options: options.slice(0, 2) }),
    s = await service(t, tree([signup])),
    answer = { option_ids: [], text: '  两个都不对：\n放在活动海报的二维码里  ' };
  assert.equal((await s.post('/submit', { round: 1, expected_revision: 0, answers: [{ id: 'signup', answer }] })).status, 200);
  assert.deepEqual((await s.state()).nodes[0].answer, answer);
  const context = await (await fetch(s.url + '/context')).json();
  assert.deepEqual(context.recent_answers[0].selected_options, []);
  assert.equal(context.recent_answers[0].answer.text, answer.text);
  const { chapter, html } = await generateTask(s, 1);
  const transcript = chapter.html.split('<details class="interview">')[1];
  assert.doesNotMatch(transcript, /<strong>你选<\/strong>/);
  assert.match(transcript, /<strong>你的原话<\/strong><\/p><div class="frozen-answer" data-field="answer">  两个都不对：\n放在活动海报的二维码里  <\/div>/);
  assert.match(html, /还没定的（0 件）/);
});

test('initial and follow-up rationale must be nonblank; single choice and text limits remain specific',()=>{
  for(const rationale of [undefined,null,'',' \n '])assert.throws(()=>validateTree(tree([node('delivery',{rationale})])),/rationale/);
  const source=node('source',{input:'text',options:[],answer:{option_ids:[],text:'已提交原文'},status:'answered'}),base=tree([source]),before=JSON.stringify(base);
  assert.throws(()=>publishRound(base,{expected_revision:0,round:2,nodes:[node('follow',{round:2,rationale:'',depends_on:['source']})]}),/rationale/);assert.equal(JSON.stringify(base),before);
  assert.throws(()=>validateTree(tree([node('single',{input:'single_choice',options:options.slice(0,2),status:'answered',answer:{option_ids:['a','b'],text:''}})])),/exactly one/);
  assert.throws(()=>validateTree(tree([node('text',{input:'text',options:[],status:'answered',answer:{option_ids:['a'],text:'原文'}})])),/text answer/);
});

test('missing follow-up rationale is rejected by the HTTP publish path without changing the file',async t=>{
  const s=await service(t,tree([node('delivery',{status:'answered',answer:{option_ids:['a'],text:''}})])),before=readFileSync(s.file);
  const response=await s.post('/round',{expected_revision:0,round:2,nodes:[node('follow',{round:2,rationale:' ',depends_on:['delivery']})]});
  assert.equal(response.status,400);assert.deepEqual(readFileSync(s.file),before);
});

test('round publication identifies each invalid field on the new question', async t => {
  const source = node('delivery', { status: 'answered', answer: { option_ids: ['a'], text: '' } });
  const s = await service(t, tree([source]));
  const before = readFileSync(s.file);
  const follow = node('follow', { round: 2, depends_on: ['delivery'] });
  for (const [overrides, error] of [
    [{ round: 1 }, /new question follow: round must be 2/],
    [{ status: 'answered' }, /new question follow: status must be "pending"/],
    [{ answer: undefined }, /new question follow: missing answer field\. Write "answer": null/],
    [{ answer: {} }, /new question follow: answer must be null/],
    [{ recommendation: {} }, /new question follow: recommendation\.source_ids must be an array/]
  ]) {
    const response = await s.post('/round', {
      expected_revision: 0,
      round: 2,
      nodes: [{ ...follow, ...overrides }]
    });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, error);
    assert.deepEqual(readFileSync(s.file), before);
  }
  const accepted = await s.post('/round', { expected_revision: 0, round: 2, nodes: [follow] });
  assert.equal(accepted.status, 200);
});

test('optional chapter_id validates dependency roots and survives HTTP publication without altering answers',async t=>{
 const roots=['a','b'].map(id=>node(id,{input:'text',options:[],status:'answered',answer:{option_ids:[],text:id+' 原答案'},chapter_id:id})),s=await service(t,tree(roots)),before=readFileSync(s.file);
 for(const chapter_id of [null,'',' ','missing','follow','b']){
  const response=await s.post('/round',{expected_revision:0,round:2,nodes:[node('follow',{round:2,depends_on:['a'],chapter_id})]});assert.equal(response.status,400);assert.deepEqual(readFileSync(s.file),before);
 }
 assert.throws(()=>validateTree(tree([node('a',{chapter_id:'b'}),node('b',{chapter_id:'b'})])),/chapter_id/,'a root must identify itself');
 const legacy=tree([node('a',{input:'text',options:[],chapter_id:'a'})]);legacy.schema_version=1;delete legacy.nodes[0].rationale;assert.throws(()=>validateTree(legacy),/unknown node field/,'v1 has no new field');
 assert.equal((await s.post('/round',{expected_revision:0,round:2,nodes:[node('follow',{round:2,depends_on:['a','b'],chapter_id:'a'})]})).status,200);
 const current=await s.state();assert.equal(current.nodes[2].chapter_id,'a');assert.equal(current.nodes[2].answer,null);assert.deepEqual(current.nodes.slice(0,2),roots);
 const context=await(await fetch(s.url+'/context')).json();assert.equal(context.decision_index[2].chapter_id,'a');
 const doc=await(await fetch(s.url+'/document/status')).json();assert.deepEqual(doc.source.chapters.map(c=>c.node_ids),[['a','follow'],['b']]);
 const beforeConflict=readFileSync(s.file);assert.equal((await s.post('/round',{expected_revision:0,round:3,nodes:[node('late',{round:3,depends_on:['a'],chapter_id:'a'})]})).status,409);assert.deepEqual(readFileSync(s.file),beforeConflict);
});

test('recommendation is source-bound by the service, never an answer, and expires after source changes or review',async t=>{
  const source=node('source',{input:'text',options:[],answer:{option_ids:[],text:'只能站内用，不发邮件。'},status:'answered'}),s=await service(t,tree([source]));
  const follow=node('follow',{round:2,depends_on:['source'],recommendation:{option_ids:['b'],reason:'根据已提交的站内使用边界建议站内通知。',source_ids:['source'],source_digest:'0'.repeat(64)}});
  assert.equal((await s.post('/round',{expected_revision:0,round:2,nodes:[follow]})).status,200);
  let current=await s.state();assert.equal(current.nodes[1].recommendation.source_digest,recommendationDigest(current,['source']));assert.equal(current.nodes[1].answer,null);
  let guidance=await(await fetch(s.url+'/guidance')).json();assert.equal(guidance.recommendations.follow.stale,false);assert.equal(guidance.recommendations.follow.sources[0].round,1);
  await s.post('/submit',{round:2,expected_revision:1,answers:[{id:'follow',answer:{option_ids:['a'],text:'用户实际选邮件'}}]});
  const context=await(await fetch(s.url+'/context')).json();assert.deepEqual(context.recent_answers[0].selected_options.map(o=>o.id),['a']);assert.equal(context.recent_answers[0].recommendation.not_confirmed_by_user,true);
  await s.post('/reopen',{id:'source',expected_revision:2});guidance=await(await fetch(s.url+'/guidance')).json();assert.equal(guidance.recommendations.follow.stale,true);assert.deepEqual(guidance.recommendations.follow.option_ids,[]);
  await s.post('/decision',{id:'source',expected_revision:3,answer:{option_ids:[],text:'现在改成可以发邮件。'}});guidance=await(await fetch(s.url+'/guidance')).json();assert.equal(guidance.recommendations.follow.stale,true);assert.deepEqual((await s.state()).nodes[1].answer.option_ids,['a']);
});

test('invalid recommendation reason, options, source identity or future source cannot publish',()=>{
  const source=node('source',{input:'text',options:[],answer:{option_ids:[],text:'已答'},status:'answered'}),base=tree([source]);
  for(const recommendation of [
    {option_ids:['a'],reason:' ',source_ids:[]},{option_ids:['missing'],reason:'理由',source_ids:[]},
    {option_ids:['a'],reason:'理由',source_ids:['missing']},{option_ids:['a'],reason:'理由',source_ids:['follow']},
    {option_ids:['a','none'],reason:'理由',source_ids:[]}
  ])assert.throws(()=>publishRound(base,{expected_revision:0,round:2,nodes:[node('follow',{round:2,recommendation})]}));
});

test('wrong session and stale revision fail before writing; short check never prints answers',async t=>{
  const s=await service(t),before=readFileSync(s.file);
  assert.equal((await s.post('/submit',{expected_session_id:'other',expected_revision:0,round:1,answers:[]})).status,409);assert.deepEqual(readFileSync(s.file),before);
  await assert.rejects(checkOnce({url:s.url,sessionId:'other'}),/另一个访谈/);
  const check=await checkOnce({url:s.url,sessionId:'v2-regression'});assert.equal(check.status,'waiting_for_user');
  const next=await checkOnce({url:s.url,sessionId:check.session_id,afterRevision:check.revision,afterSequence:check.document.sequence,afterInstance:check.instance_id});assert.equal(next.changed,false);assert.ok(JSON.stringify(next).length<1300);assert.equal(JSON.stringify(next).includes('需要哪些通知'),false);
  await s.post('/submit',{expected_revision:0,round:1,answers:[{id:'delivery',answer:{option_ids:['none'],text:'PRIVATE_RAW_ANSWER'}}]});
  const found=await checkOnce({url:s.url,sessionId:check.session_id,afterRevision:check.revision,afterSequence:check.document.sequence,afterInstance:check.instance_id});assert.equal(found.changed,true);assert.equal(found.status,'ready_for_ai');assert.ok(found.timing.discovery_delay_ms>=0&&found.timing.discovery_delay_ms<3000);assert.equal(JSON.stringify(found).includes('PRIVATE_RAW_ANSWER'),false);
});

test('one-shot request has a bounded timeout and rejects nonlocal origins',async t=>{
  await assert.rejects(checkOnce({url:'https://example.com',sessionId:'id'}),/exact http/);
  const hung=createServer(()=>{});await new Promise(resolve=>hung.listen(0,'127.0.0.1',resolve));t.after(()=>{hung.closeAllConnections();hung.close();});
  const start=performance.now();await assert.rejects(checkOnce({url:'http://127.0.0.1:'+hung.address().port,sessionId:'id',timeoutMs:80}),/不可达/);assert.ok(performance.now()-start<700,'a nonresponsive server cannot leave a long command hanging');
});

test('only valid AI queries update the check clock, which resets on restart', async t => {
 const s=await service(t),bytes=readFileSync(s.file),progress=async url=>(await(await fetch(url+'/progress')).json()).ai;
 for(const path of ['/state','/progress','/recovery','/document/status'])assert.equal((await fetch(s.url+path)).status,200);
 assert.equal((await progress(s.url)).last_check_at,null);
 await assert.rejects(checkOnce({url:s.url,sessionId:'wrong'}),/另一个访谈/);
 for(const override of [{expected_session_id:'wrong'},{expected_revision:99},{expected_instance_id:'old'}]){
  assert.equal((await s.post('/ai/check',{expected_revision:0,expected_instance_id:s.instance_id,...override})).status,409);assert.equal((await progress(s.url)).last_check_at,null);
 }
 const foreign=await fetch(s.url+'/ai/check',{method:'POST',headers:{'content-type':'application/json',origin:'https://foreign.invalid'},body:JSON.stringify({expected_session_id:'v2-regression',expected_revision:0,expected_instance_id:s.instance_id})});assert.equal(foreign.status,403);assert.equal((await progress(s.url)).last_check_at,null);
 await checkOnce({url:s.url,sessionId:'v2-regression'});const first=await progress(s.url);assert.ok(first.last_check_at>0);assert.ok(first.seconds_since_last_check>=0);assert.equal(first.timeout_ms,30000);
 await new Promise(resolve=>setTimeout(resolve,10));for(const path of ['/state','/progress','/document/status'])await fetch(s.url+path);assert.equal((await progress(s.url)).last_check_at,first.last_check_at);
 await checkOnce({url:s.url,sessionId:'v2-regression'});assert.ok((await progress(s.url)).last_check_at>first.last_check_at);assert.deepEqual(readFileSync(s.file),bytes);
 s.child.kill();await once(s.child,'exit');const restored=await s.start();assert.equal((await progress(restored.url)).last_check_at,null);assert.equal((await progress(restored.url)).seconds_since_last_check,null);assert.deepEqual(readFileSync(s.file),bytes);
 assert.equal((await fetch(restored.url+'/ai/check',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({expected_session_id:'v2-regression',expected_revision:0,expected_instance_id:s.instance_id})})).status,409);
 await checkOnce({url:restored.url,sessionId:'v2-regression'});assert.ok((await progress(restored.url)).last_check_at>0);assert.deepEqual(readFileSync(s.file),bytes);
});

test('service loss recovers from the same tree through a detached short command; no new interview or answers',async t=>{
  const s=await service(t);await s.post('/submit',{round:1,expected_revision:0,answers:[{id:'delivery',answer:{option_ids:['none'],text:'保留原来的确认'}}]});
  const before=readFileSync(s.file),old=await s.state();s.child.kill();await once(s.child,'exit');
  const { stdout } = await run(
    process.execPath,
    [
      checker,
      '--url',
      s.url,
      '--session',
      old.session_id,
      '--restart',
      '--state',
      s.file,
      '--document',
      s.document
    ],
    { timeout: process.platform === 'win32' ? 30000 : 10000, windowsHide: true }
  );
  const restored=JSON.parse(stdout);s.track(restored.service.pid);
  assert.equal(restored.restarted,true);assert.equal(restored.session_id,old.session_id);assert.equal(restored.revision,old.revision);assert.notEqual(restored.instance_id,s.instance_id);assert.deepEqual(readFileSync(s.file),before);
  assert.deepEqual(await(await fetch(restored.url+'/state')).json(),old);assert.equal(restored.timing.submission_at,null,'restart does not invent submission timestamps');
});

test('v1 remains byte-identical and read-only, including source-bound existing HTML',async t=>{
  const legacy=tree([node('old',{input:'text',options:[],status:'answered',answer:{option_ids:[],text:'旧版原文'}})]);legacy.schema_version=1;legacy.status='complete';delete legacy.nodes[0].rationale;
  const s=await service(t,legacy),before=readFileSync(s.file),anchor=chapters(legacy)[0].anchor;
  writeFileSync(s.document,`<main data-task-record data-source-session="${legacy.session_id}" data-source-revision="0" data-source-digest="${fingerprint(legacy)}"><section id="design-view"><article id="${anchor}">旧章节</article><p id="R1" data-kind="requirement">旧需求</p></section><section id="plan-view"><p id="W1" data-kind="work">旧任务</p></section><section id="acceptance-view"><p id="AC1" data-kind="criterion">旧验收</p></section></main>`);
  s.child.kill();await once(s.child,'exit');const restored=await s.start();
  for(const route of ['/submit','/decision','/reopen','/round','/finish','/document/control']){
    const response=await fetch(restored.url+route,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({expected_revision:0,action:'retry'})});assert.equal(response.status,409);assert.deepEqual(readFileSync(s.file),before);
  }
  assert.equal((await fetch(restored.url+'/document')).status,200);assert.equal((await(await fetch(restored.url+'/recovery')).json()).read_only,true);assert.equal((await checkOnce({url:restored.url,sessionId:legacy.session_id})).status,'legacy_read_only');assert.deepEqual(readFileSync(s.file),before);
});

test('an active v1 history preview can close without finishing or modifying the old interview',async t=>{
  const legacy=tree([node('old',{input:'text',options:[]})]);legacy.schema_version=1;delete legacy.nodes[0].rationale;
  const s=await service(t,legacy),bytes=readFileSync(s.file),exit=once(s.child,'exit');
  const { ai } = await (await fetch(s.url + '/progress')).json();
  assert.equal(ai.work_active, false);
  assert.equal(ai.work_until, null);
  assert.equal((await s.post('/document/control',{action:'close',expected_revision:0})).status,200);await exit;assert.deepEqual(readFileSync(s.file),bytes);
});

test('registered ACP review is checked, isolated and bound to a human choice',async t=>{
  const s=await service(t,tree([node('notify',{answer:{option_ids:['a'],text:''},status:'answered'})]));
  const reviewer=fileURLToPath(new URL('../scripts/reviewer.mjs',import.meta.url));
  const setup=fileURLToPath(new URL('../scripts/agents.mjs',import.meta.url));
  const env={...process.env,PATH:'',HOME:s.root,USERPROFILE:s.root,APPDATA:s.root,XDG_CONFIG_HOME:s.root,CODEX_THREAD_ID:'host'};
  for(const key of ['CLAUDE_CODE_SESSION_ID','DSH_SESSION_ID','GROK_SESSION_ID','DSH_SHELL','CLAUDECODE'])delete env[key];
  const fixture=join(s.root,'test-agent.cjs'), trace=join(s.root,'calls');
  writeFileSync(fixture,String.raw`
    const fs=require('node:fs');
    const send=msg=>console.log(JSON.stringify({jsonrpc:'2.0',...msg}));
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const {id,method,params}=JSON.parse(line);
      if(method==='initialize')return send({id,result:{protocolVersion:1,agentCapabilities:{}}});
      if(method==='session/new')return send({id,result:{sessionId:'independent',modes:{
        currentModeId:'read-only',availableModes:[{id:'read-only'}]}}});
      if(method==='session/prompt'){
        if(!params.prompt[0].text.includes('只复核交付范围')||fs.readdirSync('.').length)return process.exit(2);
        fs.appendFileSync(process.argv[2],'one');
        send({method:'session/update',params:{sessionId:'independent',update:{
          sessionUpdate:'agent_message_chunk',content:{type:'text',text:'没有遗漏'}}}});
        send({id,result:{stopReason:'end_turn'}});
      }
    });
  `);
  const invoke=async args=>JSON.parse((await run(process.execPath,args,{env})).stdout);
  await invoke([setup,'add','fixture-acp',process.execPath,'--acp','--review','--',fixture,trace]);
  for(const action of ['enable','start']){
    const res=await s.post('/gap-check',{action,expected_revision:(await s.state()).revision});
    assert.equal(res.status,200);
  }
  const check=[checker,'--session','v2-regression','--url',s.url];
  await invoke(check);
  const progress=async()=> (await (await fetch(s.url+'/progress')).json()).reviewer;
  const pick=await progress(), revision=(await s.state()).revision;
  assert.equal(pick.options.find(o=>o.tool==='fixture-acp').ready,true);
  assert.equal((await s.post('/reviewer',{action:'choose',ticket:pick.ticket,tool:'fixture-acp',model:'',remember:true,expected_revision:revision})).status,200);
  const ready=await invoke([...check,'--wait','--brief','--with-context']);
  const args=[reviewer,'--url',s.url,'--session',ready.gap_context.session_id,'--revision',String(revision),
    '--instance',ready.instance_id,'--ticket',ready.reviewer.ticket,'--reviewer','fixture-acp','--reviewer-model','default'];
  assert.equal((await invoke([...args,'--dry-run'])).invoked,false);
  assert.throws(()=>readFileSync(trace),{code:'ENOENT'});
  const child=spawn(process.execPath,[...args,'--run'],{env,stdio:'pipe'});
  let text='',err='';
  child.stdout.on('data',data=>text+=data);
  child.stderr.on('data',data=>err+=data);
  child.stdin.end('只复核交付范围');
  assert.equal((await once(child,'close'))[0],0,err);
  assert.equal(JSON.parse(text).review,'没有遗漏');
  assert.equal((await progress()).stage,'reviewed');
  assert.equal(readFileSync(trace,'utf8'),'one');
  await assert.rejects(invoke([...args,'--dry-run']));
  assert.equal((await s.post('/gap-check',{action:'clear',expected_revision:revision})).status,200);
  assert.equal((await invoke(check)).status,'waiting_for_save');
  const current=await s.state();
  assert.equal(current.core_ideas,undefined);
  const opt=await fetch(s.url+'/document/control',{method:'POST',
    headers:{'content-type':'application/json',origin:new URL(s.url).origin},
    body:JSON.stringify({expected_session_id:current.session_id,action:'request_ideas',expected_revision:revision})});
  assert.equal(opt.status,200);
  assert.equal((await invoke(check)).ideas_requested,true);
  assert.equal((await s.post('/document/control',{action:'offer',expected_revision:revision,
    ideas:[{id:'I1',title:'交付范围',reason:'按已确认的范围',sources:[current.nodes[0].id]}]})).status,200);
  const done=await invoke(check);
  assert.equal(done.status,'waiting_for_save');
  assert.equal(done.gap_check,'clear');
  assert.equal(readFileSync(trace,'utf8'),'one');
});

test('pre-interview settled premises validate, update via POST /premises, project to context, and back core ideas', async t => {
  const base = tree([node('channel', { answer: { option_ids: ['a'], text: '' }, status: 'answered' })]);
  base.premises = [
    { id: 'readonly_db', title: '严禁改写真机数据库', detail: '只读副本核对，不写原库' },
    { id: 'scope_only', title: '本轮不改左栏大界面' }
  ];
  // Validation rejects v1 premises, node-ID collisions, bad IDs, blank titles, or >12 items.
  assert.throws(() => validateTree({ ...structuredClone(base), schema_version: 1, nodes: base.nodes.map(({ rationale, ...rest }) => rest) }), /unknown tree field/);
  assert.throws(() => validateTree({ ...structuredClone(base), premises: [{ id: 'channel', title: '重名' }] }), /开场前提/);
  assert.throws(() => validateTree({ ...structuredClone(base), premises: [{ id: '1bad', title: '非法编号' }] }), /开场前提/);
  assert.throws(() => validateTree({ ...structuredClone(base), premises: [{ id: 'ok', title: '   ' }] }), /开场前提/);
  assert.throws(() => validateTree({ ...structuredClone(base), premises: Array.from({ length: 13 }, (_, i) => ({ id: 'p' + i, title: '条' + i })) }), /最多十二条/);

  const s = await service(t, base);
  const ctx0 = await (await fetch(s.url + '/context')).json();
  assert.deepEqual(ctx0.premises, base.premises);

  // Offer core ideas citing a premise ID (without needing any question source).
  assert.equal((await s.post('/document/control', { action: 'offer', expected_revision: 0 })).status, 200);
  const opt = await fetch(s.url + '/document/control', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: new URL(s.url).origin },
    body: JSON.stringify({ expected_session_id: base.session_id, action: 'request_ideas', expected_revision: 0 })
  });
  assert.equal(opt.status, 200);
  assert.equal(
    (await s.post('/document/control', {
      action: 'offer',
      expected_revision: 0,
      ideas: [{ id: 'I1', title: '只读不改真机库', reason: '保护本地真实记录', sources: ['readonly_db'] }]
    })).status,
    200
  );
  assert.equal((await s.state()).revision, 1);

  // No-op POST /premises (even with reordered object keys) leaves revision and core_ideas offer untouched.
  const noop = await s.post('/premises', {
    expected_revision: 1,
    premises: base.premises.map(p => (p.detail ? { detail: p.detail, title: p.title, id: p.id } : { title: p.title, id: p.id }))
  });
  assert.equal(noop.status, 200);
  assert.equal((await s.state()).revision, 1);
  assert.ok((await s.state()).core_ideas);
  // Illegal extra fields are still rejected even when known fields match current premises.
  const badNoop = await s.post('/premises', {
    expected_revision: 1,
    premises: base.premises.map((p, i) => (i === 0 ? { ...p, bogus: true } : p))
  });
  assert.equal(badNoop.status, 400);

  // Updating premises via POST /premises increments revision, drops blank detail, and withdraws stale core_ideas offer.
  const upd = await s.post('/premises', {
    expected_revision: 1,
    premises: [
      { id: 'readonly_db', title: '绝对不改真机库', detail: '只读临时副本' },
      { id: 'user-premise-1', title: '仅改判读逻辑', detail: '   ' }
    ]
  });
  assert.equal(upd.status, 200);
  const after = await s.state();
  assert.equal(after.revision, 2);
  assert.equal(after.core_ideas, undefined);
  assert.deepEqual(after.premises, [
    { id: 'readonly_db', title: '绝对不改真机库', detail: '只读临时副本' },
    { id: 'user-premise-1', title: '仅改判读逻辑' }
  ]);
  const ctx1 = await (await fetch(s.url + '/context')).json();
  assert.deepEqual(ctx1.premises, after.premises);

  // Rejects colliding new question ID in publishRound.
  const collide = await s.post('/round', {
    round: 2,
    expected_revision: 2,
    nodes: [node('readonly_db', { round: 2, depends_on: ['channel'] })]
  });
  assert.equal(collide.status, 400);

  // Removing all premises cleans up the root property.
  assert.equal((await s.post('/premises', { expected_revision: 2, premises: [] })).status, 200);
  assert.equal((await s.state()).premises, undefined);
});
