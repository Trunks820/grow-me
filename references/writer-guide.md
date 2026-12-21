# Built-in writer guide

Use this guide for grow-me's three-view format. If the optional `project-requirement-writer` is installed, borrow its writing guidance; this guide's format and grow-me's shell and checks still decide. Retain any existing task page.

## Write from confirmed decisions

- 根据冻结答案和保存前已核对的事实，在相关开发项说明规模增长时的性能风险和关键失败路径。把已确认的性能要求、异常时应保留的数据和用户可见结果写成可核验的验收步骤。缺少依据的阈值或处理策略列为建议或待定，不写进验收条件。
- 涉及存量功能时，在对应开发项的目标中写清本次改变什么、哪些旧行为必须保持。将已确认且容易受影响的旧行为写进关联验收步骤，说明原有角色或历史记录在同样操作后应看到的结果。区分现状与已确认的业务要求，未定取舍放入「还没定的」。

- 正文用大白话，先说结论，再说细节。每章用一句话讲清决定，接着写「你会看到」和「为什么」。章节短标题讲主题。写出人在什么情况下做什么、会看到什么。
- 正文不写编号、英文状态词、会话号或 revision。正文链接显示名字。需求、开发项和验收的编号放在 `id`、`data-*` 及锚点地址里。脚本生成页末的「记录信息」和「编号对照」。
- Write the goal in `design.summary`, the actual progress in `design.position`, and the next concrete action in `design.next`. A saved plan can still be waiting for development and acceptance.
- Keep confirmed decisions, AI proposals and unresolved questions distinct. Let `render-chapter.mjs` put each question, its selected options and exact notes under the chapter's closed 「访谈原话」. Keep tentative answers tentative. Use the frozen chapter anchors for named cross-topic links.
- Put unresolved items in the opening 「还没定的」. Use `design.open_questions` for items raised outside the frozen questions and for AI suggestions that need a decision. Each item has a stable `id`, plain `text`, and `origin` of `user` (你提的), `suggestion` (AI 的建议), or `deferred` (待定的题). An optional `chapter_id` links it to the chapter. The assembler adds frozen pending questions and counts the entries. Link dependent work to the pending item by name.

## One HTML, three views

1. **设计方案** — Open questions, topic chapters, and remaining requirements and constraints. Canonical requirements carry `data-kind="requirement"` and a stable `id`. Use `data-kind="constraint"` and `data-global="true"` for genuinely shared constraints.
2. **开发清单** — One numbered card per verifiable work item. Use `class="work-item"`, `data-number`, `data-kind="work"` (or `phase`), a named heading and `data-field="goal"` for the work. Show what will be observable when it is done, any prerequisites, the irreversible actions, and the status. Keep named links to the requirements, acceptance criteria and open questions in a closed `<details class="work-details">`. The shell adds the copy control there.
3. **验收标准** — Write one four-cell `<tr>` per criterion in the acceptance part. The assembler adds the table and column labels 「验什么」「怎么做」「应该看到」「结论」. Keep the criterion's stable ID and source requirements. Follow [验收怎么写](#验收怎么写) below. Record runs only when they took place. Human acceptance is 「还没验」 until the human confirms it.

Use `data-field="status"` with a canonical `data-status` and a Chinese label.

| 属性值 | 页面文字 |
| --- | --- |
| `planned` | 还没开始 |
| `in-progress` | 进行中 |
| `implemented` | 已实现 |
| `verified` | 已验收 |
| `passed` | 通过 |
| `failed` | 没通过 |
| `unverified` | 还没验 |
| `blocked` | 卡住了 |
| `stale` | 要重验 |

开发项示例

```html
<article id="W2" class="work-item" data-kind="work" data-number="2"
         data-requirements="R1" data-criteria="AC1" data-depends="W1" data-questions="Q1"
         data-decisions="decided-channel">
  <div class="work-heading">
    <h3>报名后发站内回执</h3>
    <span data-field="status" data-status="planned">还没开始</span>
  </div>
  <p data-field="goal">报名成功时往用户的站内消息发一条回执。</p>
  <p class="work-meta"><strong>做完能看到</strong> 报名人打开站内消息就能找到回执。</p>
  <p class="work-meta"><strong>先做完</strong> <a href="#W1">第 1 包 · 保存报名结果</a></p>
  <div class="work-effects" data-field="effects"><strong>撤不回的动作</strong><ul><li>无</li></ul></div>
  <details class="work-details">
    <summary>关联需求和验收</summary>
    <ul>
      <li><a href="#R1">报名回执</a></li>
      <li><a href="#AC1">报名人收到回执</a></li>
      <li><a href="#Q1">谁维护回执模板？</a></li>
    </ul>
  </details>
</article>
```

In 开发清单, add one `data-field="effects"` block inside each work item or phase. List the irreversible actions that executing that item will perform, one per `<li>`. Use `<li>无</li>` when the item has none. The attribute can go directly on the `<ul>`. The manifest exports only the list items, in order, with normalized whitespace. A standalone `无` is omitted. An older plan without the block still exports an empty list.

