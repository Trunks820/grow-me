# Decision tree and HTTP contract · v2

`tree.json` is the only maintained interview data. The v7 workbench renders `GET /state`, and the source-bound writer HTML consumes the same tree. Browser-local drafts stay out of the service, `tree.json`, and AI context until user submission. Document orchestration is transient control state, described below. Treat test fixtures and immutable receipts as evidence.

The machine-readable format is [tree.schema.json](tree.schema.json). The runtime also checks dependency existence, uniqueness and cycles, question readiness and revisions, which JSON Schema alone does not establish.

## Fields

| Level | Fields |
|---|---|
| Root | `schema_version: 2`, `session_id`, `topic`, `revision`, `current_round`, `status`, `nodes` |
| Node | `id`, `question`, required `rationale`, optional `recommendation`, `chapter_id` and `rephrases`, `input`, `options`, `answer`, `depends_on`, `status`, `round`. `text` and `multi_choice` may include `reply`. |
| Option | Stable `id`, visible `label`, optional `reply`; multi_choice may have one `exclusive: true` option |
| Answer | Required `option_ids` and `text`, optional boolean `deferred` or `unclear`. Preserve free-text whitespace, newlines and Unicode. |

Root status is `active` or `complete`. Node status is `pending` (待答), `answered` (已提交), or `needs_review` (待复核). A `pending` node has `answer: null`. Review retains the previous answer, including null. For confirmed answers, `single_choice` selects one known option, `multi_choice` selects at least one, and `text` requires nonblank text with no option IDs. An exclusive “都不需要” must be selected alone. A choice question may instead have no option IDs and nonblank `text`: none of the options fit, so read the text as the user's answer.

`{ "option_ids": [], "text": "", "deferred": true }` submits a question as 待定. `{ "option_ids": [], "text": "", "unclear": true }` submits it as 没看懂 and asks the AI to rephrase it. The user can describe what was unclear in `text`. Both states allow empty selections and notes. Any selected IDs still follow the input's rules and are tentative. Only one flag can be true. Omitted and false flags use the ordinary answer rules. Both states count as `answered` for round completion and save. Only ordinary submitted answers count as confirmed.

`chapter_id` is optional v2 document metadata, naming a root question reachable through this question's dependencies; roots name themselves. New question authors supply it each round. Explicit values directly determine document membership, including a chosen root for a multi-dependency question; missing values fall back to the original primary-root projection without backfilling the file. It never changes parent branches, review dependencies or geometry. `/context` projects the resolved ID and `/document/status.source.chapters[].node_ids` supplies frozen membership. V1 schema and read-only behavior are unchanged.

## New questions and recommendations

Every v2 initial/follow-up question has a nonblank `rationale` explaining the decision it controls. No generated default reason is inserted by the service. Recommendations are optional `recommendation: {option_ids, reason, source_ids, source_digest?}`. IDs must belong to this question; source_ids must name earlier submitted answers. Sources need not become depends_on links or change tree shape.

收到 `unclear: true`，或用户在选择题补充框里反问、拿不准、说没看懂时，下一轮解释清楚后再问一遍，保留原来要决定的事。给新题一个新 ID，填 `rephrases: "<旧题 id>"`，并把该旧题 ID 一并列入 `depends_on`。同一句题目不能原样再问；不得对用户已明确拍板的自写决定滥用 `rephrases`。用户选择先出方案时按保存流程走。发布时，`rephrases` 必须指向之前存在且标为 `unclear: true` 的题，或用户写了补充文字的非待定选择题。这个字段记录新题从哪道题换问/追问而来：若旧题标为 `unclear: true`（即使带暂选）或未勾选项只写了字，新题经用户确认后替换旧句；若旧题为普通确认且勾过选项，旧决定保留原样，由渲染与校验代码注明冲突处以追问定案为准并在任务包里自动带出对应定案。新题可以沿用旧题所属的章节。

出题时给每个选项配一句用户选中后麻薯说的话，写在选项的 `reply`。文本题和多选题可以在题目上写一句通用的 `reply`。像朋友接话，25 字左右（1–40 字），别复述选项，别写成用户已经作出的承诺。字段可省略，已有文件可以直接用。`reply` 不计入 `source_digest`。

