# Built-in writer guide

Use this guide for grow-me's three-view format. If the optional `project-requirement-writer` is installed, borrow its writing guidance; this guide's format and grow-me's shell and checks still decide. Retain any existing task page.

## Write from confirmed decisions

只出方案时，沿用需求地图和三个视图。开发项用简短的业务结果、前置条件和必须保留的规则说明范围，验收写具体操作、可见结果和应留证据。未指定项目时不要求代码位置或运行命令。交接清单由程序生成，不在方案中要求用户配置 Loop。

- 根据冻结答案和保存前已核对的事实，在相关开发项说明规模增长时的性能风险和关键失败路径。把已确认的性能要求、异常时应保留的数据和用户可见结果写成可核验的验收步骤。缺少依据的阈值或处理策略列为建议或待定，不写进验收条件。
- 涉及存量功能时，写清本次改变什么、哪些旧行为必须保持，验收说明原有角色或历史记录在同样操作后的结果。旧规则扩大适用范围、组合题拆问后未覆盖的例外，都要有明确依据才能写进需求、开发项和验收。仍需人决定的放入「还没定的」，别重复已登记的待定题。

- 正文用大白话，先说结论，再说细节。每章用一句话讲清决定，接着写「你会看到」和「为什么」。章节短标题讲主题。写出人在什么情况下做什么、会看到什么。
- 正文不写编号、英文状态词、会话号或 revision。正文链接显示名字。需求、开发项和验收的编号放在 `id`、`data-*` 及锚点地址里。脚本生成页末的「记录信息」和「编号对照」。
- Write the goal in `design.summary`, the actual progress in `design.position`, and the next concrete action in `design.next`. A saved plan can still be waiting for development and acceptance.
- Keep confirmed decisions, AI proposals and unresolved questions distinct. Let `render-chapter.mjs` put each question, its selected options and exact notes under the chapter's closed 「访谈原话」. Keep tentative answers tentative. Use the frozen chapter anchors for named cross-topic links.
- `design.open_questions` 默认为空。只有未在冻结访谈中登记、必须由人决定的业务取舍才另列。用一句话写清分歧，背景留在章节里。每项保留 `id`、`text`、`origin`（`user`、`suggestion` 或 `deferred`），可用 `chapter_id` 关联。不要重复冻结的待定题。配置、接口现状、跨团队联调前提写在对应开发项的 `data-field="check"`；验证结果放入验收，普通建议放在章节说明。用户反问“确定支持吗”不代表用户要决定系统现状。
- 每章结论只说一个业务结果。用 `<h4>你会看到</h4>` 加短列表，按顺序发生的步骤用 `ol`，并列规则用 `ul`。每点一件事，把原因放在 `<h4>为什么</h4>` 下。长说明以能独立读懂的 `strong` 开头。不要为概览另写一份内容。

## One HTML, three views

终稿打开时先看需求地图。地图复用下方三个视图，别再写摘要、图代码或额外分片。面向复杂链路和支付等重要需求，标题点明业务结果，任务名尽量用短动宾句。把必须保留的共用规则标为全局约束。

- 开发箭头只用已有的 `data-depends`。业务顺序明确时，在后续需求上标 `data-flow-after="R1"`（多个直接上游用空格分隔）。分支条件写进原有需求标题或正文，不拿清单顺序当业务顺序。
- 新方案的设计、开发、验收概览直接从正文提取。需求首句写清可见结果，技术细节留在正文。已有明确业务场景时，给对应需求和验收行标简短的 `data-scenario="付款与重试"`，同一组沿用同名。没有明确分组就省略。原文、证据、验收责任和待定项必须保留，不为展示另写一份方案。
- 涉及接口时，复用保存前已核对的事实和已写的方案，在开发项内给原有接口名加标记，例如 `<code data-call="entry" data-call-state="existing">POST /orders</code>` 调用 `<code data-call="save" data-call-after="entry" data-call-state="planned">OrderService.save</code>`。每个调用节点用全文唯一短名，`data-call-after` 填直接上游短名（空格分隔）。现有用 existing，计划新增用 planned，正文仍要写明区别。只知道接口名就只标名称。不要推测调用、额外扫仓、添加凭据或真实请求数据。缺少关系时地图只列节点。

