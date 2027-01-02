import{test}from'node:test';import assert from'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { promisify } from 'node:util';
import{mkdtempSync,writeFileSync,readFileSync,mkdirSync,rmSync,realpathSync,existsSync,readdirSync}from'node:fs';
import { EOL, tmpdir } from 'node:os';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import{createServer}from'node:net';import{fingerprint,validateDocument}from'../scripts/document.mjs';import{chapters}from'../assets/topics.mjs';
import { readTaskText } from '../scripts/read-task.mjs';
import { validateTask } from '../scripts/validate-task.mjs';
import { decisionId, renderChapter } from '../scripts/render-chapter.mjs';
const server=fileURLToPath(new URL('../scripts/server.mjs',import.meta.url));
const run=promisify(execFile),composer=fileURLToPath(new URL('../scripts/compose-document.mjs',import.meta.url));
const answer=(id,deps=[])=>({id,question:id+' 的真实问题',rationale:'受控测试：核对文档来源和复核边界。',input:'text',options:[],answer:{option_ids:[],text:'原答案'},depends_on:deps,status:'answered',round:1});
const tree=()=>({schema_version:2,session_id:'document-fixture',topic:'文档交接测试',revision:0,current_round:1,status:'active',nodes:[answer('a'),answer('b'),answer('joint',['a','b'])]});
const post=async(url,route,data,extra={})=>{const tree=await(await fetch(url+'/state')).json();return fetch(url+route,{method:'POST',headers:{'content-type':'application/json',...extra},body:JSON.stringify({expected_session_id:tree.session_id,...data})});};
async function start(t,seed=tree(),root=null,port=0){
 const own=!root;root??=mkdtempSync(join(tmpdir(),'grill-document-test-'));if(own)writeFileSync(join(root,'tree.json'),JSON.stringify(seed));
 const child=spawn(process.execPath,[server,'--state',join(root,'tree.json'),'--port',String(port),'--wait-ms','120']);let error='';child.stderr.on('data',x=>error+=x);
 const ready=await Promise.race([once(child.stdout,'data').then(([d])=>JSON.parse(String(d))),once(child,'exit').then(()=>{throw Error(error);})]);
 t.after(async()=>{if(child.exitCode===null){child.kill();await once(child,'exit');}if(own){const p=realpathSync(root);assert.equal(dirname(p).toLowerCase(),realpathSync(tmpdir()).toLowerCase());assert.ok(basename(p).startsWith('grill-document-test-'));rmSync(p,{recursive:true,force:true});}});return{...ready,root,child};
}
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;');
async function writer(t){
 const s=await start(t),control=data=>post(s.url,'/document/control',data);
 await control({action:'offer',expected_revision:0});
 const requested=await(await control({action:'save',expected_revision:0})).json();
 const status=await(await control({action:'claim',expected_revision:1,job_id:requested.job_id})).json();
 const context=join(s.root,'status.json'),parts=join(s.root,'parts');mkdirSync(parts);writeFileSync(context,JSON.stringify(status));
 return{...s,status,parts,control,put(id){writeFileSync(join(parts,id+'.json'),JSON.stringify({source:{...status.source,job_id:status.job_id},view:'chapter',chapter_id:id,html:'<p>已完成的 '+id+' 章正文</p>'}));},
  async preview(online=true){const args=[composer,'--context',context,'--tree',s.state_file,'--parts',parts,'--preview'];if(online)args.push('--url',s.url);const result=await run(process.execPath,args,{timeout:15000,windowsHide:true});return{...result,data:JSON.parse(result.stdout)};},
  timings(){return readFileSync(status.chapter_timing_file,'utf8').trim().split('\n').map(line=>JSON.parse(line));}};
}
function documentFixture(tree,job){return`<!doctype html><html lang="zh-CN"><main data-task-record data-revision="test-r1" data-source-session="${esc(tree.session_id)}" data-source-revision="${tree.revision}" data-source-digest="${fingerprint(tree)}" data-source-job="${job}"><section id="design-view">${chapters(tree).map(c=>`<article id="${c.anchor}">${esc(c.title)}</article>`).join('')}<article id="R1" data-kind="requirement">测试需求</article><p data-node-id="R1">原文含 id="AC1"</p><p data-node-id="R1">引用同一源题</p></section><section id="plan-view"><article id="W1" data-kind="work">测试开发项</article></section><section id="acceptance-view"><article id="AC1" data-kind="criterion">测试验收项</article></section></main></html>`;}
test('document offer is revision-bound; edits invalidate it and review blocks saving',async t=>{
 const s=await start(t);const control=data=>post(s.url,'/document/control',data);
 assert.equal((await control({action:'save',expected_revision:0})).status,409);
 assert.equal((await control({action:'offer',expected_revision:0})).status,200);
 await post(s.url,'/reopen',{id:'a',expected_revision:0});
 assert.equal((await control({action:'save',expected_revision:0})).status,409);
 assert.equal((await control({action:'offer',expected_revision:1})).status,409);
 assert.equal((await control({action:'save',expected_revision:1})).status,409);
 assert.equal((await(await fetch(s.url+'/state')).json()).status,'active');
});
test('freeze once; failed generation retries same data; stale jobs rejected; validated HTML served; close releases port',async t=>{
 const s=await start(t),control=data=>post(s.url,'/document/control',data);
 await control({action:'offer',expected_revision:0});
 const requested=await(await control({action:'save',expected_revision:0})).json();assert.equal(requested.phase,'requested');
 const frozen=JSON.parse(readFileSync(s.state_file,'utf8')),bytes=readFileSync(s.state_file,'utf8');assert.equal(frozen.revision,1);assert.equal(frozen.status,'complete');
 assert.equal((await control({action:'save',expected_revision:0})).status,409);
 assert.equal((await post(s.url,'/decision',{id:'a',expected_revision:1,answer:{option_ids:[],text:'改'}})).status,409);
 const oldJob=requested.job_id;await control({action:'claim',expected_revision:1,job_id:oldJob});
 await control({action:'failed',expected_revision:1,job_id:oldJob,error:'受控测试失败'});
 const retry=await(await control({action:'retry',expected_revision:1})).json();assert.notEqual(retry.job_id,oldJob);
 const stale = await control({ action: 'ready', expected_revision: 1, job_id: oldJob });
 assert.equal(stale.status, 409);
 assert.match((await stale.json()).error, /生成请求已过期.*GET \/document\/status/);
 await control({action:'claim',expected_revision:1,job_id:retry.job_id});mkdirSync(dirname(s.document_file),{recursive:true});
 writeFileSync(s.document_file,documentFixture({...frozen,revision:2},retry.job_id));assert.equal((await control({action:'ready',expected_revision:1,job_id:retry.job_id})).status,422);
 assert.equal((await fetch(s.url+'/document')).status,409);
 writeFileSync(join(dirname(s.document_file),'report.json'),JSON.stringify({passed:true}));writeFileSync(join(dirname(s.document_file),'unlinked.json'),'private');writeFileSync(s.document_file,documentFixture(frozen,retry.job_id).replace('</main>','<a href="report.json">报告</a><a href="../tree.json">越界引用</a></main>'));assert.equal((await control({action:'ready',expected_revision:1,job_id:retry.job_id})).status,200);
 const doc=await fetch(s.url+'/document');assert.equal(doc.status,200);const rendered=await doc.text();assert.match(rendered,/测试开发项/);assert.match(rendered,/resource=report.json/);assert.deepEqual(await(await fetch(s.url+'/document?resource=report.json')).json(),{passed:true});assert.equal((await fetch(s.url+'/document?resource=unlinked.json')).status,404);assert.equal((await fetch(s.url+'/document?resource=..%2Ftree.json')).status,404);
 assert.equal(readFileSync(s.state_file,'utf8'),bytes,'retry never writes canonical data');
 assert.equal((await post(s.url,'/document/control',{action:'close',expected_revision:1},{origin:'https://foreign.invalid'})).status,403);
 const status=await(await fetch(s.url+'/document/status')).json(),pending=await(await fetch(s.url+'/document/wait?after='+status.sequence)).json();assert.equal(pending.status,'pending');
 const exited=once(s.child,'exit');await control({action:'close',expected_revision:1});assert.equal((await exited)[0],0);
 const listener=createServer();await new Promise((resolve,reject)=>listener.once('error',reject).listen(s.port,'127.0.0.1',resolve));await new Promise(resolve=>listener.close(resolve));
 const restored=await start(t,null,s.root,s.port);assert.equal((await(await fetch(restored.url+'/document/status')).json()).phase,'ready');
 const { ai } = await (await fetch(restored.url + '/progress')).json();
 assert.equal(ai.work_active, false);
 assert.equal(ai.work_until, null);
});

