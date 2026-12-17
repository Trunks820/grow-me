# Built-in writer guide

Use this guide for grow-me's three-view format. If `project-requirement-writer` is installed, use its writing guidance and retain any existing task page.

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

设计方案最前面放一张核心想法卡片：3–5 条「这件事最要紧的是什么、为什么」。每条先加粗写一句话，再写为什么，最后写出自第几题。用 `data-sources` 写这条依据的已定回答编号，跟开发项的 `data-decisions` 用同一套 `decided-…` 编号。

```html
<section data-kind="ideas" id="core-ideas">
  <h3>核心想法</h3>
  <ol>
    <li data-kind="idea" id="I1" data-sources="decided-scope decided-record"><strong>错题本只记「下次怎么做」。</strong>这次哪里错了归审查记录管，能变成下次照着做的规矩才进错题本。（出自第 2、5 题）</li>
  </ol>
</section>
```

卡片写在 `view:design` 的 html 里，组装时会挪到设计方案最前面、各章之前。

这几条来自最后一轮的「核心想法」那道题。这道题的节点 `id` 固定写 `core-ideas`，`input` 是 `text`，题面像这样：

```text
核心想法：我从你的回答里归纳了 3 条，loop 做每个包都会带着。这是 AI 归纳的，改哪条直接写，没意见回「行」。
1. 错题本只记「下次怎么做」：这次哪里错了归审查记录管，能变成下次照着做的规矩才进错题本。（出自第 2、5 题）
2. 宁少勿滥：塞进任务书的每一条都占执行者的注意力，对不上的规矩比没有还糟。（出自第 4 题）
3. 放在人看得见、改得了的地方：跟代码一起进仓库，你能直接打开、改、删。（出自第 1、3 题）
```

`rationale` 写「决定 loop 每个包都要守住的几条」。卡片以回答为准：用户回「行」就照题面写，改了哪条就照改的写。用户没答到这道题就出方案时，这道题不算待定的题，照样归纳写进卡片，在卡片上加 `data-confirmed="false"`，标题后面写 `<span class="question-origin">AI 归纳，你还没看过</span>`。还没有已定回答可以引用时（比如第一轮就出方案），不写这张卡片，交接只多一条提醒。

交接时，清单顶层多一个 `core_ideas`。它带 `confirmed`、每条的 `id`、`text`、`sources`，以及改动记录 `changes`。loop 把这几条原样放进每个包的开发和审查任务书。没有这张卡片的方案照样能交接，只多一条提醒。

方案定下以后改主意，就改卡片里那一条，再在卡片里追加一行改动记录。旧记录不删。用户看过、改过以后，去掉 `data-confirmed="false"` 和那个标记：

```html
<ul>
  <li data-kind="idea-change" id="IC1" data-at="2026-12-20">原来：<span data-field="from">……</span> → 现在：<span data-field="to">……</span>，因为 <span data-field="why">……</span></li>
</ul>
```

## 验收怎么写

验收是交给开发和审查的合同：另一个 AI 只拿到这一行和项目的说明书，就能照着做完并交回证据，不用回头问人「怎么启动、点哪里」。

- **一行只验一件事。** 一格里出现「依次办」「再试一次」或用顿号串了几件事，就拆成几行，各有自己的编号。
- **「怎么做」写成步骤。** 从哪里开始（怎么启动、打开哪个地址、用什么账号或数据），然后点哪里、运行什么，按顺序写。启动和测试的命令照抄项目说明书：仓库根目录的 `VERIFY.md`，没有就看 `AGENTS.md` 或 `README` 里的启动和测试命令。都找不到时不要自己编，在「还没定的」里写一条「缺怎么跑起来的说明」。命令和长路径收进这一格的 `<details><summary>命令</summary><pre>…</pre></details>`。
- **「应该看到」写看得见的结果。** 具体的文字、数字、状态，或文件里的哪几行。不写感觉词：顺利、流畅、顺畅、清楚、准确、完整、正常、合理、友好、及时。引号里的原文（比如按钮名「完整方案」）不算。定稿检查遇到感觉词会提醒，不拦。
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