1. **设计方案** — Open questions, topic chapters, and remaining requirements and constraints. Canonical requirements carry `data-kind="requirement"` and a stable `id`. Use `data-kind="constraint"` and `data-global="true"` for genuinely shared constraints. Link local constraints with `data-constraints`. The handoff includes these rules in `preserve_behaviors`. Assign a cross-package final check (`data-final="true"`) to the package responsible for integration via `data-criteria`. Without that link the exporter can infer an owner only when one related package depends on all the others.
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
  <p class="work-meta"><strong>做完能看到</strong> 报名人打开站内消息就能找到回执。</p>
  <div data-field="goal">
    <ul><li>报名成功后发送一条站内回执。</li><li>重复提交复用已有回执，发送失败只重试通知、不重复报名。</li></ul>
    <details data-field="reference"><summary>技术参考</summary><p>优先考虑复用消息中心，按报名记录做通知去重。</p></details>
  </div>
  <p data-field="check">联调前核实测试环境是否已启用回执模板。</p>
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

标题用短动宾句，不把几个子任务串成标题。“做完能看到”只写一句具体结果。每项改动写成一个短 `li`。硬业务红线、已确认接口契约或锁序必须写进业务目标、约束或验收，不要藏进折叠区；仅供实现的参考线索放在 `goal` 内的 `<details data-field="reference"><summary>技术参考</summary>...</details>`，导出时会标为「技术参考，可按实际代码调整」，未标 `data-field="reference"` 的旧折叠区保持原标题。需核实的事实单独写一个或多个 `<p data-field="check">`，不加 `data-questions`。没有就省略。每项指出谁在什么阶段核实什么，不把建议写成用户授权。

涉及多个独立 Git 仓库时，建议按仓库拆分清单，不要把跨仓工作包硬串在同一张单仓执行清单里；跨仓前置与联调顺序写在对应开发项的 `data-field="check"`。

In 开发清单, add one `data-field="effects"` block inside each work item or phase. List the irreversible or shared-environment actions that executing that item will perform, one per `<li>`. Use `<li>无</li>` when the item has none. The attribute can go directly on the `<ul>`. The manifest exports only the list items, in order, with normalized whitespace. A standalone `无` is omitted. An older plan without the block still exports an empty list.

- Include writes to production or shared/real databases (including running migrations or batch data imports on a shared test database), deployments or enabling flags, outbound messages, notifications or emails (including real IM/seat alerts), paid API calls (including batch calls), and deleting or overwriting user data.
- Exclude local commits, code-only changes, isolated ephemeral local databases, and writing migration scripts without executing them. For a migration script that will be written but left unrun, mention the later execution step in the handoff notes (`data-field="check"`).

Keep business operations and outcomes readable. Fold commands, schema details and run logs into adjacent native `<details>` sections. All canonical text must remain in semantic HTML and readable offline without scripts; the bundled shell handles tabs, anchors and read-only task packages.

Use space-separated IDs in `data-questions="deferred-timing Q1"` on every work item that needs those answers. Use the generated pending-entry IDs for deferred interview questions. In a v2 multi-package plan, every pending question must be explicitly linked to the package(s) it affects (unlinked questions fail final validation); only a v2 single-package plan auto-assigns unlinked pending items with a warning (legacy v1 plans without `data-handoff-format="2"` retain the first-root fallback).

### 决定变更与覆盖

用预览里已确认回答的 ID。需求、约束或验收行用 `data-sources="decided-channel"`，关联的开发包自动继承。仅影响单包的回答可在工作项上用 `data-decisions`。若冻结树包含开场前已定前提（`premises`），组装器会自动在设计方案开头生成 `premise-<id>` 卡片（`data-kind="decision" data-origin="premise"`）；定稿要求每条 `premise-<id>` 至少关联到一个工作包、约束、需求、验收或被 `data-replaces` 显式替换，漏挂会直接拦住定稿（写作时不要手写 `data-premises-record` 卡片）。同时**执行性红线必须完整写进对应约束正文、开发项业务目标或验收标准**，不要只挂一个空泛约束编号敷衍交接；纯背景、解释和举例也不要塞进 `premises`。在新版定稿（v2）中，仅靠 `data-global="true"` 自动继承到其他包的全局约束只带入约束正文，不再把无关访谈原话倒灌到未显式引用它的包（旧版 v1 页面保持原有继承兼容）；因此全局约束正文必须写清关键口径，需要原话的包请在需求、验收或工作项上显式引用该约束或决定。未关联的访谈回答只留在访谈，终稿会提醒。核对每条提醒，补齐影响业务的关联，解释和举例无需编造验收项。