test('document controls distinguish a missing job ID, a mismatch and a phase conflict', async t => {
  const s = await start(t);
  const control = data => post(s.url, '/document/control', { expected_revision: 1, ...data });
  assert.equal((await control({ action: 'offer', expected_revision: 0 })).status, 200);
  const saved = await control({ action: 'save', expected_revision: 0 });
  assert.equal(saved.status, 200);
  const { job_id } = await saved.json();

  const expectConflict = async (body, pattern) => {
    const response = await control(body);
    assert.equal(response.status, 409);
    const { error } = await response.json();
    assert.match(error, pattern);
    assert.doesNotMatch(error, /已过期/);
  };
  for (const action of ['claim', 'progress', 'chapter', 'ready', 'failed']) {
    await expectConflict({ action }, /缺少 job_id.*GET \/document\/status/);
    await expectConflict({ action, job_id: 'unknown' }, /job_id 与当前生成任务不符/);
    if (action !== 'claim')
      await expectConflict({ action, job_id }, new RegExp(`当前阶段是 requested，不能 ${action}`));
  }
  assert.equal((await control({ action: 'claim', job_id })).status, 200);
  await expectConflict({ action: 'claim', job_id }, /当前阶段是 generating，不能 claim/);
});

test('preview records increasing first publication times, preserves them on repeat, and does not time offline assembly',async t=>{
 const s=await writer(t),frozen=readFileSync(s.state_file);
 writeFileSync(join(s.parts,'a.json'),JSON.stringify(renderChapter(s.status,JSON.parse(frozen),'a','<p>第一章</p>')));
 const offline=await s.preview(false);assert.deepEqual(offline.data.newly_published_chapters,[]);assert.equal(offline.data.chapter_timing_file,null);assert.equal(existsSync(s.status.chapter_timing_file),false);
 const first=await s.preview();assert.equal(first.stderr,'');assert.deepEqual(first.data.newly_published_chapters,['a']);assert.deepEqual(first.data.warnings,[]);
 const firstTime=first.data.chapter_timings.find(c=>c.id==='a').first_published_at;assert.ok(firstTime>=s.status.started_at);assert.equal(first.data.chapter_timings.find(c=>c.id==='b').first_published_at,null);
 assert.equal((await fetch(s.url+'/document?chapter=a')).status,200);assert.equal((await fetch(s.url+'/document?chapter=b')).status,409);
 await new Promise(resolve=>setTimeout(resolve,10));
 const publish=async(html)=>{
   const child=run(process.execPath,[composer,'--context',join(s.root,'status.json'),'--tree',s.state_file,'--parts',s.parts,'--url',s.url,'--chapter','b','--explanation','-'],{timeout:15000,windowsHide:true});
   child.child.stdin.end(html,'utf8');
   const result=await child;
   return {...result,data:JSON.parse(result.stdout)};
 };
 const prose='<p class="chapter-conclusion">第二章，保留中文与 $ 符号。</p>';
 const second=await publish(prose);
 assert.equal(second.stderr,'');assert.deepEqual(second.data.newly_published_chapters,['b']);assert.deepEqual(second.data.warnings,[]);assert.equal(second.data.chapter_timings[0].first_published_at,firstTime);assert.ok(second.data.chapter_timings[1].first_published_at>firstTime);
 assert.ok(readFileSync(second.data.file,'utf8').includes(prose));
 assert.ok((await (await fetch(s.url+'/document?chapter=a')).text()).includes(prose));
 await assert.rejects(publish('<p>冲突</p>'),/内容不同/);
 const again=await publish(prose);assert.deepEqual(again.data.newly_published_chapters,[]);assert.deepEqual(again.data.chapter_timings,second.data.chapter_timings);assert.equal(again.stderr,'');
 const entries=s.timings();assert.equal(entries.length,2);assert.deepEqual(entries.map(e=>e.chapter_id),['a','b']);
 for(const e of entries){assert.equal(e.event,'chapter_first_published');assert.equal(e.session_id,s.status.source.session_id);assert.equal(e.revision,s.status.source.revision);assert.equal(e.digest,s.status.source.digest);assert.equal(e.job_id,s.status.job_id);assert.equal(e.first_published_at_iso,new Date(e.first_published_at).toISOString());assert.equal(e.elapsed_ms,e.first_published_at-s.status.started_at);assert.equal(e.generation_started_at,s.status.started_at);}
 assert.deepEqual(readFileSync(s.state_file),frozen,'publication timing never changes interview data');
 const exited=once(s.child,'exit');await s.control({action:'close',expected_revision:1});await exited;assert.deepEqual(s.timings(),entries,'publication evidence survives service shutdown');
});

test('one preview publishing multiple new chapters warns clearly without blocking publication',async t=>{
 const s=await writer(t);s.put('a');s.put('b');const result=await s.preview();
 assert.deepEqual(result.data.newly_published_chapters,['a','b']);assert.equal(result.data.warnings.length,1);assert.match(result.stderr,/警告.*一次新发布了 2 章/);assert.match(result.stderr,/不得攒多章一起发布/);assert.ok(result.stderr.includes(result.data.warnings[0]));
 assert.equal(s.timings().length,2);for(const id of ['a','b'])assert.equal((await fetch(s.url+'/document?chapter='+id)).status,200);
 const repeat=await s.preview();assert.deepEqual(repeat.data.warnings,[]);assert.equal(repeat.stderr,'');assert.equal(s.timings().length,2);
});

test('a JSON sidecar in --parts identifies the file and missing source before publishing', async t => {
  const s = await writer(t);
  s.put('a');
  const sidecar = join(s.parts, 'a.metadata.json');
  writeFileSync(sidecar, JSON.stringify({ encoding: 'utf8' }));
  await assert.rejects(s.preview(), {
    code: 1,
    stderr: /a\.metadata\.json.*source 必须是分片来源对象/
  });
  assert.equal(existsSync(s.document_file + '.preview.html'), false);
  rmSync(sidecar);
  const assembled = await s.preview();
  assert.deepEqual(assembled.data.newly_published_chapters, ['a']);
});

function handoffFixture(t, customize = () => {}) {
  const root = mkdtempSync(join(tmpdir(), 'grill-handoff-test-'));
  t.after(() => {
    const target = realpathSync(root);
    assert.equal(dirname(target).toLowerCase(), realpathSync(tmpdir()).toLowerCase());
    assert.ok(basename(target).startsWith('grill-handoff-test-'));
    rmSync(target, { recursive: true, force: true });
  });
  const frozen = { ...tree(), status: 'complete', revision: 7 };
  frozen.nodes[1].question = '邮件 & 短信用哪种？';
  frozen.nodes[2].id = '待定 % 时间';
  frozen.nodes[2].question = '几点开始通知？';
  for (const node of frozen.nodes.slice(1)) node.answer = { option_ids: [], text: '', deferred: true };
  customize(frozen);
  const file = join(root, 'plan', 'custom-plan.html');
  const source = { session_id: frozen.session_id, revision: frozen.revision, digest: fingerprint(frozen), job_id: 'handoff-job' };
  const chapterList = chapters(frozen).map(({ id, anchor, title, nodes }) => ({ id, anchor, title, node_ids: nodes.map(node => node.id) }));
  const status = { phase: 'generating', job_id: source.job_id, source: { ...source, chapters: chapterList, document_file: file } };
  const context = join(root, 'status.json'), state = join(root, 'tree.json'), parts = join(root, 'parts');
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => key.toUpperCase() !== 'PATH')
  );
  env.PATH = '';
  mkdirSync(parts);
  writeFileSync(context, JSON.stringify(status));
  writeFileSync(state, JSON.stringify(frozen));
  const put = (name, view, html, extra = {}) => writeFileSync(join(parts, name + '.json'), JSON.stringify({ source, view, html, ...extra }));
  for (const chapter of chapterList) {
    const questions = frozen.nodes.filter(node => chapter.node_ids.includes(node.id) && node.answer.deferred).map(node => node.question);
    put(`chapter-${chapter.id}`, 'chapter', '<p>可阅读的章节正文</p>', { chapter_id: chapter.id, deferred_questions: questions });
  }
  put('design', 'design', `<p data-kind="requirement" id="R1">报名后发送通知</p>
    <ul><li data-kind="question" id="Q1">谁维护<strong>通知模板</strong>？</li><li data-kind="question" id="Q2">谁确认交付日期？</li></ul>`);
  const plan = `<div data-kind="work" id="W2" data-requirements="R1" data-criteria="AC2" data-depends="W1" data-questions="deferred-b Q1">
      <div data-field="effects"><h3>撤不回的动作</h3><ul>
        <li>写线上数据库：执行&nbsp; <code>add_xxx</code><span hidden>隐藏文字</span></li>
        <li><strong>对外</strong>发通知<template>模板文字</template></li>
        <li></li><li>&nbsp;</li>
      </ul></div>
      <p>报名后发送<strong>一条</strong>通知。</p><span data-field="status">planned</span>
    </div><article data-kind="phase" id="W1" data-requirements="R1" data-criteria="AC1" data-questions="deferred~topic-5f855b9a00200025002065f695f4 Q2">
      <h3>记录报名</h3><p data-field="goal">保存报名回执。</p>
      <ul data-field="effects"><li>　无&nbsp;</li></ul>
    </article><p data-kind="work" id="W3">整理操作说明</p>
    <article data-kind="phase" id="W4"><p>核对上线窗口</p>
      <ul data-field="effects"><li>暂无</li><li>没有</li></ul>
    </article><article data-kind="work" id="W5"><p>整理回执模板</p>
      <div data-field="effects">撤不回的动作</div>
    </article>`;
  put('plan', 'plan', plan);
  const acceptance = `<article data-kind="criterion" id="AC1" data-requirements="R1"><p>报名成功后收到 <strong>回执</strong>。</p><p><span data-field="evidence" data-evidence="screenshot">证据：消息页截图</span></p><span data-field="status">unverified</span></article>
    <article data-kind="criterion" id="AC2" data-requirements="R1"><p>确认 A &amp; B。</p><div data-field="effects"><ul><li>只发送一次。</li></ul></div><p><span data-field="evidence" data-evidence="log">证据：发送日志</span></p><span data-field="status">unverified</span></article>`;
  put('acceptance', 'acceptance', acceptance);
  return {
    file, manifest: join(dirname(file), 'task.manifest.json'), frozen, status, plan, acceptance, put,
    assemble(...flags) {
      const input = flags.includes('--existing') ? [] : ['--parts', parts];
      return run(process.execPath, [composer, '--context', context, '--tree', state, ...input, ...flags], {
        env,
        timeout: 15000,
        windowsHide: true
      });
    }
  };
}