- Include writes to production or other real databases (including running migrations), deployments or enabling production flags, outbound messages, notifications or emails, paid API calls (including batch calls), and deleting or overwriting user data.
- Exclude local commits, work against test databases, and code-only changes. For a migration script that will be written but left unrun, mention the irreversible production step in the handoff notes.

Keep business operations and outcomes readable. Fold commands, schema details and run logs into adjacent native `<details>` sections. All canonical text must remain in semantic HTML and readable offline without scripts; the bundled shell handles tabs, anchors and read-only task packages.

Use space-separated IDs in `data-questions="deferred-timing Q1"` on every work item that needs those answers. Use the generated pending-entry IDs for deferred interview questions. Unlinked pending items go to the first work item without dependencies.

List the confirmed interview answers each work item relies on in `data-decisions="decided-channel decided-timing"`. `render-chapter.mjs` gives every confirmed answer in the chapter transcript an ID: `decided-<node-id>` when the node ID contains only ASCII letters, digits, `_` and `-`, otherwise the generated ID shown in the preview. Deferred and unclear answers get none. The manifest copies each linked answer's question, selected options and verbatim note into that pack's `decisions`, and final assembly rejects an answer that no longer matches the frozen tree. Unlinked confirmed answers go to the first work item without dependencies.

## 核心想法

默认关闭。正常收尾、[查漏](gap-check.md)补问结束和提前出方案都发普通 `offer`，不附 `ideas`。处于 `waiting_for_save` 时等待。只有网页点了「核对核心想法」、回执为 `ready_for_ai` 且 `ideas_requested: true` 时，才以最终回答归纳。没有合适来源就发 `ideas: []`。不要把这张卡片贴到聊天里再确认。

```json
{
  "action": "offer",
  "expected_session_id": "当前会话",
  "expected_revision": 8,
  "ideas": [
    {"id":"I1", "title":"只记下次怎么做", "reason":"下次能够直接照着做，才值得长期保留。", "sources":["scope","record"]}
  ]
}
```

只写做反了就违背用户目标的决定，通常 1–3 条，最多 5 条。结论建议 20 字内，理由 40 字内。服务对新归纳限制为每条结论 32 字、理由 60 字、合计 200 字。超长就重新归纳，不能机械截断。把视觉细节、接口、参数等保留在对应方案和验收标准里。`id` 为稳定短编号，重新归纳时同一事项保留原编号。`sources` 填仍有效的已定题目 ID，不能填章节号、未决原话或 `decided-…`。如已有追问定案，须包含对应的新题。不得把猜测、待定内容或已拒绝的分支写进结论。发布成功后重新读取修订号。

网页允许逐条编辑、移除、撤销和直接补充，修改在确认前只是本地草稿。移除只表示不放在核心想法里，原题原话仍有效。保存后先读冻结树 `core_ideas`。只有 `confirmed` 为 `true` 时，才按 `items` 的原文写各章，不得沿用 `proposed` 中已被修改或移除的说法。未经确认的归纳只作提示，不能进入开发要求、验收依据或正式交接约束。

新访谈由组装器直接生成卡片、来源及修改记录，写作时不要再手写 `data-kind="ideas"` 卡片。确认后保留的条目由程序写进 `task.manifest.json` 顶层 `core_ideas`，全部移除或跳过确认时无此项。旧访谈的文字题仍可回看，旧文档缺少明确确认标记时，不据此认定用户已确认。

## 验收怎么写

验收是交给开发和审查的合同：另一个 AI 只拿到这一行和项目的说明书，就能照着做完并交回证据，不用回头问人「怎么启动、点哪里」。

- **一行只验一件事。** 一格里出现「依次办」「再试一次」或用顿号串了几件事，就拆成几行，各有自己的编号。
- **「怎么做」写成步骤。** 从哪里开始（怎么启动、打开哪个地址、用什么账号或数据），然后点哪里、运行什么，按顺序写。启动和测试的命令照抄项目说明书：仓库根目录的 `VERIFY.md`，没有就看 `AGENTS.md` 或 `README` 里的启动和测试命令。保存前没记下这些命令的，保存后可以直接读这几个说明文件，但不读代码。都找不到时，在该行「怎么做」写「待调查：执行者先从项目脚本和配置确认启动和测试方式，再按以下步骤验证」，接着写可确定的操作。不要编造命令，也不要把缺运行说明列入「还没定的」或 `open_questions`。保留验收标准、证据类型和原定 checker。执行时仍无法验证的，记录阻塞原因和缺失的证据，保持未验证。命令和长路径收进这一格的 `<details><summary>命令</summary><pre>…</pre></details>`。
- **「应该看到」写看得见的结果。** 具体的文字、数字、状态，或文件里的哪几行。不写感觉词：顺利、流畅、顺畅、清楚、准确、完整、正常、合理、友好、及时。引号里的原文（比如按钮名「完整方案」）和用户选过的选项、写过的原话不算，不用为了消掉提醒改用户的说法。定稿检查遇到感觉词会提醒，不拦。
- **写明拿什么当证据。** 在「应该看到」那一格末尾加 `<span data-field="evidence" data-evidence="类型">证据：……</span>`。类型是 `output`（命令输出）、`screenshot`（截图）、`log`（日志片段）或 `file`（文件，或文件里的几行）。交接定稿时缺了会被拦下；只拿来看的旧方案不受影响，旧方案要重新定稿时补上。
- **标出只能人验的。** 要看主观效果、要用真账号或真钱、要人在场的，在这一行的 `<tr>` 上加 `data-checker="human"`，标题后面写「人验」。其余的由执行者交证据、审查员核对，人最后确认对照表。
- **结论一栏只留给人。** 写「还没验」（`unverified`），实际跑过、人确认了才改。