`/round` computes `source_digest`. The UTF-8 JSON encodes `{id, answer: {option_ids, text}}` in source ID order. Append `deferred: true` or `unclear: true` after `text` when present. `assets/answers.mjs` defines the encoding. Required digests are 64 lowercase SHA-256 hex characters. New source-less AI suggestions can omit the digest.

GET /guidance and /context derive recommendation freshness without changing the tree. A source in review or a changed answer makes advice stale and hides its option IDs; the actual user selection is never overwritten. Source round and quoted answer come from the original tree. Rationale, advice and inferred content are AI metadata, not user confirmation; only selected IDs/notes are the answer. Render as text, not HTML.

The current conversation authors each next round, ordinarily 3–5 questions with a soft count. Published candidates keep the revision captured before generation.

## Upstream changes and review

Changing A's answer marks every transitive downstream node `needs_review`, including shared-dependency branches. Unrelated nodes, questions and answers are preserved. Keeping the same answer does not invalidate descendants again. The service does not recompute decisions. Prerequisites must be submitted and out of review before publishing or answering a dependent question. Treat a deferred or unclear prerequisite as an open decision when drafting questions.

Pressing **改** first calls `/reopen`. A itself and all downstream nodes immediately become `needs_review`, before an edited answer is saved. Old answers remain available as reference or for explicit reconfirmation. Clear drafts on the reopened branch. Keep unrelated drafts and unconfirmed input in the open page, and save the retained confirmed drafts under the new revision.

### Leaving needs_review

Use **仍然有效** to keep a confirmed answer, **仍待定** to keep a deferred answer, or **还是没看懂** to keep asking for a rephrase. Each posts the exact retained answer to `/decision` with the current revision and restores `answered` when prerequisites are ready. For A → B → C, changing A marks B and C `needs_review`. Keeping B restores only B. Review C separately. A node without a previous answer needs a new submission. Treat answers in review as unresolved.

`revision` increments on every successful mutation. Every v2 POST sends `expected_session_id` and `expected_revision`. Identity is verified against /state before generation; the service rejects wrong/missing session IDs even if revisions happen to match. HTTP 409 means the client must reread state. Mutations validate before writing; state is saved by replacing one file atomically. While the service is running, use its API, not external edits to `tree.json`.

## API

| Method | Path | Request / response |
|---|---|---|
| GET | `/` | Plain live HTML page |
| GET | `/tree.mjs` | Native SVG renderer and pure dependency layout; no framework |
| GET | `/state` | The canonical tree, unchanged from tree.json |
| GET | `/recovery` | Read-only session/schema/revision, process instance and original file paths; never included in clipboard reminder |
| GET | `/guidance` | Source-bound recommendation freshness; no tree writes |
| GET | `/wait?round=N` | Blocks until the whole round is answered or service timeout; JSON below |
| POST | `/ai/check` | `{expected_revision, expected_instance_id}`; identity-bound AI query receipt in memory, returns current progress |
| POST | `/submit` | `{round, expected_revision, answers:[{id,answer}]}` for every open question of the current round |
| POST | `/request-plan` | `{round, expected_revision, answers:[{id,answer}]}` with any locally confirmed, deferred or unclear drafts for the current round |
| GET | `/gap-check` | After the reviewer selection is ready, returns session, revision, topic and submitted questions with verbatim answers, selected labels and replacement links. |
| POST | `/reviewer` | Browser actions `host`, `rehost`, `refresh`, `choose` require the current `ticket` and `expected_revision`. `refresh` keeps a host the user confirmed; `rehost` asks again. A choice includes `tool`, `model` and `remember`; an empty `model` is stored as `default`, and the review call then omits `--model`. The page offers `default` first, then the option's `models`, then a typed name. |
| POST | `/ai/reviewer` | Host CLI only. Also checks `expected_instance_id` and `ticket` before applying `catalog`, `ready`, `begin` or `reviewed`. A `catalog` host may be `cursor`, which is never a reviewer; each option may carry up to 20 `models` from discovery. |
| POST | `/gap-check` | `{action, expected_revision}` with `enable`, `start`, `ask`, `clear`, `unavailable` or `skip`. Only `ask` takes the next `round` and 1–3 `nodes` as for `/round`. |
| POST | `/round` | `{round, expected_revision, nodes:[...]}` with the requested `round`, `status: "pending"` and explicit `answer: null` on every new node. If given, `rephrases` names an existing earlier question (also listed in `depends_on`) with `answer.unclear: true` or a non-deferred choice question with nonblank `answer.text`. |
| POST | `/decision` | `{id, expected_revision, answer}`; revise or explicitly reconfirm one node |
| POST | `/reopen` | `{id, expected_revision}`; mark this node and all descendants `needs_review`, retaining answers |
| POST | `/finish` | `{expected_revision}`; save `complete`, release waits, exit and release port |

