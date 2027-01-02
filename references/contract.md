# Decision tree and HTTP contract · v2

`tree.json` is the only maintained interview data. The v7 workbench renders `GET /state`, and the source-bound writer HTML consumes the same tree. Browser-local drafts stay out of the service, `tree.json`, and AI context until user submission. Document orchestration is transient control state, described below. Treat test fixtures and immutable receipts as evidence.

The machine-readable format is [tree.schema.json](tree.schema.json). The runtime also checks dependency existence, uniqueness and cycles, question readiness and revisions, which JSON Schema alone does not establish.

## Fields

| Level | Fields |
|---|---|
| Root | `schema_version: 2`, `session_id`, `topic`, `revision`, `current_round`, `status`, `nodes`, optional `premises` and `core_ideas` |
| Premise | Stable `id` (unique, distinct from node IDs), required `title` (≤ 200 chars), optional `detail` (≤ 2000 chars); max 12 items |
| Node | `id`, `question`, required `rationale`, optional `recommendation`, `chapter_id` and `rephrases`, `input`, `options`, `answer`, `depends_on`, `status`, `round`. `text` and `multi_choice` may include `reply`. |
| Option | Stable `id`, visible `label`, optional `reply`; multi_choice may have one `exclusive: true` option |
| Answer | Required `option_ids` and `text`, optional boolean `deferred` or `unclear`. Preserve free-text whitespace, newlines and Unicode. |

Root status is `active` or `complete`. Node status is `pending` (待答), `answered` (已提交), or `needs_review` (待复核). A `pending` node has `answer: null`. Review retains the previous answer, including null. For confirmed answers, `single_choice` selects one known option, `multi_choice` selects at least one, and `text` requires nonblank text with no option IDs. An exclusive “都不需要” must be selected alone. A choice question may instead have no option IDs and nonblank `text`: none of the options fit, so read the text as the user's answer.

`{ "option_ids": [], "text": "", "deferred": true }` submits a question as 待定. `{ "option_ids": [], "text": "", "unclear": true }` submits it as 没看懂 and asks the AI to rephrase it. The user can describe what was unclear in `text`. Both states allow empty selections and notes. Any selected IDs still follow the input's rules and are tentative. Only one flag can be true. Omitted and false flags use the ordinary answer rules. Both states count as `answered` for round completion and save. Only ordinary submitted answers count as confirmed.

`chapter_id` is optional v2 document metadata, naming a root question reachable through this question's dependencies; roots name themselves. New question authors supply it each round. Explicit values directly determine document membership, including a chosen root for a multi-dependency question; missing values fall back to the original primary-root projection without backfilling the file. It never changes parent branches, review dependencies or geometry. `/context` projects the resolved ID and `/document/status.source.chapters[].node_ids` supplies frozen membership. V1 schema and read-only behavior are unchanged.

## New questions and recommendations

首轮和追问都要有非空的 `rationale`，用一句话解释这题决定什么。`recommendation.reason` 则解释为什么选这项。两者在网页上分别显示为「为什么问这个」和「查看推荐」。

**有依据的取舍题默认给推荐。** 主持人先比较方案，再把判断写入 `recommendation`。程序不会代填或代选。单选给一个首选，多选可给一组相容选项。纯意愿、授权、业务红线或无法判断优劣的题可以省略推荐。文本题不填。用户要求中立或不要建议时遵从。

例如已知目标是避免重复报名，用户可以在记录页查到原回执。与其问“用哪种幂等策略”，只在重试体验需要人定时问“提交超时后再点一次，发现上次已报名成功，页面显示什么？”

```json
{
  "options": [
    {"id": "receipt", "label": "直接显示上次的成功回执"},
    {"id": "history", "label": "提示已报名，去记录页看回执"}
  ],
  "rationale": "决定用户重试后如何确认报名结果。",
  "recommendation": {
    "option_ids": ["receipt"],
    "reason": "用户当场就能确认报名成功，省去跳转查找。",
    "source_ids": []
  }
}
```