好坏对照（取自一份真实方案）：

| 原来的写法 | 问题 | 改成 |
| --- | --- | --- |
| 验什么「grow-me 的事全在小镇办成」；怎么做「在小镇里依次办：标待定、标没看懂、选择题只写原话、改一道上游答案再逐题复核、先出方案、保存」；应该看到「每件都办成……结果跟用水墨树网页办的一样」 | 一行六件事；「办成」「一样」看不见；没写从哪开始；没写证据 | 拆成六行。比如第一行：验什么「在小镇里标待定」；怎么做「1. 按说明书启动小镇和一场访谈。2. 在小镇访谈卡上，对第一道题点「待定」并提交。3. 打开同一场访谈的水墨树网页并刷新」；应该看到「小镇卡片和水墨树上这道题都显示「待定」，补充框里是你写的原话」，证据是两边的截图 |
| 验什么「在小镇里答停点」；怎么做「让 loop 停在一个停点，在小镇卡上选一项提交；再试一次：先在别处把这个停点答掉，然后在小镇里提交」 | 两个场景混在一格；「让 loop 停在一个停点」没说怎么让它停 | 拆成两行。一行验「小镇的回答交给了 loop」：用 grow-loop 练习场跑一关会停下的情况（命令收在折叠里），在小镇卡上选「再修一轮」，看 loop 事件记录多一条「你选了再修一轮」，证据是那几行记录。另一行验「旧问题不会被交上去」：先用命令行答掉，再在小镇提交，看到提示「问题已经变了」，事件记录里没有第二条回答，证据是截图 |

验收示例

```html
<tr id="AC1" data-kind="criterion" data-requirements="R1">
  <th scope="row">报名人收到回执</th>
  <td><ol><li>按说明书启动后台，用测试账号提交一份有效报名。</li><li>打开这个账号的站内消息。</li></ol>
    <details><summary>命令</summary><pre>npm run dev</pre></details></td>
  <td>第一条消息标题是「报名成功」，正文有活动名称和报名日期。<br>
    <span data-field="evidence" data-evidence="screenshot">证据：站内消息截图</span></td>
  <td><span data-field="status" data-status="unverified">还没验</span></td>
</tr>
<tr id="AC2" data-kind="criterion" data-requirements="R1" data-checker="human">
  <th scope="row">回执读起来像人写的 <span>人验</span></th>
  <td>你自己报名一次，读收到的回执。</td>
  <td>你觉得可以直接发给真实用户，不用改字。<br>
    <span data-field="evidence" data-evidence="file">证据：你的一句话</span></td>
  <td><span data-field="status" data-status="unverified">还没验</span></td>
</tr>
```

交接清单里，每个包除了原来的 `acceptance_criteria`（编号加整行文字），还多一项 `acceptance_details`，每条验收一项：`id`、`evidence`（证据类型列表）和 `checker`（`human` 或 `ai`）。

## Assemble and publish progressively

Follow [progressive-writer.md](progressive-writer.md). Write UTF-8 JSON parts bound to the exact session, revision, digest and job. After each actual chapter is finished, assemble and publish its preview so the fruit becomes readable. Use progress stages for real work, never raw model tokens or SSE payloads.

Final assembly requires every chapter and all three view parts. Run the final command in the progressive guide, then check readable static content before posting `ready`.

```text
node "<skill>/scripts/read-task.mjs" "<task.html>"
```

Final assembly checks unique IDs, local links, requirement → criterion → work associations, question references and status values. The validator and text reader prefer `data-status` and fall back to the status text in older pages. Check the displayed text alongside the extracted definitions. When a browser is available, check narrow layout, tab switching, deep chapter anchors and offline reading.

Only after these checks succeed, post `ready` with the current expected_session_id, expected_revision and job_id. On failure, post a short actionable error and retain frozen answers for retry. An existing task page must be updated in place with its IDs and history preserved; do not replace it with a fresh template just to simplify assembly.