All POST table payloads below also require `expected_session_id`. JSON request bodies use `Content-Type: application/json`. The UI uses the exact printed `http://127.0.0.1:<port>` origin. The service accepts no foreign browser origin and exposes no CORS policy.

Normal wait timeout returns HTTP 200 and `{status:"pending", round, revision, review_ids:[]}`; curl exits 0. Answer return is `{status:"answered", round, revision, answers:[{id,question,answer,selected_options:[{id,label}]}]}`. Already-submitted answers can be read again; waits are not destructive. Finish releases outstanding waits as `closed`. A curl `--max-time` expiry instead exits 28: transport timeout is distinct from a normal `pending` reply.

Any unresolved `needs_review`, including an old node outside the requested round, holds `/wait` pending and blocks `/round`. After receiving an answer batch, reread `/context` and check `/state` for `answer.deferred` and `answer.unclear`, including earlier rounds. `selected_options` on either lists tentative selections. Rephrase unanswered unclear decisions in the next round. Continue past deferred questions.

Call `/request-plan` only after the user chooses **先出方案** in the confirmation bubble. Resolve yellow leaves first. The service submits supplied drafts, defers omitted questions, advances the revision even for an empty round submission, and records one `request_plan` user event. The active session then rejects new rounds. Both check modes return the event and report `plan_requested` independently of the event cursor. Prepare the save offer and wait for the user to save.

### Optional pre-save gap check

Only opted-in active sessions expose `gap_check` on `/progress` and check receipts. `enable` records intent in the existing session runtime log without changing drafts or the tree. With all answers submitted, `start` requires either `enabled` or a current save offer. It advances the revision and withdraws the offer. The page action also wakes a waiting host with one `gap_check` event. While `checking`, submit the result through this endpoint. The service never starts a model.

`ask` publishes one ordinary round and records `asked`. `clear`, `unavailable` and `skip` restore the offer without saving. `skip` while still `enabled` cancels just the opt-in. A changed answer invalidates an in-flight check or a previous clear result (`stale`). A plan request takes precedence. The session runtime log retains check state across restarts without storing a second copy of answers. A withdrawn or lost offer can be reissued using the usual `offer` after checking current state. See [host instructions](gap-check.md).

While checking, the browser sees `reviewer` on `/progress`. Host checks discover tools and validate user choices using the initiating assistant's environment. States advance through `discover → pick → chosen → ready → running → reviewed`. A selection change wakes waiters at the same revision. Each transition replaces the ticket. Only `reviewed` permits `ask` or `clear`. The browser never triggers an inference command directly. Skipping invalidates late results but cannot retract a request already sent.

An opted-in, finished review may add `reviewer_preference` to the online final manifest. This is a request-scoped hint with an opaque request key, tool, host, declared model labels and fingerprint. It carries no executable, account, access token or authorization. Recheck before reuse. The canonical interview and HTML stay independent of this optional metadata.