上例只展示相关字段。`option_ids` 必须来自本题。`source_ids` 只填推荐实际依赖的早前已确认答案 ID。若只依据本次目标和已核实的项目事实，填 `[]`。引用推荐依据不会自动建立 `depends_on`，实际存在的题目依赖仍要标明。

共同背景只写在题干里。`label` 写选择后的结果，必要时点明关键损失，例如「线上申请，取件仍需到柜台」。`reply` 在选中后才显示，不能用它承载决定所需的信息。用户点「没看懂」时换成具体人物、动作和结果，保留原来要决定的范围。

**先判断还缺哪个决定，再选追问方式。** 结合题意、已选项、补充原话和前文判断，不按问号、语气或是否填了补充框触发。用户选择先出方案时走保存流程，`deferred: true` 保持待定。

- **决定仍成立**。「选 A，代码放哪？」直接说明落点。「我说的是员工端！」先纠正角色，检查已选方案是否仍适用。兼容就保留原选择，不重问。回答「你觉得呢」时给建议和理由，不把建议写成用户决定。没勾选但自写决定清楚的同样沿用。
- **原决定还没解决**。`unclear: true`（即使有暂选）、原话确实表示拿不准，或补充条件与所选项实质冲突时，先解释具体差异，再只问影响选择的那一点。例如「选 A，前提是能撤回」应先核实 A 能否撤回；能就保留，不能才问用户如何取舍。用户明确改口且新意图已清楚时，按已有修改和复核流程处理，不代改答案。
- **出现独立的新取舍**。用普通新题，只在确有依赖时用 `depends_on`，不用 `rephrases` 替换原决定。

`rephrases` 只用于澄清原题未解决的取舍。旧题须为 `unclear: true` 或写了补充文字的非待定选择题。换问时保留已明确的范围，用更具体的场景解释差异。拆开澄清原题时，各题用新 ID，分别填 `rephrases: "<旧题 id>"` 并在 `depends_on` 中列出旧题，可沿用原章节。其他题型确需澄清时按普通新题处理。

“没看懂”的多选题在 `recent_answers` 或 `earlier_decisions` 中保留 `unclear_options`（原选项，非答案）。任一换问提交即可让旧题变为 `replaced`。收尾前沿 `rephrases` 核对原题涉及的业务结果，只补问仍会改变范围或验收的缺口，别逐个选项重问。用户要求先出方案时，未覆盖的取舍保留为未决。

出题时给每个选项配一句用户选中后麻薯说的话，写在选项的 `reply`。文本题和多选题可以在题目上写一句通用的 `reply`。像朋友接话，25 字左右（1–40 字），别复述选项，别写成用户已经作出的承诺。字段可省略，已有文件可以直接用。`reply` 不计入 `source_digest`。

`/round` computes `source_digest`. The UTF-8 JSON encodes `{id, answer: {option_ids, text}}` in source ID order. Append `deferred: true` or `unclear: true` after `text` when present. `assets/answers.mjs` defines the encoding. Required digests are 64 lowercase SHA-256 hex characters. New source-less AI suggestions can omit the digest.

GET /guidance and /context derive recommendation freshness without changing the tree. A source in review or a changed answer makes advice stale and hides its option IDs; the actual user selection is never overwritten. Source round and quoted answer come from the original tree. Rationale, advice and inferred content are AI metadata, not user confirmation; only selected IDs/notes are the answer. Render as text, not HTML.

The current conversation authors each next round. Ask only unresolved, independent decisions, with no minimum count. If none remain, follow the normal offer flow. Published candidates keep the revision captured before generation.

## Upstream changes and review

Changing A's answer marks every transitive downstream node `needs_review`, including shared-dependency branches. Unrelated nodes, questions and answers are preserved. Keeping the same answer does not invalidate descendants again. The service does not recompute decisions. Prerequisites must be submitted and out of review before publishing or answering a dependent question. Treat a deferred or unclear prerequisite as an open decision when drafting questions. Treat answers in review as unresolved until the user keeps or changes each one; restoring one node does not restore its descendants.