test('AC7 final assembly exports ordered packs and question assignments with an empty PATH', async t => {
  const s = handoffFixture(t);
  await s.assemble('--preview');
  assert.equal(existsSync(s.manifest), false);
  const { stdout } = await s.assemble();
  assert.equal(JSON.parse(stdout).manifest_file, s.manifest);
  assert.ok(existsSync(s.file));
  const manifest = JSON.parse(readFileSync(s.manifest, 'utf8'));
  const empty = { scope_files: [], tags: [] };
  assert.deepEqual(manifest, {
    project: s.frozen.topic,
    upstream_source: `grow-me session ${s.frozen.session_id} / revision ${s.frozen.revision}`,
    packs: [
      { id: 'W2', title: '报名后发送一条通知。', goal: '报名后发送一条通知。', depends_on: ['W1'], acceptance_criteria: ['AC2 · 确认 A & B。 只发送一次。 证据：发送日志'], acceptance_details: [{ id: 'AC2', evidence: ['log'], checker: 'ai' }], open_questions: ['邮件 & 短信用哪种？', '谁维护通知模板？'], open_question_ids: ['deferred-b', 'Q1'], external_effects: ['写线上数据库：执行 add_xxx', '对外发通知'], ...empty },
      { id: 'W1', title: '记录报名', goal: '保存报名回执。', depends_on: [], acceptance_criteria: ['AC1 · 报名成功后收到 回执。 证据：消息页截图'], acceptance_details: [{ id: 'AC1', evidence: ['screenshot'], checker: 'ai' }], open_questions: ['几点开始通知？', '谁确认交付日期？'], open_question_ids: ['deferred~topic-5f855b9a00200025002065f695f4', 'Q2'], external_effects: [], ...empty },
      { id: 'W3', title: '整理操作说明', goal: '整理操作说明', depends_on: [], acceptance_criteria: [], acceptance_details: [], open_questions: [], external_effects: [], ...empty },
      { id: 'W4', title: '核对上线窗口', goal: '核对上线窗口', depends_on: [], acceptance_criteria: [], acceptance_details: [], open_questions: [], external_effects: ['暂无', '没有'], ...empty },
      { id: 'W5', title: '整理回执模板', goal: '整理回执模板', depends_on: [], acceptance_criteria: [], acceptance_details: [], open_questions: [], external_effects: [], ...empty }
    ]
  });
  const finalHtml = readFileSync(s.file);
  await s.assemble('--existing');
  assert.deepEqual(readFileSync(s.file), finalHtml);
  assert.deepEqual(JSON.parse(readFileSync(s.manifest, 'utf8')), manifest);

  // Multi-package v2 plans reject unlinked pending questions instead of dumping them into W1.
  s.put('plan', 'plan', s.plan.replace(' data-questions="deferred~topic-5f855b9a00200025002065f695f4 Q2"', ''));
  await assert.rejects(s.assemble(), {
    stderr: /待定问题未关联开发项：deferred~topic-5f855b9a00200025002065f695f4、Q2.*data-questions="deferred~topic-5f855b9a00200025002065f695f4 Q2"/
  });
  // Legacy HTML without data-handoff-format="2" retains the original first-root fallback.
  const legacyPage = finalHtml.toString('utf8')
    .replace(' data-handoff-format="2"', '')
    .replace(' data-questions="deferred~topic-5f855b9a00200025002065f695f4 Q2"', '');
  const legacyReport = validateTask(legacyPage, { handoff: true });
  assert.equal(legacyReport.valid, true);
  assert.deepEqual(legacyReport.packs.find(p => p.id === 'W1').open_question_ids, ['deferred~topic-5f855b9a00200025002065f695f4', 'Q2']);
});

test('shared questions keep one source ID and missing setup stays in the acceptance steps', async t => {
  const s = handoffFixture(t);
  s.put('plan', 'plan', s.plan.replace('data-questions="deferred~topic-5f855b9a00200025002065f695f4 Q2"', 'data-questions="deferred~topic-5f855b9a00200025002065f695f4 Q1 Q2"') +
    '<p id="C1" data-kind="constraint" data-global="true">不得重复通知。</p>');
  s.put('acceptance', 'acceptance', s.acceptance.replace('报名成功后', '待核实运行命令。报名成功后') +
    '<article id="AC3" data-kind="criterion" data-final="true" data-requirements="R1">并发报名一次。<span data-field="evidence" data-evidence="log">证据：日志</span><span data-field="status">unverified</span></article>');
  await s.assemble();
  const { packs } = JSON.parse(readFileSync(s.manifest, 'utf8'));
  assert.deepEqual(packs.filter(p => p.acceptance_details.some(a => a.id === 'AC3')).map(p => p.id), ['W2']);
  for (const pack of packs) assert.deepEqual(pack.preserve_behaviors, ['C1 · 不得重复通知。']);
  for (const pack of packs.slice(0, 2)) {
    assert.equal(pack.open_question_ids[pack.open_questions.indexOf('谁维护通知模板？')], 'Q1');
    assert.ok(!pack.open_questions.some(q => q.includes('运行命令')));
  }
  assert.match(packs[1].acceptance_criteria[0], /待核实运行命令/);
  assert.equal(packs[1].acceptance_details[0].checker, 'ai');
});

