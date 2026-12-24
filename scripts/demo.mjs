import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { composeDocument } from './compose-document.mjs';
import { validateDocument } from './document.mjs';
import { chapters } from '../assets/topics.mjs';

const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log(
    'node scripts/demo.mjs [--port 0]\nRead-only synthetic reading-club example. No model or real interview data.'
  );
  process.exit(0);
}
const root = mkdtempSync(join(tmpdir(), 'grow-me-demo-')),
  stateFile = join(root, 'tree.json'),
  documentFile = join(root, 'reading-club.html');
const question = (id, text, answer, round = 1, depends_on = []) => ({
  id,
  question: text,
  rationale: '合成示例：这项决定用于界定对应话题的范围。',
  input: 'text',
  options: [],
  answer: { option_ids: [], text: answer },
  depends_on,
  status: 'answered',
  round
});
const tree = {
  schema_version: 2,
  session_id: 'synthetic-reading-club-' + randomUUID(),
  topic: '示例 · 周末读书会报名（合成数据）',
  revision: 0,
  current_round: 3,
  status: 'complete',
  nodes: [
    question(
      'purpose',
      '这次报名页要解决什么？',
      '组织一场周末读书会，让参与者在同一处了解活动、报名与取消。'
    ),
    question('people', '谁会使用报名页？', '参与者从手机报名，组织者查看名单。'),
    question('capacity', '活动的名额怎么管理？', '每场 12 个名额，满员后进入候补。'),
    question('privacy', '报名信息保留多久？', '只收昵称与联系方式；活动结束七天后删除。'),
    question('cancel', '报名后能取消吗？', '开始前两小时可以自行取消。', 2, ['purpose']),
    question(
      'organizer',
      '组织者最常做什么？',
      '查看已报名人数、候补顺序，以及需要联系的参与者。',
      2,
      ['people']
    ),
    question(
      'promotion',
      '空出名额时怎么补位？',
      '按候补先后顺序通知下一位，不自动替对方确认。',
      2,
      ['capacity']
    ),
    question('access', '谁能看联系方式？', '仅本场活动的组织者；公开页面只显示人数。', 2, [
      'privacy'
    ]),
    question('receipt', '报名成功后怎么知道？', '页面立即显示确认状态、活动时间与取消入口。', 3, [
      'cancel'
    ]),
    question('export', '是否需要导出名单？', '首版在页面查看，暂不提供导出文件。', 3, [
      'organizer'
    ]),
    question('duplicate', '同一个人能重复报名吗？', '同场活动只保留一条有效报名。', 3, [
      'promotion',
      'people'
    ]),
    question(
      'deletion',
      '删除后怎么确认？',
      '组织者能看到清理完成的状态，公开页面没有个人信息。',
      3,
      ['access']
    )
  ]
};
writeFileSync(stateFile, JSON.stringify(tree, null, 2) + '\n', 'utf8');
const port = args.includes('--port') ? args[args.indexOf('--port') + 1] : '0';
const child = spawn(
  process.execPath,
  [
    fileURLToPath(new URL('./server.mjs', import.meta.url)),
    '--state',
    stateFile,
    '--document',
    documentFile,
    '--port',
    port
  ],
  { stdio: ['ignore', 'pipe', 'inherit'] }
);
process.on('SIGINT', () => child.kill('SIGTERM'));
process.on('SIGTERM', () => child.kill('SIGTERM'));
try {
  const started = await Promise.race([
    once(child.stdout, 'data').then(([value]) => JSON.parse(String(value))),
    once(child, 'exit').then(([code]) => {
      throw Error('Demo server did not start: ' + code);
    })
  ]);
  const control = async (action, extra = {}) => {
    const response = await fetch(started.url + '/document/control', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        action,
        expected_session_id: tree.session_id,
        expected_revision: 0,
        ...extra
      })
    });
    const body = await response.json();
    if (!response.ok) throw Error(body.error);
    return body;
  };
  let status = await control('retry');
  status = await control('claim', { job_id: status.job_id });
  const esc = text =>
      text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;'),
    source = {
      session_id: status.source.session_id,
      revision: 0,
      digest: status.source.digest,
      job_id: status.job_id
    };
  const roots = chapters(tree),
    titles = ['报名与取消', '参与者与组织者', '名额与候补', '隐私与清理'];
  const parts = roots.map((chapter, i) => ({
    source,
    view: 'chapter',
    chapter_id: chapter.id,
    title: titles[i],
    html:
      '<p>合成示例，仅用于演示章节阅读，不是已完成的真实项目。</p>' +
      chapter.nodes
        .map(
          n =>
            `<details><summary>${esc(n.question)}</summary><p>${esc(n.answer.text)}</p></details>`
        )
        .join('') +
      `<p><a href="#R${i + 1}">需求</a> · <a href="#W${i + 1}">开发项</a> · <a href="#AC${i + 1}">验收</a></p>`
  }));
  parts.push({
    source,
    view: 'design',
    title: '周末读书会报名 · 合成示例',
    summary: '示例展示回答如何分属主题章节。全部问题、答案和计划均为公开的合成数据。',
    updated: '合成演示',
    html: '<p id="P1" data-kind="setup">在测试环境打开周末读书会，准备本场组织者账号和测试会员账号。</p>' + titles
      .map(
        (title, i) =>
          `<article id="R${i + 1}" data-kind="requirement"><h3>R${i + 1} · ${title}</h3><p>按对应主题中已列出的示例边界提供报名页能力；此条仅是示例需求。</p></article>`
      )
      .join('')
  });
  parts.push({
    source,
    view: 'plan',
    html: titles
      .map(
        (title, i) =>
          `<article id="W${i + 1}" data-kind="work" data-requirements="R${i + 1}" data-criteria="AC${i + 1}"${i === 2 ? ' data-depends="W1 W2"' : ''}><h3>W${i + 1} · ${title}</h3><p><span data-field="status">planned</span> · 示例开发项，尚未实施。</p><p><a href="#R${i + 1}">需求</a> · <a href="#AC${i + 1}">验收标准</a></p></article>`
      )
      .join('')
  });
  parts.push({
    source,
    view: 'acceptance',
    html: [
      ['报名后能取消', ['选择明天有余位的场次，以未报名会员身份报名。', '核对确认页的活动时间，点击取消。'], '报名时显示已确认和取消入口，取消后名额恢复。'],
      ['组织者核对名单', ['选择已有报名及候补的场次。', '以本场组织者身份打开名单。'], '能看见报名人数、候补顺序及联系方式，页面没有导出入口。'],
      ['满员后按顺序补位', ['打开明天已有 12 人报名的场次，确认甲、乙依次候补。', '让一名已报名会员取消，查看甲、乙的测试收件箱。', '切换至组织者账号，查看本场名单。'], '只有甲收到补位通知，甲未确认前仍有 11 人正式报名。'],
      ['公开页面保护隐私', ['选择有报名记录的活动。', '退出登录，从公开入口打开活动。'], '只显示参加人数，看不到报名人的昵称和联系方式。']
    ].map(([title, steps, result], i) =>
      `<tr id="AC${i + 1}" data-kind="criterion" data-setup="P1" data-requirements="R${i + 1}"${i === 2 ? ' data-final="true" data-needs="W1 W2"' : ''}>
        <th>${title}</th><td><ol>${steps.map(step => '<li>' + step + '</li>').join('')}</ol>
        <details><summary>取证说明</summary>记录同一场次、测试版本和操作时间，遮盖联系方式。</details></td>
        <td>${result}<br><span data-field="evidence" data-evidence="screenshot">证据：操作前后截图</span></td>
        <td><span data-field="status" data-status="unverified">还没验</span></td></tr>`).join('')
  });
  writeFileSync(documentFile, composeDocument(status, parts).html, 'utf8');
  validateDocument(documentFile, tree, status.job_id);
  await control('ready', { job_id: status.job_id });
  console.log(
    JSON.stringify({
      url: started.url,
      kind: 'synthetic-read-only-demo',
      state_file: stateFile,
      document_file: documentFile
    })
  );
  const [code] = await once(child, 'exit');
  process.exitCode = code ?? 0;
} catch (error) {
  console.error(error.message);
  child.kill('SIGTERM');
  process.exitCode = 1;
}
