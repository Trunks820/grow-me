# 本机服务参考

主持访谈时不需要读这份文件。AI 要用的数据、出题规则和接口在[数据与 HTTP 合约](contract.md)，操作命令在 [runtime](runtime.md)。排查服务行为或开发 grow-me 时再读这里。

## Page review actions

Pressing **改** first calls `/reopen`. A itself and all downstream nodes immediately become `needs_review`, before an edited answer is saved. Old answers remain available as reference or for explicit reconfirmation. Clear drafts on the reopened branch. Keep unrelated drafts and unconfirmed input in the open page, and save the retained confirmed drafts under the new revision.

Use **仍然有效** to keep a confirmed answer, **仍待定** to keep a deferred answer, or **还是没看懂** to keep asking for a rephrase. Each posts the exact retained answer to `/decision` with the current revision and restores `answered` when prerequisites are ready. For A → B → C, changing A marks B and C `needs_review`. Keeping B restores only B. Review C separately. A node without a previous answer needs a new submission. Treat answers in review as unresolved.

## Page and compatibility endpoints

All POST payloads also require `expected_session_id` and `expected_revision`, as in the [contract](contract.md#api).

| Method | Path | Request / response |
|---|---|---|
| GET | `/` | Plain live HTML page |
| GET | `/tree.mjs` | Native SVG renderer and pure dependency layout; no framework |
| GET | `/wait?round=N` | Blocks until the whole round is answered or service timeout; JSON below |
| POST | `/ai/check` | `{expected_revision, expected_instance_id}`; identity-bound AI query receipt in memory, returns current progress |
| POST | `/submit` | `{round, expected_revision, answers:[{id,answer}]}` for every open question of the current round |
| POST | `/request-plan` | `{round, expected_revision, answers:[{id,answer}]}` with any locally confirmed, deferred or unclear drafts for the current round |
| POST | `/reviewer` | Browser actions `host`, `rehost`, `refresh`, `choose` require the current `ticket` and `expected_revision`. `refresh` keeps a host the user confirmed; `rehost` asks again. A choice includes `tool`, `model` and `remember`; an empty `model` is stored as `default`, and the review call then omits `--model`. The page offers `default` first, then the option's `models`, then a typed name. |
| POST | `/ai/reviewer` | Host CLI only. Also checks `expected_instance_id` and `ticket` before applying `catalog`, `ready`, `begin` or `reviewed`. A `catalog` host may be `cursor`, which is never a reviewer; each option may carry up to 20 `models` from discovery. |
| POST | `/decision` | `{id, expected_revision, answer}`; revise or explicitly reconfirm one node |
| POST | `/reopen` | `{id, expected_revision}`; mark this node and all descendants `needs_review`, retaining answers |
| POST | `/finish` | `{expected_revision}`; save `complete`, release waits, exit and release port |

Normal wait timeout returns HTTP 200 and `{status:"pending", round, revision, review_ids:[]}`; curl exits 0. Answer return is `{status:"answered", round, revision, answers:[{id,question,answer,selected_options:[{id,label}]}]}`. Already-submitted answers can be read again; waits are not destructive. Finish releases outstanding waits as `closed`. A curl `--max-time` expiry instead exits 28: transport timeout is distinct from a normal `pending` reply.

Call `/request-plan` only after the user chooses **先出方案** in the confirmation bubble. Resolve yellow leaves first. The service submits supplied drafts, defers omitted questions, advances the revision even for an empty round submission, and records one `request_plan` user event. The active session then rejects new rounds. Both check modes return the event and report `plan_requested` independently of the event cursor. Prepare the save offer and wait for the user to save.

## Optional pre-save gap check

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

## Document service details

| Method | Path | Purpose |
| --- | --- | --- |
| GET | /document/wait?after=S | Bounded current-conversation wait for a newer control sequence; pending is normal |
| GET | /document | Source-validated standalone HTML; ?download=1 downloads the final file; ?chapter=ID reads an already validated chapter snapshot during generation |
| GET | /progress | Transient waiting start, server clock, AI presence, stage, actual round and completed round count |

The primary parent is the dependency with the latest round, tie-breaking by later original nodes order. Other dependencies remain available for review and cross-topic references. The same root IDs supply chapter anchors to renderer and server; anchors use an injective UTF-16 encoding of the root ID. Explicit chapter_id (or the legacy primary root when absent) places each source answer in one chapter and links related work and criteria.

On restart, complete tree data and a validated document restore read-only ready; an unfinished document can be resumed/retried by the same conversation. The local server does not run a model or wake an ended chat. Reconnect is connection recovery; AI continuation needs the original conversation to resume.

HTML previews rewrite links to their explicitly referenced local reports/images/downloads through /document?resource=. Only supported files inside the configured document directory are readable; unreferenced names, absolute paths, traversal and escaping symlinks are rejected. The offline HTML keeps its original relative links.