跨轮改选且原答仍在访谈中时，在需求或约束上用 `data-replaces` 指出旧答，`data-sources` 指向最新确认。正文写全仍有效的部分，例如 `<p id="R2" data-kind="requirement" data-replaces="decided-card" data-sources="decided-button">保留人工入口和原权限，入口改用轻按钮。</p>`。旧答整体退出执行清单，把其中仍有效的条件写进所有相关现行规则，检查受影响的任务和验收。普通补充保留两条来源。无法判断就只澄清冲突部分。不可修改访谈原文。

把关键例外和必须保留的规则标为 `data-kind="constraint" data-verify="true"`，对应验收用 `data-constraints="C1"`。具体写出触发条件和不该发生的结果。仅有关实现的约定可标 `data-verify="false"`。定稿时反查用户目标、例外和旧行为，编号关联只能证明结构覆盖。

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

只写做反了就违背用户目标的决定，通常 1–3 条，最多 5 条。结论建议 20 字内，理由 40 字内。服务对新归纳限制为每条结论 32 字、理由 60 字、合计 200 字。超长就重新归纳，不能机械截断。把视觉细节、接口、参数等保留在对应方案和验收标准里。`id` 为稳定短编号，重新归纳时同一事项保留原编号。`sources` 填仍有效的已定题目 ID 或已登记的开场前提（`premises`）ID，不能填章节号、未决原话或 `decided-…` / `premise-…`。如已有追问定案，须包含对应的新题。不得把猜测、待定内容或已拒绝的分支写进结论。发布成功后重新读取修订号。

网页允许逐条编辑、移除、撤销和直接补充，修改在确认前只是本地草稿。移除只表示不放在核心想法里，原题原话仍有效。保存后先读冻结树 `core_ideas`。只有 `confirmed` 为 `true` 时，才按 `items` 的原文写各章，不得沿用 `proposed` 中已被修改或移除的说法。未经确认的归纳只作提示，不能进入开发要求、验收依据或正式交接约束。

新访谈由组装器直接生成卡片、来源及修改记录，写作时不要再手写 `data-kind="ideas"` 卡片。确认后保留的条目由程序写进 `task.manifest.json` 顶层 `core_ideas`，全部移除或跳过确认时无此项。旧访谈的文字题仍可回看，旧文档缺少明确确认标记时，不据此认定用户已确认。

## 验收怎么写

没参加访谈的人和全新 AI 拿到同一条验收，都应能从起点操作到业务终点并判断对错。按真实场景分组。写清角色、环境、数据状态、入口、操作、可观察结果和必要的禁止结果。技术核对和取证放在相邻的折叠区。运行结果单独记录，缺权限或数据时写清阻塞。

**先推演，再交接。** 写完用最终决定逐步走一遍操作栏，人验也一样。每次改变状态单独写一步，说明谁操作、发生什么、哪些动作从此被禁止、什么事件能解除。下一步沿用这个状态，换话题、换角色或刷新页面都不能凭空重置。范围只按有依据的用户、对象、入口和阶段写。若要换一笔数据或另起会话，明写准备条件，不能借此绕过同一对象上的限制。

例如“冻结预约期间不许改时间”。冻结后换到日历页改期，先核对原时间没变。随后由管理员解冻，看到可编辑后再改期，核对新时间已生效。若无解冻依据，停在禁止改期的结果，不虚构解冻入口。联验涉及多条关键约束时，在「怎么做」中用已有锚点就近标出生效位置，例如 `<li>冻结预约，确认<a href="#C1">暂时不能改期</a>。</li>`。用业务文字解释限制，别只列编号。