`revision` increments on every successful mutation. Every v2 POST sends `expected_session_id` and `expected_revision`. Identity is verified against /state before generation; the service rejects wrong/missing session IDs even if revisions happen to match. HTTP 409 means the client must reread state. Mutations validate before writing; state is saved by replacing one file atomically. While the service is running, use its API, not external edits to `tree.json`.

## API

| Method | Path | Request / response |
|---|---|---|
| GET | `/state` | The canonical tree, unchanged from tree.json |
| GET | `/recovery` | Read-only session/schema/revision, process instance and original file paths; never included in clipboard reminder |
| GET | `/guidance` | Source-bound recommendation freshness; no tree writes |
| GET | `/gap-check` | After the reviewer selection is ready, returns session, revision, topic, optional settled `premises` and submitted questions with verbatim answers, selected labels and replacement links. |
| POST | `/gap-check` | `{action, expected_revision}` with `enable`, `choose`, `start`, `ask`, `clear`, `unavailable` or `skip`. Only `ask` takes the next `round` and 1–3 `nodes` as for `/round`. |
| POST | `/premises` | `{expected_revision, premises:[{id, title, detail?}]}` to update pre-interview settled premises while active (increments revision and withdraws any pending core-ideas offer when premises actually change; identical no-op updates keep revision unchanged). |
| POST | `/round` | `{round, expected_revision, nodes:[...]}` with the requested `round`, `status: "pending"` and explicit `answer: null` on every new node. If given, `rephrases` names an existing earlier question (also listed in `depends_on`) with `answer.unclear: true` or a non-deferred choice question with nonblank `answer.text`. |

All POST table payloads below also require `expected_session_id`. JSON request bodies use `Content-Type: application/json`. The UI uses the exact printed `http://127.0.0.1:<port>` origin. The service accepts no foreign browser origin and exposes no CORS policy.

Any unresolved `needs_review`, including an old node outside the requested round, holds `/wait` pending and blocks `/round`. Use the current check receipt's `context`, or GET `/context` if absent. Match `source.session_id` and `source.revision` to the verified receipt. Check `decision` across all rounds. Selections on deferred or unclear answers are tentative. Clarify unresolved unclear decisions and continue past deferred ones.

Discover user events with `scripts/check.mjs` as described in [runtime](runtime.md), not with `/wait` or a curl GET. For an opted-in gap check, follow [gap check](gap-check.md). The page's own endpoints, gap-check service states, timing, leases and recovery internals are in the [service reference](service-reference.md); read it only when diagnosing the service.

## Document handoff

Read this section before offering save.

Each entry in `/context` carries a derived `decision` state. Use `confirmed` for settled premises, follow `superseded_by` for refinements, and keep `pending`, `deferred`, `unclear`, `needs_review`, `awaiting_followup` and `replaced` out of new dependencies and recommendation sources. A direct `rephrases` link can still target an unclear or eligible written answer. Do not ask for details of a rejected branch.