test('confirmed answers reach linked packs verbatim and unlinked answers stay in the transcript', async t => {
  const note = '  先发邮件\n<再>说 & "短信"\r ';
  const s = handoffFixture(t, frozen => {
    frozen.nodes[0].answer = { option_ids: [], text: note };
    frozen.nodes[1].answer = { option_ids: [], text: '没懂', unclear: true };
    Object.assign(frozen.nodes[2], {
      input: 'multi_choice',
      options: [{ id: 'mail', label: '邮件  通知' }, { id: 'sms', label: '短信' }],
      answer: { option_ids: ['mail', 'sms'], text: '都要' }
    });
  });
  const chapterParts = new Map();
  for (const { id } of s.status.source.chapters) {
    const { chapter_id, title, deferred_questions, html } = renderChapter(s.status, s.frozen, id, '<p>章节说明</p>');
    const put = text => s.put(`chapter-${id}`, 'chapter', text, { chapter_id, title, ...(deferred_questions && { deferred_questions }) });
    chapterParts.set(id, { html, put });
    put(html);
  }
  const joint = decisionId('待定 % 时间');
  const plan = refs => `<article data-kind="work" id="W1" data-requirements="R1" data-criteria="AC1" data-questions="pending-topic-0062-1 Q1 Q2"><h3>记录报名</h3><span data-field="status">planned</span></article>
    <article data-kind="work" id="W2" data-depends="W1" data-criteria="AC2" data-decisions="${refs}"><h3>发送通知</h3><span data-field="status">planned</span></article>`;
  s.put('plan', 'plan', plan(`${joint} ${joint}`));
  await s.assemble();
  const manifest = JSON.parse(readFileSync(s.manifest, 'utf8'));
  assert.deepEqual(manifest.packs.map(({ id, open_questions, decisions }) => ({ id, open_questions, decisions })), [
    {
      id: 'W1',
      open_questions: ['邮件 & 短信用哪种？', '谁维护通知模板？', '谁确认交付日期？'],
      decisions: undefined
    },
    {
      id: 'W2',
      open_questions: [],
      decisions: [{ question: '几点开始通知？', decision: '你选：邮件 通知；短信\n你的原话：都要', at: null }]
    }
  ]);
  const page = readFileSync(s.file, 'utf8');
  assert.equal((page.match(/data-kind="decision"/g) || []).length, 2);
  assert.deepEqual(validateTask(page, { handoff: true }).packs, manifest.packs);

  // Global constraints carry their text to all packs, but only explicitly linked constraints inherit decisions in v2.
  const globalHtml = page
    .replace('<article data-kind="work" id="W1"', '<p id="C-glob" data-kind="constraint" data-global="true" data-sources="' + decisionId('a') + '">全局限流约束。</p><article data-kind="work" id="W1" data-constraints="C-glob"');
  const globalV2 = validateTask(globalHtml, { handoff: true });
  assert.equal(globalV2.valid, true);
  assert.equal(globalV2.packs.find(p => p.id === 'W1').decisions?.some(d => d.question === 'a 的真实问题'), true);
  assert.equal(globalV2.packs.find(p => p.id === 'W2').decisions?.some(d => d.question === 'a 的真实问题'), false);
  assert.deepEqual(globalV2.packs.find(p => p.id === 'W2').preserve_behaviors, ['C-glob · 全局限流约束。']);
  assert.ok(globalV2.warnings.some(w => w.includes('全局约束自动继承时未向未显式引用的工作包展开来源决定') && w.includes('decided-a')));
  // A decision referenced only by an unlinked global constraint (plus its superseded-by chain) gets one omission warning, not duplicate unlinked warnings.
  const globalOnlyHtml = page
    .replace('<article data-kind="work" id="W1"', '<p id="C-glob" data-kind="constraint" data-global="true" data-sources="' + decisionId('a') + '">全局限流约束。</p><article data-kind="work" id="W1"')
    .replace(`id="${decisionId('a')}" data-kind="decision"`, `id="${decisionId('a')}" data-kind="decision" data-superseded-by="${joint}"`);
  const globalOnly = validateTask(globalOnlyHtml, { handoff: true });
  assert.equal(globalOnly.valid, true);
  assert.equal(globalOnly.warnings.filter(w => w.includes('decided-a')).length, 1);
  assert.ok(globalOnly.warnings.some(w => w.includes('全局约束自动继承时未向未显式引用的工作包展开来源决定') && w.includes('decided-a')));
  // Global omitted-source recursion must not depend on package declaration order when one pack cites a follow-up decision.
  const orderA = page
    .replace('<article data-kind="work" id="W1"', '<p id="C-glob" data-kind="constraint" data-global="true" data-sources="' + decisionId('a') + '">全局限流约束。</p><article data-kind="work" id="W1" data-decisions="' + joint + '"')
    .replace(`data-decisions="${joint} ${joint}"`, '')
    .replace(`id="${decisionId('a')}" data-kind="decision"`, `id="${decisionId('a')}" data-kind="decision" data-superseded-by="${joint}"`);
  const orderB = orderA.replace(
    /(<article data-kind="work" id="W1"[\s\S]*?<\/article>)\s*(<article data-kind="work" id="W2"[\s\S]*?<\/article>)/,
    '$2\n$1'
  );
  const warnA = validateTask(orderA, { handoff: true }).warnings.find(w => w.includes('全局约束自动继承'));
  const warnB = validateTask(orderB, { handoff: true }).warnings.find(w => w.includes('全局约束自动继承'));
  assert.equal(warnA, warnB);
  assert.ok(warnA.includes('decided-a') && warnA.includes(joint));
  const globalV1 = validateTask(globalHtml.replace(' data-handoff-format="2"', ''), { handoff: true });
  assert.equal(globalV1.packs.find(p => p.id === 'W2').decisions?.some(d => d.question === 'a 的真实问题'), true);

  for (const [refs, error] of [
    [decisionId('b'), /W2: missing reference decided-b/],
    ['R1', /W2: wrong reference type R1/]
  ]) {
    s.put('plan', 'plan', plan(refs));
    await assert.rejects(s.assemble(), { stderr: error });
  }
  s.put('plan', 'plan', plan(joint));
  s.put('acceptance', 'acceptance', s.acceptance.replace('id="AC1"', `id="AC1" data-decisions="${joint}"`));
  await assert.rejects(s.assemble(), { stderr: /AC1: data-decisions requires a work item or phase/ });
  s.put('acceptance', 'acceptance', s.acceptance);
  const jointChapter = chapterParts.get('b');
  jointChapter.put(jointChapter.html.replace('>都要<', '>都不要<'));
  await assert.rejects(s.assemble(), { stderr: /decision does not match a confirmed frozen answer/ });
  assert.deepEqual(JSON.parse(readFileSync(s.manifest, 'utf8')), manifest);
});

test('task commands name their own scripts in help and errors', () => {
  for (const name of ['validate-task.mjs', 'read-task.mjs']) {
    const script = fileURLToPath(new URL(`../scripts/${name}`, import.meta.url));
    const help = spawnSync(process.execPath, [script, '--help'], { encoding: 'utf8', windowsHide: true });
    assert.equal(help.status, 0);
    assert.ok(help.stdout.startsWith(`usage: ${name} `), help.stdout);
    const missing = spawnSync(process.execPath, [script], { encoding: 'utf8', windowsHide: true });
    assert.notEqual(missing.status, 0);
    assert.ok(missing.stderr.includes(`${name}: error:`), missing.stderr);
    assert.doesNotMatch(help.stdout + missing.stderr, /\.py\b/);
  }
});

test('AC7 invalid question references and acceptance status prevent final publication', async t => {
  const s = handoffFixture(t);
  for (const [question, error] of [['Q-missing', /missing reference Q-missing/], ['AC2', /wrong reference type AC2/]]) {
    s.put('plan', 'plan', s.plan.replace('deferred-b Q1', question));
    await assert.rejects(s.assemble(), { stderr: error });
  }
  s.put('plan', 'plan', s.plan);
  s.put('acceptance', 'acceptance', s.acceptance.replace('unverified', 'invalid'));
  await assert.rejects(s.assemble(), { stderr: /AC1: missing\/invalid criterion status/ });
  assert.deepEqual(readdirSync(dirname(s.file)), []);

  s.put('acceptance', 'acceptance', s.acceptance);
  await s.assemble();
  const finalHtml = readFileSync(s.file), manifest = readFileSync(s.manifest);
  s.put('plan', 'plan', s.plan.replace('deferred-b Q1', 'Q-missing'));
  await assert.rejects(s.assemble(), { stderr: /missing reference Q-missing/ });
  assert.deepEqual(readFileSync(s.file), finalHtml);
  assert.deepEqual(readFileSync(s.manifest), manifest);
  assert.deepEqual(readdirSync(dirname(s.file)).sort(), [basename(s.file), basename(s.manifest)].sort());
});