Maintainers edit the shared source in [grow](https://github.com/Trunks820/grow/tree/main/packages/agent-core). Run npm run sync at the grow root to refresh both standalone skills and the SHA-256 list. No sync, dependency download or model call is needed to install this skill.

## Short queries, recovery and evidence

`/ai/check` and `/ai/wait` validate session, revision and instance before updating `last_check_at`. An explicit matching `owner_pid` renews an active heartbeat's 180-second lease. Continuing heartbeat pulses update `last_heartbeat_at` without consuming events or renewing either lease. `/recovery.heartbeats` lists each active id, owner_pid, lease_until and last_pulse_at. Heartbeat end reasons include `lease_expired` and `owner_exited`.

The service starts a 180-second work lease when it emits its startup receipt for a writable, unfinished session. Read-only v1 and complete sessions with document phase `ready` or `closed` start without a lease. A check or wait returning user events, a round publication, a successful AI document control (`offer`, `claim`, `progress`, `chapter`, `ready`, `failed`), or a heartbeat start renews the lease. Empty receipts, rejected requests and ordinary GETs leave the deadline as is. Document `ready` ends waits and heartbeats. The lease is scoped to the running instance. Closing clears it, and restart measures a fresh lease from startup for eligible sessions.

`/progress.ai` and `/recovery.ai` expose both check and heartbeat timestamps and ages, `heartbeat_active`, `heartbeat_activity`, `work_active`, `work_until` (Unix milliseconds) and `seconds_since_last_work`. The check and heartbeat clocks start at null. `last_activity_at` aliases the check clock. `timeout_ms` remains 30000 and `short_query_timeout_ms` remains 60000. See [runtime](runtime.md#ai-查询中断提示) for pause rules and page-open grace.

The old /wait and /document/wait endpoints remain available with their historical 25-second default, but assistants use one-shot scripts/check.mjs with a 3-second overall network deadline. Check /state identity first; read document/progress/recovery together and reject mixed session/revision/instance snapshots. The CLI prints compact state and new user-event metadata, not answers. A local `<tree.json>.cursor.json` stores revision/sequence/instance automatically. User-event sequence is separate from document sequence; AI publications do not set changed=true. Offered state returns waiting_for_save, with no discovery delay. Recovery begins with check.mjs, not curl GET. Approximately 10 seconds between invocations is a starting default, not automatic chat wakeup or a speed guarantee.

The webpage copies only session_id, current_round and URL plus static resume instructions. Paths and answers are never copied. Original paths remain in the assistant's startup receipt. scripts/start.mjs starts an independent local process and returns; scripts/check.mjs --restart can restore it from the exact original file, verifies session identity, and never creates/reseeds an interview. An occupied port stops automatic restart; verify the original process has exited before choosing a new port manually. Wrong-session live addresses are rejected instead of restarted.

The server retains compatibility last_submission {revision,round,at,cause} in memory; this is null after restart. New user events and first-discovery receipts are persisted in `<tree.json>.runtime-timings.jsonl`, without answers. The journal can measure a real unobserved submission after restart; missing historical timestamps are never invented. Repeated checks or waiting_for_save do not accrue discovery delay. `/ai/telemetry` records actual page pause visibility; `/ai/work` records targeted, single-file checks between rounds (`targeted: true`) or code-read commands during the expected final-round answer window (`final_round: true`). These metadata endpoints require matching session/revision/instance and never modify tree.json. End-to-end submit → usable question includes polling discovery delay. See [runtime](runtime.md) for actual commands; [verification and timing](verification.md) is for developing grow-me itself. Synthetic browser actors do not establish interview quality or model performance.

## Document handoff

Read this section before offering save.

Each entry in `/context` carries a derived `decision` state. Use `confirmed` for settled premises, follow `superseded_by` for refinements, and keep `pending`, `deferred`, `unclear`, `needs_review`, `awaiting_followup` and `replaced` out of new dependencies and recommendation sources. A direct `rephrases` link can still target an unclear or eligible written answer. Do not ask for details of a rejected branch.

For new v2 sessions send an optional `ideas` array on `offer` or on the pre-authorized gap-check `start`. See [the example](writer-guide.md#核心想法). Publishing a proposal increments the revision. Read the returned revision before continuing. Each stable ID starts with a letter, uses up to 64 ASCII letters, digits, underscores or hyphens, and cannot start with `user-`. Cite settled node IDs. Up to five AI entries are allowed. An answer mutation or a new round withdraws the proposal. On restart an intact proposal restores the offer unless a gap check is in progress.

Only the user-facing save sends `confirm_ideas: true` with the final `items` array. An empty array explicitly removes all ideas. Source IDs of retained entries cannot change. Browser-authored additions have a `user-` ID and no invented question sources. `tree.core_ideas` keeps the proposal separate from confirmed items. An ordinary save never endorses proposals. Never send edits from the host. Final HTML and manifest must agree with the frozen choice.

### Document and projection endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| POST | /document/control | action offer / save / claim / progress / chapter / ready / failed / retry / close, with expected_session_id and expected_revision; claim / progress / chapter / ready / failed also require the current job_id |
| GET | /document/status | phase, control sequence, offered revision, job, failure and source context derived from tree.json |
| GET | /document/wait?after=S | Bounded current-conversation wait for a newer control sequence; pending is normal |
| GET | /document | Source-validated standalone HTML; ?download=1 downloads the final file; ?chapter=ID reads an already validated chapter snapshot during generation |
| GET | /progress | Transient waiting start, server clock, AI presence, stage, actual round and completed round count |
| GET | /context | Bounded decision summary, exact latest answers, full dependency/status index and source revision/digest |

Get the current job ID from `check.mjs` (`document.job_id`) or `GET /document/status` (`job_id`) after save or retry. HTTP 409 identifies a missing or mismatched `job_id`, a wrong phase, or a job known to have been replaced by a retry in this instance.

Offer is valid only while the current tree revision is fully answered and review-free. A canonical mutation invalidates it. Human save uses the existing finish model to atomically freeze complete and increment revision once. The read-only preview remains alive. Claim enters generating; only source-valid output can become ready. progress accepts fixed stage names, never arbitrary stream text. chapter accepts a root chapter_id and validates the fixed <document_file>.preview.html sibling against the current source/job, all three views and a completed chapter in design-view (data-chapter-ready="true"). It freezes an immutable readable snapshot for that chapter; unpublished chapters and the final document stay unavailable. Retry clears snapshots and replaces the job. The UI labels unripe fruit “生成中”, and only opens source-matching ready chapters. Failure messages are short operational text, not raw protocol output. See [progressive writer handoff](progressive-writer.md). Failure/retry keeps the identical frozen tree and creates a fresh transient job. Closing the preview exits and releases the port. The original /finish still immediately closes an active interview.

Configure an existing task file with --document; otherwise the default is outputs/task.html beside tree.json. This conversation applies project-requirement-writer and preserves its canonical three tabs. The main data-task-record includes data-source-session, data-source-revision, data-source-digest and data-source-job from the current document context. Consume the supplied digest directly; a different JSON serializer must not redefine it. Before posting ready, run `compose-document.mjs` to check the source and call `validate-task.mjs` in process with the frozen questions. Successful validation exports the sibling `task.manifest.json`. A missing or mismatched file is never a generated document.

换问或追问的新题经用户确认后，按旧题状态分别处理：旧题原本标为 `unclear: true`（含第 18 行所述的暂选选项）或未勾选选项只写补充文字时，新题替代旧题，原问法和补充仍可在树上回看；旧题原本为普通确认且勾选过选项时，旧决定保留原样，由代码在旧决定上附注冲突处以追问定案为准并在引用它的任务包里自动带上对应定案。若通过「先出方案」提前保存，未作答的追问会按规则转为待定，尚在追问链半路的中间过渡话不会提前成为冲突定案。保存时仍没有换问答案的 `unclear` 题，以及换问后仍没看懂或选择待定的新题，列入设计方案开头的「还没定的」。每项链接到所属章节，补充文字保留在该章的「访谈原话」。相关开发项用 `data-questions` 关联待定事项。

新方案的正文状态用中文，`data-field="status"` 里的 `data-status` 保留机器值。校验和文本读取都优先读取该属性，已有方案继续支持只写机器值文本的状态字段。页末「记录信息」展示来源和编号对照。分片与交接见[分章交付](progressive-writer.md)。

Each root question defines one chapter and one fruit. The primary parent is the dependency with the latest round, tie-breaking by later original nodes order. Other dependencies remain available for review and cross-topic references. The same root IDs supply chapter anchors to renderer and server; anchors use an injective UTF-16 encoding of the root ID. Explicit chapter_id (or the legacy primary root when absent) places each source answer in one chapter and links related work and criteria. A task saved from an interview is not approval to implement it.

On restart, complete tree data and a validated document restore read-only ready; an unfinished document can be resumed/retried by the same conversation. The local server does not run a model or wake an ended chat. Reconnect is connection recovery; AI continuation needs the original conversation to resume.

HTML previews rewrite links to their explicitly referenced local reports/images/downloads through /document?resource=. Only supported files inside the configured document directory are readable; unreferenced names, absolute paths, traversal and escaping symlinks are rejected. The offline HTML keeps its original relative links.

## Legacy compatibility

Read only when resuming an old session.

Resume v0.2 v2 files directly. `deferred`, `unclear` and `rephrases` are optional.

New service recognizes [the original v1 schema](tree-v1.schema.json) for read-only history. No mutation, answer/round publication, document retry or metadata backfill is accepted for v1; a valid existing source-bound HTML is still readable. Finish active v1 interviews with v0.1.0-alpha.1. No automatic migration or rewriting of old document digests occurs.