Default to a plain `offer` without `ideas` unless a gap check was already enabled. Only the browser may send `/document/control` action `request_ideas` with the current revision and session. When `check.mjs` returns `ready_for_ai` with `ideas_requested: true`, publish a short `ideas` array on the final `offer` (empty if unnecessary). Early plan requests skip this step. See [the example](writer-guide.md#核心想法). Publishing a proposal increments the revision. Read the returned revision before continuing. Each stable ID starts with a letter, uses up to 64 ASCII letters, digits, underscores or hyphens, and cannot start with `user-`. Cite settled node IDs or registered premise IDs. Up to five AI entries are allowed. An answer mutation or a new round withdraws the proposal. On restart an intact proposal restores the offer unless a gap check is in progress.

Only the user-facing save sends `confirm_ideas: true` with the final `items` array. An empty array explicitly removes all ideas. Source IDs of retained entries cannot change. Browser-authored additions have a `user-` ID and no invented question sources. `tree.core_ideas` keeps the proposal separate from confirmed items. An ordinary save never endorses proposals. Never send edits from the host. Final HTML and manifest must agree with the frozen choice.

### Document and projection endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| POST | /document/control | action offer / request_ideas (browser only) / save / claim / progress / chapter / ready / failed / retry / close, with expected_session_id and expected_revision; claim / progress / chapter / ready / failed also require the current job_id |
| GET | /document/status | phase, control sequence, offered revision, job, failure and source context derived from tree.json |
| GET | /context | Bounded decision summary, optional settled `premises`, exact latest answers, full dependency/status index and source revision/digest |

Get the current job ID from `check.mjs` (`document.job_id`) or `GET /document/status` (`job_id`) after save or retry. HTTP 409 identifies a missing or mismatched `job_id`, a wrong phase, or a job known to have been replaced by a retry in this instance.

Offer is valid only while the current tree revision is fully answered and review-free. A canonical mutation invalidates it. Human save uses the existing finish model to atomically freeze complete and increment revision once. The read-only preview remains alive. Claim enters generating; only source-valid output can become ready. progress accepts fixed stage names, never arbitrary stream text. chapter accepts a root chapter_id and validates the fixed <document_file>.preview.html sibling against the current source/job, all three views and a completed chapter in design-view (data-chapter-ready="true"). It freezes an immutable readable snapshot for that chapter; unpublished chapters and the final document stay unavailable. Retry clears snapshots and replaces the job. The UI labels unripe fruit “生成中”, and only opens source-matching ready chapters. Failure messages are short operational text, not raw protocol output. See [progressive writer handoff](progressive-writer.md). Failure/retry keeps the identical frozen tree and creates a fresh transient job. Closing the preview exits and releases the port. The original /finish still immediately closes an active interview.

Configure an existing task file with --document; otherwise the default is outputs/task.html beside tree.json. This conversation writes the three canonical views and applies project-requirement-writer's guidance only when it is installed. The main data-task-record includes data-source-session, data-source-revision, data-source-digest and data-source-job from the current document context. Consume the supplied digest directly; a different JSON serializer must not redefine it. Before posting ready, run `compose-document.mjs` to check the source and call `validate-task.mjs` in process with the frozen questions. Successful validation exports the sibling `task.manifest.json`. A missing or mismatched file is never a generated document.

换问或追问的新题经用户确认后，按旧题状态分别处理：旧题原本标为 `unclear: true`（含第 18 行所述的暂选选项）或未勾选选项只写补充文字时，新题替代旧题，原问法和补充仍可在树上回看；旧题原本为普通确认且勾选过选项时，旧决定保留原样，由代码在旧决定上附注冲突处以追问定案为准并在引用它的任务包里自动带上对应定案。若通过「先出方案」提前保存，未作答的追问会按规则转为待定，尚在追问链半路的中间过渡话不会提前成为冲突定案。保存时仍没有换问答案的 `unclear` 题，以及换问后仍没看懂或选择待定的新题，列入设计方案开头的「还没定的」。每项链接到所属章节，补充文字保留在该章的「访谈原话」。相关开发项用 `data-questions` 关联待定事项。

新方案的正文状态用中文，`data-field="status"` 里的 `data-status` 保留机器值。校验和文本读取都优先读取该属性，已有方案继续支持只写机器值文本的状态字段。页末「记录信息」展示来源和编号对照。分片与交接见[分章交付](progressive-writer.md)。

Each root question defines one chapter and one fruit. A task saved from an interview is not approval to implement it.

## Legacy compatibility

Read only when resuming an old session.

Resume v0.2 v2 files directly. `deferred`, `unclear` and `rephrases` are optional.

New service recognizes [the original v1 schema](tree-v1.schema.json) for read-only history. No mutation, answer/round publication, document retry or metadata backfill is accepted for v1; a valid existing source-bound HTML is still readable. Finish active v1 interviews with v0.1.0-alpha.1. No automatic migration or rewriting of old document digests occurs.