test('localized status, question labels and criterion rows preserve the manifest', async t => {
  const s = handoffFixture(t);
  const requirement = '<article id="R1" data-kind="requirement"><h3>报名回执</h3></article>';
  const work = 'id="W1" data-kind="work" data-requirements="R1" data-criteria="AC1" data-questions="deferred-b Q1"';
  const goal = '<p data-field="goal">保存报名回执。</p>';
  const effects = '<ul data-field="effects"><li>写线上数据库：保存报名回执</li></ul>';
  const criterion = 'id="AC1" data-kind="criterion" data-requirements="R1"';
  const scope = '报名人收到回执', action = '提交有效报名。', result = '能找到报名回执。';
  const proof = '<span data-field="evidence" data-evidence="screenshot">证据：消息页截图</span>';
  s.put('design', 'design', requirement + '<p id="Q1" data-kind="question">谁维护模板？</p>');
  s.put('plan', 'plan', `<article ${work}><h3>记录报名</h3>${goal}${effects}<span data-field="status">planned</span></article>`);
  s.put('acceptance', 'acceptance', `<article ${criterion}><h3>${scope}</h3><p>${action}</p><p>${result}${proof}</p><span data-field="status">unverified</span></article>`);
  await s.assemble();
  const manifest = readFileSync(s.manifest);

  s.put('design', 'design', requirement, {
    position: '方案定好了，开发还没开始。',
    next: '先保存报名回执。',
    open_questions: [{ id: 'Q1', text: '谁维护模板？', origin: 'user' }]
  });
  s.put('plan', 'plan', `<article ${work} class="work-item" data-number="1">
    <div class="work-heading"><h3>记录报名</h3><span data-field="status" data-status="planned">还没开始</span></div>
    ${goal}<p class="work-meta">做完能看到报名回执。</p>${effects}
    <details class="work-details"><summary>关联需求和验收</summary><a href="#AC1">${scope}</a></details>
    </article>`);
  const row = `<tr ${criterion}><th scope="row">${scope}</th><td>${action}</td><td>${result}${proof}</td>
    <td><span data-field="status" data-status="unverified"><strong>还没验</strong></span></td></tr>`;
  s.put('acceptance', 'acceptance', row);
  const { stdout: rowOut } = await s.assemble();
  const rowManifest = JSON.parse(readFileSync(s.manifest, 'utf8'));
  const oldManifest = JSON.parse(manifest);
  // Single-package plans auto-assign unlinked pending questions with a warning, and 4-cell rows format cleanly.
  assert.ok(JSON.parse(rowOut).warnings.some(w => w.includes('已自动归入唯一工作包 W1')));
  assert.deepEqual(rowManifest.packs[0].open_questions, oldManifest.packs[0].open_questions);
  assert.deepEqual(rowManifest.packs[0].acceptance_details, oldManifest.packs[0].acceptance_details);
  assert.equal(rowManifest.packs[0].acceptance_criteria[0],
    `AC1 · ${scope}\n    - 操作：${action}\n    - 预期：${result}\n    - 证据：消息页截图`);
  assert.doesNotMatch(rowManifest.packs[0].acceptance_criteria[0], /还没验|unverified/);
  const page = readFileSync(s.file, 'utf8');
  assert.match(page, /现在到哪了<\/span><p>方案定好了，开发还没开始。/);
  assert.match(page, /下一步<\/span><p>先保存报名回执。/);
  assert.match(page, /还没定的（3 件）/);
  // Unmarked <details> keeps its original heading; explicit data-field="reference" marks technical reference.
  const structured = page
    .replace(requirement, requirement + '<div id="P1" data-kind="setup">准备未报名的测试账号。</div>')
    .replace(goal, '<div data-field="goal"><ul><li>保存报名回执。</li><li>重复提交复用已有回执。</li></ul>' +
      '<details><summary>技术细节</summary><p>硬契约：失败只重试通知。</p></details>' +
      '<details data-field="reference"><summary>技术参考</summary><p>优先复用消息中心。</p></details></div>' +
      '<p data-field="check">联调前核实模板。</p><p data-field="check">确认测试环境队列开关。</p>')
    .replace(`<tr ${criterion}><th scope="row">${scope}</th><td>${action}</td>`,
      `<tr ${criterion} data-setup="P1"><th scope="row">${scope}</th><td><ol><li>提交有效报名。</li><li>打开站内消息。</li></ol><details><summary>命令</summary><pre>npm run dev\nnpm run check</pre></details></td>`);
  const [pack] = validateTask(structured, { handoff: true }).packs;
  assert.equal(pack.goal, [
    '【业务目标】',
    '  - 保存报名回执。',
    '  - 重复提交复用已有回执。',
    '  【技术细节】',
    '  - 硬契约：失败只重试通知。',
    '  【技术参考，可按实际代码调整】',
    '  - 优先复用消息中心。',
    '  【实施前核实】',
    '  - 联调前核实模板。',
    '  - 确认测试环境队列开关。'
  ].join('\n'));
  assert.equal(pack.acceptance_criteria[0], [
    `AC1 · ${scope}`,
    '    - 前提：准备未报名的测试账号。',
    '    - 操作：',
    '      1. 提交有效报名。',
    '      2. 打开站内消息。',
    '    - 命令：',
    '      npm run dev',
    '      npm run check',
    `    - 预期：${result}`,
    '    - 证据：消息页截图'
  ].join('\n'));
  assert.deepEqual(pack.open_questions, oldManifest.packs[0].open_questions);
  // Regression checks for command/step ordering, loose block spacing, unmarked details/empty-body summary, and blank criterion/evidence rejection.
  const orderedA = page.replace(
    `<tr ${criterion}><th scope="row">${scope}</th><td>${action}</td>`,
    `<tr ${criterion}><th scope="row">${scope}</th><td><ol><li>冻结<details><summary>命令</summary><pre>check-state</pre></details></li><li>解冻</li></ol></td>`
  );
  const orderedB = page.replace(
    `<tr ${criterion}><th scope="row">${scope}</th><td>${action}</td>`,
    `<tr ${criterion}><th scope="row">${scope}</th><td><ol><li>冻结</li><li>解冻<details><summary>命令</summary><pre>check-state</pre></details></li></ol></td>`
  );
  const acA = validateTask(orderedA, { handoff: true }).packs[0].acceptance_criteria[0];
  const acB = validateTask(orderedB, { handoff: true }).packs[0].acceptance_criteria[0];
  assert.notEqual(acA, acB);
  assert.ok(acA.indexOf('check-state') < acA.indexOf('2. 解冻'));
  assert.ok(acB.indexOf('2. 解冻') < acB.indexOf('check-state'));
  const spaced = page
    .replace(goal, '<div data-field="goal">额度 1<br>2 次告警<details><summary>禁止补发</summary></details><details><summary>技术参考（锁序必须先 A）</summary><p>说明</p></details></div>')
    .replace(`<td>${action}</td>`, '<td>额度 1<br>2 次<table><tr><td>20</td><td>35</td></tr></table></td>')
    .replace(`<td>${result}${proof}</td>`, `<td>告警 1<br>2 次${proof}</td>`);
  const spacedPack = validateTask(spaced, { handoff: true }).packs[0];
  assert.match(spacedPack.goal, /额度 1 2 次告警/);
  assert.match(spacedPack.goal, /禁止补发/);
  assert.match(spacedPack.goal, /【技术参考（锁序必须先 A）】/);
  assert.doesNotMatch(spacedPack.goal, /可按实际代码调整/);
  assert.match(spacedPack.acceptance_criteria[0], /额度 1 2 次 20 35/);
  assert.match(spacedPack.acceptance_criteria[0], /告警 1 2 次/);
  const blankEvidence = page.replace('证据：消息页截图', '证据：');
  assert.ok(validateTask(blankEvidence, { handoff: true }).errors.some(e => e.includes('证据标记是空的')));
  // Details-internal ordering (loose text + pre), paragraph spacing inside step details, evidence <br> spacing, and nested goal details semantics.
  const detOrderA = page.replace(`<td>${action}</td>`, '<td><details><summary>步骤</summary>冻结<pre>check</pre>解冻</details></td>');
  const detOrderB = page.replace(`<td>${action}</td>`, '<td><details><summary>步骤</summary>冻结解冻<pre>check</pre></details></td>');
  assert.notEqual(
    validateTask(detOrderA, { handoff: true }).packs[0].acceptance_criteria[0],
    validateTask(detOrderB, { handoff: true }).packs[0].acceptance_criteria[0]
  );
  const nestedSpace = page
    .replace(goal, '<div data-field="goal"><ul><li>锁 A<details><summary>仅限测试环境</summary><details data-field="reference"><summary>子参考</summary><p>锁 B</p></details></details>释放 A</li></ul></div>')
    .replace(`<td>${action}</td>`, '<td><ol><li>检查<details><summary>说明</summary><p>1</p><p>2</p></details>3 次</li></ol></td>')
    .replace('证据：消息页截图', '证据：1<br>2');
  const nestedPack = validateTask(nestedSpace, { handoff: true }).packs[0];
  assert.match(nestedPack.goal, /仅限测试环境/);
  assert.match(nestedPack.goal, /【子参考（可按实际代码调整）】\n  - 锁 B/);
  assert.ok(
    nestedPack.goal.indexOf('锁 A') < nestedPack.goal.indexOf('仅限测试环境') &&
    nestedPack.goal.indexOf('仅限测试环境') < nestedPack.goal.indexOf('锁 B') &&
    nestedPack.goal.indexOf('锁 B') < nestedPack.goal.indexOf('释放 A')
  );
  assert.match(nestedPack.acceptance_criteria[0], /1 2 3 次/);
  assert.match(nestedPack.acceptance_criteria[0], /- 证据：1 2/);
  const blankCriterion = page.replace(
    `<tr ${criterion}><th scope="row">${scope}</th><td>${action}</td><td>${result}${proof}</td>`,
    `<tr ${criterion}><th scope="row"></th><td></td><td>${proof}</td>`
  );
  assert.ok(validateTask(blankCriterion, { handoff: true }).errors.includes('AC1: missing readable criterion text'));
  assert.match(page, /data-question-origin="user"><span [^>]*>你提的<\/span> 谁维护模板？/);
  assert.match(page, /<tbody><tr id="AC1"/);
  assert.match(page, /<details id="record-info" class="record-info">/);
  assert.match(page, /<code>AC1<\/code> <a href="#AC1">报名人收到回执<\/a>/);
  assert.equal(readTaskText(page, { section: 'AC1' }), `${scope} | ${action} | ${result}证据：消息页截图\n还没验（unverified）`);
  // An older page labelled with the machine value prints it once; an unlabelled one prints the value.
  assert.equal(readTaskText(page.replace('<strong>还没验</strong>', 'unverified'), { section: 'AC1' }).split('\n').at(-1), 'unverified');
  assert.equal(readTaskText(page.replace('<strong>还没验</strong>', ''), { section: 'AC1' }).split('\n').at(-1), 'unverified');
  const invalidStatus = page.replace('data-status="unverified"><strong>还没验</strong>', 'data-status="">unverified');
  assert.deepEqual(validateTask(invalidStatus).errors, ['AC1: missing/invalid criterion status']);
});