- **一行一个结果。** 同一条业务链允许多步和换角色，用有序列表。分支结果另起一行。验收依赖哪些包就写 `data-needs="W1 W2"`。跨包保留一条 `data-final="true"` 的完整路径，交给能实际联验的下游包，阶段验收只看当时可见的结果。
- **准备只写一次，但影响结果的前提留在对应验收。** 复用时在设计区写 `<div id="P1" data-kind="setup">准备一个未报名的测试会员账号。</div>`，验收行用 `data-setup="P1"`，在操作格用有意义的锚点链接到准备说明。**不同工作包或不同场景的准备条件应按包/按场景拆成多条短 `setup`**，各验收行只引用与自身直接相关的准备项，避免把全项目所有场景揉成一条超大公共前提导致每个工作包反复贴入无关背景；导出时会按 `前提 / 操作 / 预期 / 证据` 分栏保留，不丢失验收变更追踪。禁止写“紧接上一步”或放真实凭据。
- **「怎么做」写成步骤。** 从哪里开始（怎么启动、打开哪个地址、用什么账号或数据），然后点哪里、运行什么，按顺序写。启动和测试的命令照抄项目说明书：仓库根目录的 `VERIFY.md`，没有就看 `AGENTS.md` 或 `README` 里的启动和测试命令。保存前没记下这些命令的，保存后可以直接读这几个说明文件，但不读代码。都找不到时，在该行「怎么做」写「待调查：执行者先从项目脚本和配置确认启动和测试方式，再按以下步骤验证」，接着写可确定的操作。不要编造命令，也不要把缺运行说明列入「还没定的」或 `open_questions`。保留验收标准、证据类型和原定 checker。执行时仍无法验证的，记录阻塞原因和缺失的证据，保持未验证。命令和长路径收进这一格的 `<details><summary>命令</summary><pre>…</pre></details>`。
- **「应该看到」写看得见的结果。** 具体的文字、数字、状态，或文件里的哪几行。不写感觉词：顺利、流畅、顺畅、清楚、准确、完整、正常、合理、友好、及时。引号里的原文（比如按钮名「完整方案」）和用户选过的选项、写过的原话不算，不用为了消掉提醒改用户的说法。定稿检查遇到感觉词会提醒，不拦。
- **写明拿什么当证据。** 在「应该看到」那一格末尾加 `<span data-field="evidence" data-evidence="类型">证据：……</span>`。类型是 `output`（命令输出）、`screenshot`（截图）、`log`（日志片段）或 `file`（文件，或文件里的几行）。交接定稿时缺了会被拦下；只拿来看的旧方案不受影响，旧方案要重新定稿时补上。
- **按实际取证能力标出人验与 AI 验。** 切分依据不是固定关键词（截图有时可自动取，接口有时也需真人操作），而是执行者与审查员的实际授权、环境和证据可得性：要看主观效果、要用真账号/真钱、需真人在企微/工作台等真实客户端操作或观察的，拆到独立验收行并加 `data-checker="human"`，标题后面写「人验」；可由命令行、接口或测试环境独立取证的留给 `ai`（由执行者交证据、审查员核对，人最后确认对照表），不要把 AI 拿不到证据的步骤混在 `ai` 行里。**凡是前提或步骤依赖尚未定下来的真机名单、现场挑选的样本或运行前仍须用户临时指定的输入，一律拆到独立的人工验收行（`data-checker="human"`）；AI 自动验收只允许使用隔离测试数据或方案中已明确的固定样本，严禁一边把“待用户选定名单/样本”写进 `data-field="check"`，一边又在 `ai` 验收里要求拿该真机名单跑通。**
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

新版（v2）表格验收在交接的 `acceptance_criteria` 中按 `前提 / 操作 / 预期 / 证据` 分栏保留多行结构并省略结论栏（旧版 v1 页面与非四格验收保留整行格式），`acceptance_details` 记录编号、证据类型、验收人及可选的 `final: true`。验收步骤本身不授予写入、部署或付费权限。

## Assemble and publish progressively

Follow [progressive-writer.md](progressive-writer.md). Deliver each completed chapter once with `compose-document.mjs --chapter <id> --explanation -` and the current context, tree, parts directory and local URL. The command binds its JSON part to the frozen session, revision, digest and job and publishes the preview in that same call. Check the receipt before writing the next chapter. Use progress stages for real work, never raw model tokens or SSE payloads.

Final assembly requires every chapter and all three view parts. Run the final command in the progressive guide, then check readable static content before posting `ready`.

```text
node "<skill>/scripts/read-task.mjs" "<task.html>"
```

Final assembly checks unique IDs, local links, requirement → criterion → work associations, question references and status values. The validator and text reader prefer `data-status` and fall back to the status text in older pages. Check the displayed text alongside the extracted definitions. When a browser is available, check narrow layout, tab switching, deep chapter anchors and offline reading.

Only after these checks succeed, post `ready` with the current expected_session_id, expected_revision and job_id. On failure, post a short actionable error and retain frozen answers for retry. An existing task page must be updated in place with its IDs and history preserved; do not replace it with a fresh template just to simplify assembly.