// Expected bytes were captured from the original CLIs, with LF in the fixtures. 0.3.2 added evidence tags to the
// criteria and acceptance_details to the packs; handoffs now retain each question ID beside its text.
const taskFormatFixtures = fileURLToPath(new URL('./fixtures/task-format/', import.meta.url));
for (const name of readdirSync(taskFormatFixtures).sort()) {
  test(`task format matches the original output for ${name}`, () => {
    const directory = join(taskFormatFixtures, name);
    const page = join(directory, 'task.html');
    const html = readFileSync(page, 'utf8');
    const { section, questions, codes } = JSON.parse(readFileSync(join(directory, 'input.json')));
    for (const [file, script, args, call, input] of [
      ['validate.json', 'validate-task', [], () => JSON.stringify(validateTask(html), null, 2)],
      [
        'handoff.json',
        'validate-task',
        ['--handoff'],
        () =>
          JSON.stringify(validateTask(html, { handoff: true, expectedQuestions: questions }), null, 2),
        JSON.stringify(questions)
      ],
      ['read.txt', 'read-task', [], () => readTaskText(html)],
      ['section.txt', 'read-task', ['--section', section], () => readTaskText(html, { section })]
    ]) {
      const expected = readFileSync(join(directory, file), 'utf8').replaceAll('\r\n', '\n');
      const code = codes[file];
      if (code === 2) assert.throws(call, { message: expected.slice(0, -1) });
      else assert.equal(call() + '\n', expected, file);
      const cli = fileURLToPath(new URL(`../scripts/${script}.mjs`, import.meta.url));
      const actual = spawnSync(process.execPath, [cli, page, ...args], { input, windowsHide: true });
      assert.ifError(actual.error);
      assert.equal(actual.status, code, file);
      const bytes = Buffer.from(expected.replaceAll('\n', EOL));
      assert.deepEqual(actual.stdout, code === 2 ? Buffer.alloc(0) : bytes, file);
      assert.deepEqual(actual.stderr, code === 2 ? bytes : Buffer.alloc(0), file);
    }
  });
}

const noIdeas = '没有核心想法：设计方案开头可以写 3–5 条（见写作指引），loop 会把它们带进每个包的任务书';

// The acceptance-writing rules: each criterion names its evidence, vague words are flagged, and the
// handoff tells the loop what proves each criterion and who checks it.
const acceptanceFixtures = fileURLToPath(new URL('./fixtures/acceptance/', import.meta.url));
const validateCli = fileURLToPath(new URL('../scripts/validate-task.mjs', import.meta.url));
const handoffReport = name => {
  const run = spawnSync(process.execPath, [validateCli, '--handoff', join(acceptanceFixtures, `${name}.html`)], { input: '[]', encoding: 'utf8', windowsHide: true });
  return { status: run.status, report: JSON.parse(run.stdout) };
};

test('a criterion without evidence cannot be handed over, while a plan only read still validates', () => {
  const { status, report } = handoffReport('ac-missing-evidence');
  assert.equal(status, 1);
  assert.deepEqual(report.errors, [`AC2 没写拿什么当证据：在「应该看到」那一格加 <span data-field="evidence" data-evidence="output">证据：……</span>，类型用 output、screenshot、log、file 之一`]);
  assert.equal(validateTask(readFileSync(join(acceptanceFixtures, 'ac-missing-evidence.html'), 'utf8')).valid, true);
  const unknown = readFileSync(join(acceptanceFixtures, 'ac-good.html'), 'utf8').replace('data-evidence="output"', 'data-evidence="video"');
  assert.deepEqual(validateTask(unknown, { handoff: true }).errors, ['AC1 的证据类型「video」不认识：只能用 output、screenshot、log、file']);
});

test('vague words in a criterion are flagged without blocking, except inside quotes', () => {
  const { status, report } = handoffReport('ac-vague-words');
  assert.equal(status, 0);
  assert.deepEqual(report.warnings, ['AC1 用了「顺利」：换成看得见的结果，比如具体的文字、数字或状态', noIdeas]);
  assert.deepEqual(handoffReport('ac-good').report.warnings, [noIdeas]);
});

test("a feeling word inside the user's own choice or words is not flagged", async () => {
  const { userWords } = await import('../scripts/compose-document.mjs');
  const html = readFileSync(join(acceptanceFixtures, 'ac-vague-words.html'), 'utf8');
  const flagged = 'AC1 用了「顺利」：换成看得见的结果，比如具体的文字、数字或状态';
  assert.ok(validateTask(html, { handoff: true }).warnings.includes(flagged));
  assert.ok(!validateTask(html, { handoff: true, userWords: ['页面顺利打开'] }).warnings.includes(flagged));
  // Chosen labels and the user's own text count; options the user did not pick do not.
  assert.deepEqual(userWords({ nodes: [
    { options: [{ id: 'a', label: '完整日期' }, { id: 'b', label: '只写月日' }], answer: { option_ids: ['a'], text: '要能一眼看出' } },
    { options: [], answer: null }
  ] }), ['完整日期', '要能一眼看出']);
});

test("page dates follow the writer's local clock and keep UTC in the datetime attribute", () => {
  const module = JSON.stringify(new URL('../scripts/compose-document.mjs', import.meta.url).href);
  const stamp = TZ => JSON.parse(spawnSync(process.execPath, ['--input-type=module', '-e',
    `import { localStamp } from ${module}; console.log(JSON.stringify(localStamp(new Date('2026-12-18T07:04:00Z'))));`
  ], { env: { ...process.env, TZ }, encoding: 'utf8', windowsHide: true }).stdout);
  assert.deepEqual(stamp('America/Los_Angeles'), { day: '2026-12-17', text: '2026-12-17 23:04（UTC-08:00）' });
  assert.deepEqual(stamp('Asia/Shanghai'), { day: '2026-12-18', text: '2026-12-18 15:04（UTC+08:00）' });
  assert.deepEqual(stamp('UTC'), { day: '2026-12-18', text: '2026-12-18 07:04（UTC+00:00）' });
  const shell = readFileSync(new URL('../assets/writer-shell.html', import.meta.url), 'utf8');
  assert.ok(shell.includes('<time datetime="{{GENERATED}}">{{GENERATEDTEXT}}</time>'));
});

test('the handoff lists each criterion with its evidence and checker and keeps the criterion text', () => {
  const { status, report } = handoffReport('ac-good');
  assert.equal(status, 0);
  const [pack] = report.packs;
  assert.deepEqual(pack.acceptance_details, [
    { id: 'AC1', evidence: ['output'], checker: 'ai' },
    { id: 'AC2', evidence: ['screenshot'], checker: 'human' }
  ]);
  // The text field is the one grow-loop 0.2.6 and earlier read; it stays as before.
  assert.deepEqual(pack.acceptance_criteria, [
    'AC1 · 报名后回执写进数据库 运行 npm run check:receipt。 输出最后一行是「回执 1 条」。 证据：命令输出',
    'AC2 · 报名人在站内消息看到回执 用测试账号报名，再打开站内消息。 第一条消息标题是「报名成功」，正文有活动名称和报名日期。 证据：站内消息截图'
  ]);
});

test('an empty evidence tag or one outside the 应该看到 cell does not count', () => {
  const good = readFileSync(join(acceptanceFixtures, 'ac-good.html'), 'utf8');
  const empty = good.replace('<span data-field="evidence" data-evidence="output">证据：命令输出</span>', '<span data-field="evidence" data-evidence="output"></span>');
  assert.deepEqual(validateTask(empty, { handoff: true }).errors, ['AC1 的证据标记是空的：写上拿什么当证据，比如「证据：命令输出」']);
  const moved = good.replace('<br><span data-field="evidence" data-evidence="output">证据：命令输出</span></td>\n        <td>', '</td>\n        <td><span data-field="evidence" data-evidence="output">证据：命令输出</span>');
  assert.notEqual(moved, good);
  assert.deepEqual(validateTask(moved, { handoff: true }).errors, ['AC1 的证据标记要放在「应该看到」那一格']);
  assert.equal(validateTask(good, { handoff: true }).valid, true);
});

test('a table nested in an acceptance cell does not shift the evidence column', () => {
  const good = readFileSync(join(acceptanceFixtures, 'ac-good.html'), 'utf8');
  const nested = good.replace('<td>运行 <code>npm run check:receipt</code>。</td>', '<td>运行 <code>npm run check:receipt</code>。<table><tr><td>附表</td></tr></table></td>');
  assert.notEqual(nested, good);
  assert.equal(validateTask(nested, { handoff: true }).valid, true);
});

// Legacy cards without explicit confirmation stay readable, but confer no authority.
const ideasPage = () => readFileSync(join(acceptanceFixtures, 'core-ideas.html'), 'utf8');

test('core ideas go into the handoff with their sources, and a plan without them only gets a reminder', () => {
  const { status, report } = handoffReport('core-ideas');
  assert.equal(status, 0);
  assert.deepEqual(report.warnings.map(w => w.split(' ')[0]), ['decided-scope', 'decided-pick', 'decided-place']);
  assert.equal(report.core_ideas, undefined);
  assert.deepEqual(validateTask(ideasPage(), { handoff: true }).core_ideas, {
    confirmed: false,
    items: [
      { id: 'I1', text: '错题本只记「下次怎么做」。能变成下次照着做的规矩才进错题本。（出自第 1 题）', sources: ['decided-scope'] },
      { id: 'I2', text: '宁少勿滥。对不上的规矩比没有还糟。（出自第 1、2 题）', sources: ['decided-scope', 'decided-pick'] },
      { id: 'I3', text: '放在人看得见的地方。跟代码一起进仓库。（出自第 3 题）', sources: ['decided-place'] },
      { id: 'I4', text: '不自动销账。规矩一直有效，直到有人停用。（出自第 2 题）', sources: ['decided-pick'] }
    ],
    changes: []
  });
  const old = handoffReport('ac-good');
  assert.equal(old.status, 0);
  assert.deepEqual(old.report.warnings, [noIdeas]);
  assert.equal(old.report.core_ideas, undefined);
  // Only a handoff reminds; a plan that is only read stays quiet.
  assert.equal(validateTask(readFileSync(join(acceptanceFixtures, 'ac-good.html'), 'utf8')).warnings, undefined);
});

test('core ideas need at most five AI lines, each traced to a confirmed answer on the page', () => {
  const page = ideasPage();
  const extra = [5, 6].map(n => `<li data-kind="idea" id="I${n}" data-sources="decided-pick">第 ${n} 条。</li>`).join('');
  assert.deepEqual(validateTask(page.replace('</ol>', extra + '</ol>'), { handoff: true }).errors, ['核心想法要 1–5 条，现在是 6 条']);
  const two = page.replace(/<li data-kind="idea" id="I[34]"[^\n]*\n/g, '');
  assert.deepEqual(validateTask(two, { handoff: true }).errors, []);
  assert.deepEqual(validateTask(page.replace(' data-sources="decided-place"', ''), { handoff: true }).errors,
    ['I3 没写出自哪几题：加 data-sources，写上页面里已定回答的编号']);
  assert.deepEqual(validateTask(page.replace('data-sources="decided-place"', 'data-sources="decided-nowhere"'), { handoff: true }).errors,
    ['I3: missing reference decided-nowhere']);
  assert.deepEqual(validateTask(page.replace('data-sources="decided-place"', 'data-sources="R1"'), { handoff: true }).errors,
    ['I3: wrong reference type R1']);
});

test('unconfirmed core ideas and their change record reach the handoff', () => {
  const change = '<ul><li data-kind="idea-change" id="IC1" data-at="2026-12-20">原来：<span data-field="from">全部都记</span> → 现在：<span data-field="to">只记下次怎么做</span>，因为 <span data-field="why">草稿没人确认</span></li></ul>';
  const page = ideasPage()
    .replace('data-kind="ideas" id="core-ideas"', 'data-kind="ideas" id="core-ideas" data-confirmed="false"')
    .replace('</ol>', '</ol>' + change);
  const report = validateTask(page, { handoff: true });
  assert.deepEqual(report.errors, []);
  assert.equal(report.core_ideas.confirmed, false);
  assert.deepEqual(report.core_ideas.changes, [{ id: 'IC1', from: '全部都记', to: '只记下次怎么做', why: '草稿没人确认', at: '2026-12-20' }]);
  assert.equal(report.core_ideas.items.length, 4);
  assert.deepEqual(validateTask(page.replace('<span data-field="why">草稿没人确认</span>', ''), { handoff: true }).errors,
    ['IC1: 核心想法的改动要写清原来、现在和为什么改']);
});

test('the exported manifest carries the core ideas next to the packs', async t => {
  const s = handoffFixture(t, frozen => {
    frozen.nodes[0].answer = { option_ids: [], text: '只记下次怎么做' };
    frozen.nodes.push({ ...frozen.nodes[0], id: 'core-ideas', question: '确认这些核心想法吗？',
      depends_on: [], answer: { option_ids: [], text: '行' } });
  });
  for (const { id } of s.status.source.chapters) {
    const { chapter_id, title, deferred_questions, html } = renderChapter(s.status, s.frozen, id, '<p>章节说明</p>');
    s.put(`chapter-${id}`, 'chapter', html, { chapter_id, title, ...(deferred_questions && { deferred_questions }) });
  }
  const lines = ['只记下次怎么做。', '宁少勿滥。', '放在看得见的地方。'];
  const ideas = lines.map((line, n) => `<li data-kind="idea" id="I${n + 1}" data-sources="${decisionId('a')}">${line}</li>`).join('');
  s.put('design', 'design', `<section data-kind="ideas" id="core-ideas" data-confirmed="true"><h3>核心想法</h3><ol>${ideas}</ol></section>
    <p data-kind="requirement" id="R1">报名后发送通知</p>
    <ul><li data-kind="question" id="Q1">谁维护<strong>通知模板</strong>？</li><li data-kind="question" id="Q2">谁确认交付日期？</li></ul>`);
  await s.assemble();
  const manifest = JSON.parse(readFileSync(s.manifest, 'utf8'));
  assert.deepEqual(Object.keys(manifest), ['project', 'upstream_source', 'core_ideas', 'packs']);
  assert.deepEqual(manifest.core_ideas, {
    confirmed: true,
    items: lines.map((text, n) => ({ id: `I${n + 1}`, text, sources: [decisionId('a')] })),
    changes: []
  });
  // The card opens the design view, ahead of the chapters.
  const page = readFileSync(s.file, 'utf8');
  assert.ok(page.indexOf('data-kind="ideas"') < page.indexOf('class="chapter"'));
});

test('only the frozen list reaches the final card and the handoff, including user additions', async t => {
  const original = { id: 'one', title: '旧归纳', reason: '归纳依据', sources: ['a'] };
  const proposed = [original, { ...original, id: 'two', title: '不必贯穿所有开发项' }];
  const items = [{ ...original, title: '只选 A & B <当前>' }, { id: 'user-1', title: '自行补充', reason: '', sources: [] }];
  for (const [confirmed, kept] of [[true, items], [true, []], [false, []]]) {
    const s = handoffFixture(t, tree => {
      tree.core_ideas = { proposed, confirmed, items: kept };
    });
    for (const { id, title } of s.status.source.chapters) {
      const part = renderChapter(s.status, s.frozen, id, '<p>说明</p>');
      s.put('chapter-' + id, 'chapter', part.html, { chapter_id: id, title, deferred_questions: part.deferred_questions });
    }
    await s.assemble();
    const page = readFileSync(s.file, 'utf8');
    const manifest = JSON.parse(readFileSync(s.manifest, 'utf8'));
    if (kept.length) {
      assert.equal(manifest.core_ideas.confirmed, true);
      assert.deepEqual(manifest.core_ideas.items.map(i => i.text), ['只选 A & B <当前> 归纳依据', '自行补充']);
      assert.deepEqual(manifest.core_ideas.items[0].sources, ['decided-a']);
      assert.equal(manifest.core_ideas.changes.length, 2);
      assert.match(page, /A &amp; B &lt;当前&gt;/);
      writeFileSync(s.file, page.replace('只选 A', '擅自改为 C'));
      await assert.rejects(s.assemble('--existing'), /冻结确认记录/);
    } else {
      assert.equal(manifest.core_ideas, undefined);
      assert.equal(page.includes('AI 归纳，尚未确认'), !confirmed);
      if (confirmed) assert.ok(!page.includes('旧归纳'));
    }
  }
});

test('an unanswered core-ideas question marks the ideas as not seen instead of holding up the loop', async t => {
  const s = handoffFixture(t, frozen => {
    frozen.nodes[0].answer = { option_ids: [], text: '只记下次怎么做' };
    frozen.nodes.push({ ...frozen.nodes[0], id: 'core-ideas', question: '核心想法：我归纳了 3 条，改哪条直接写，没意见回「行」。',
      depends_on: [], answer: { option_ids: [], text: '', deferred: true } });
  });
  for (const { id } of s.status.source.chapters) {
    const { chapter_id, title, deferred_questions, html } = renderChapter(s.status, s.frozen, id, '<p>章节说明</p>');
    assert.ok(!(deferred_questions ?? []).some(question => question.startsWith('核心想法')));
    s.put(`chapter-${id}`, 'chapter', html, { chapter_id, title, ...(deferred_questions && { deferred_questions }) });
  }
  const ideas = ['只记下次怎么做。', '宁少勿滥。', '放在看得见的地方。']
    .map((line, n) => `<li data-kind="idea" id="I${n + 1}" data-sources="${decisionId('a')}">${line}</li>`).join('');
  s.put('design', 'design', `<section data-kind='ideas' id='core-ideas-card' data-confirmed='false'><h3>核心想法 <span class="question-origin">AI 归纳，你还没看过</span></h3><ol>${ideas}</ol></section>
    <p data-kind="requirement" id="R1">报名后发送通知</p>
    <ul><li data-kind="question" id="Q1">谁维护<strong>通知模板</strong>？</li><li data-kind="question" id="Q2">谁确认交付日期？</li></ul>`);
  await s.assemble();
  const manifest = JSON.parse(readFileSync(s.manifest, 'utf8'));
  assert.equal(manifest.core_ideas, undefined);
  assert.ok(!manifest.packs.flatMap(({ open_questions }) => open_questions).some(question => question.startsWith('核心想法')));
  const page = readFileSync(s.file, 'utf8');
  assert.doesNotMatch(page, /data-kind="question"[^>]*>[^<]*<[^>]*>[^<]*<\/span> <a[^>]*>核心想法/);
  // The card opens the design view in either quoting, and the transcript says what the empty answer means.
  assert.ok(page.indexOf("data-kind='ideas'") < page.indexOf('class="chapter"'));
  assert.match(page, /核心想法：我归纳了 3 条，改哪条直接写，没意见回「行」。<\/span> <span class="question-origin">没答，核心想法标了没看过<\/span>/);
});

test('frozen pre-interview premises render as verifiable decisions, block unlinked handoff, and flow into manifest and core ideas', async t => {
  const s = handoffFixture(t, tree => {
    tree.premises = [
      { id: 'readonly_db', title: '绝不改写真机库', detail: '只读副本核对，不触碰真实数据库' },
      { id: 'keep_ui', title: '本轮不改左栏大界面' }
    ];
    tree.core_ideas = {
      proposed: [{ id: 'I1', title: '守住只读边界', reason: '保护真机数据安全', sources: ['readonly_db'] }],
      confirmed: true,
      items: [{ id: 'I1', title: '守住只读边界', reason: '保护真机数据安全', sources: ['readonly_db'] }]
    };
  });
  for (const { id, title } of s.status.source.chapters) {
    const part = renderChapter(s.status, s.frozen, id, '<p>章节说明</p>');
    s.put('chapter-' + id, 'chapter', part.html, { chapter_id: id, title, deferred_questions: part.deferred_questions });
  }

  // Missing link for premise-readonly_db and premise-keep_ui must fail final handoff validation!
  await assert.rejects(s.assemble(), /开场前已定前提未关联开发项或约束：premise-readonly_db、premise-keep_ui/);

  // Hand-written premises card is rejected when frozen premises exist.
  s.put('design', 'design', `<section data-premises-record="v2"></section><p data-kind="requirement" id="R1">报名后发送通知</p>`);
  await assert.rejects(s.assemble(), /开场前提由冻结记录生成/);

  // Link premise-readonly_db on a global constraint and premise-keep_ui on the work package (or requirement).
  s.put('design', 'design', `
    <p data-kind="constraint" id="C1" data-global="true" data-sources="premise-readonly_db">任何回放与抽样只能读取只读副本，严禁写原库。</p>
    <p data-kind="requirement" id="R1" data-sources="premise-keep_ui">报名后发送通知，且本轮不改左栏大界面</p>
    <ul><li data-kind="question" id="Q1">谁维护<strong>通知模板</strong>？</li><li data-kind="question" id="Q2">谁确认交付日期？</li></ul>`);
  await s.assemble();

  const page = readFileSync(s.file, 'utf8');
  const manifest = JSON.parse(readFileSync(s.manifest, 'utf8'));
  assert.match(page, /id="pre-interview-premises"[^>]*data-premises-record="v2"/);
  assert.match(page, /id="premise-readonly_db"[^>]*data-kind="decision" data-origin="premise"/);
  assert.match(page, /id="premise-keep_ui"[^>]*data-kind="decision" data-origin="premise"/);
  assert.deepEqual(manifest.core_ideas.items[0].sources, ['premise-readonly_db']);
  assert.ok(manifest.packs[0].preserve_behaviors.some(b => b.includes('C1 · 任何回放与抽样只能读取只读副本')));
  const keepUiDecision = manifest.packs[0].decisions.find(d => d.question === '开场前已定前提');
  assert.ok(keepUiDecision);
  assert.equal(keepUiDecision.decision, '开场前提（开场前已定）：本轮不改左栏大界面');
  assert.doesNotMatch(keepUiDecision.decision, /^你的原话：/);

  // Bypass 1 closed: even without data-handoff-format="2" on --existing, unlinked premises still fail!
  const downgradedUnlinked = page
    .replace(' data-handoff-format="2"', '')
    .replace(' data-sources="premise-keep_ui"', '');
  writeFileSync(s.file, downgradedUnlinked);
  await assert.rejects(s.assemble('--existing'), /开场前已定前提未关联开发项或约束：premise-keep_ui/);
  // Bypass 2 closed: validateDocument (used by server ready & restart recovery) also blocks unlinked premises!
  assert.throws(() => validateDocument(s.file, s.frozen), /开场前已定前提未关联开发项或约束：premise-keep_ui/);

  // R5.1: validateDocument rejects invalid data-replaces with a nonexistent data-sources ref, and reports missing work ref without throwing TypeError.
  const bogusReplace = page.replace(
    'data-sources="premise-keep_ui"',
    'data-replaces="premise-keep_ui" data-sources="decided-missing"'
  );
  writeFileSync(s.file, bogusReplace);
  assert.throws(() => validateDocument(s.file, s.frozen), /missing reference decided-missing/);
  const brokenWorkRef = page.replace('data-requirements="R1"', 'data-requirements="R_MISSING"');
  writeFileSync(s.file, brokenWorkRef);
  assert.throws(() => validateDocument(s.file, s.frozen), /missing reference R_MISSING/);

  // R5.2: hiding the exact verbatim frozen premises card inside <template> while removing decision-contract markers still fails validateDocument and --existing!
  const cardMatch = page.match(/<section id="pre-interview-premises"[\s\S]*?<\/section>/);
  assert.ok(cardMatch);
  const templateHidden = page
    .replace(cardMatch[0], '<!--PREMISE_SLOT-->')
    .replaceAll('data-decision-contract="v2"', '')
    .replaceAll('data-interview-transcript="v2"', '')
    .replaceAll('data-kind="decision"', 'data-legacy-decision="true"')
    .replace('<!--PREMISE_SLOT-->', `<template>${cardMatch[0]}</template>`);
  assert.ok(templateHidden.includes(cardMatch[0]));
  writeFileSync(s.file, templateHidden);
  assert.throws(() => validateDocument(s.file, s.frozen), /开场前已定前提与冻结记录不一致/);
  await assert.rejects(s.assemble('--existing'), /开场前已定前提与冻结记录不一致/);

  // R5.2b: hiding all work items inside <template> (while premises stay visible) must fail validateDocument and --existing!
  const hiddenWork = page.replace(/(<section\b[^>]*id="plan-view"[^>]*>)([\s\S]*?)(<\/section>)/, '$1<template>$2</template>$3');
  assert.notEqual(hiddenWork, page);
  writeFileSync(s.file, hiddenWork);
  assert.throws(() => validateDocument(s.file, s.frozen), /文档缺少 work/);
  await assert.rejects(s.assemble('--existing'), /文档缺少 work/);
  // Direct validateTask(decisionsOnly + checkPremiseLinks) with 0 visible work items also rejects unlinked premises.
  assert.equal(validateTask(hiddenWork, { decisionsOnly: true, checkPremiseLinks: true }).valid, false);
  // Missing ID on an extra decision element returns clean InputError (422), never a TypeError.
  const idlessDecision = page.replace('</main>', '<div data-kind="decision"><span data-field="question">Q</span><span data-field="answer">A</span></div></main>');
  writeFileSync(s.file, idlessDecision);
  assert.throws(() => validateDocument(s.file, s.frozen), err => err.code === 422 && /decision does not match/.test(err.message));

  // M5: replacing a premise via data-replaces warns when confirmed core_ideas still cites the retired premise.
  const replacedPage = page.replace(
    'data-global="true" data-sources="premise-readonly_db"',
    'data-global="true" data-replaces="premise-readonly_db" data-sources="decided-a"'
  );
  const replacedReport = validateTask(replacedPage, { handoff: true });
  assert.deepEqual(replacedReport.errors, []);
  assert.equal(replacedReport.valid, true);
  assert.ok((replacedReport.warnings ?? []).some(w => w.includes('核心想法') && w.includes('premise-readonly_db')));

  // Tampering with the rendered frozen premises card fails validateDocument on re-assembly.
  writeFileSync(s.file, page.replace('绝不改写真机库', '随便改写原库'));
  await assert.rejects(s.assemble('--existing'), /开场前已定前提与冻结记录不一致/);
});
