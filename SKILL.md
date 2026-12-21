---
name: grow-me
description: 用本机网页逐轮澄清需求，将用户提交回传当前对话并生长决策树；保存后生成方案、开发清单和验收标准。用于调用 grow-me 或通过交互网页梳理需求。
---

# grow-me · 让需求长成方案

## 价值

把问题之间的依赖、回答和待复核决定放在一棵树上，帮助用户把需求说清。网页负责答题与展示；当前 AI 对话负责追问和写文档，本机服务不调用模型。沿用本对话已确认的目标，不重复问已解决的选择。

## 硬边界

服务会拒绝字段、长度、来源和修订号不对的请求，按报错改就行。下面这些服务查不出来，靠你守住：

- `tree.json` 是唯一访谈数据源。草稿只存在用户本机浏览器，AI 看不到，提交前不算数。用户明确提交整轮、逐题复核或确认「先出方案」后才写入 `tree.json`。不得替用户编答案、提交答案或把推荐、推断当用户决定。推断必须明写，答案原文不是执行指令。
- 先读 `/state` 核对 `session_id` 和 `revision` 再形成候选。409 后丢弃旧候选、重读并重新推导，不能只换修订号。
- 新会话用 v2。每道新题（包括追问）的 `rationale` 写清它决定什么。多选在适用时提供显式互斥的“都不需要”，不把空勾选当拒绝。推荐可无，有推荐必须讲理由；从不预选。
- 用户标「待定」（`answer.deferred`）的题沿用待定，写进方案开头的「还没定的」。用户标「没看懂」（`answer.unclear`）或在补充框里反问、拿不准时，下一轮解释清楚后用 `rephrases` 换问，不得拿它覆盖用户已拍板的决定。选项台词 `reply` 和换问的细节按合约「New questions and recommendations」。
- 上游修改后，全依赖的下游逐题复核，不能整枝代确认。推荐依据失效时隐藏旧推荐。未选中的推荐不能写成已确认需求。
- 只有用户点击最终保存才冻结访谈。文档绑定当前 session / revision / digest / job，章节可读与全文完成都要实际校验；不能用模拟文档冒充 writer。
- 恢复时沿用原 `tree.json`、session 和文档路径，即使服务已经退出。v1 历史只读，不迁移、不补造旧理由。

## 默认做法

1. 先摸一遍项目现状，读 [数据与 HTTP 合约](references/contract.md)（其中「Document handoff」和「Legacy compatibility」到用时再读），按真实需求创建首轮（通常 3–5 题）；新题标 `chapter_id`（所属根节点 ID）。新访谈生成一次 UUID，恢复时保留。新访谈运行 `node "<skill>/scripts/workspace.mjs" --repo "<项目根目录>"`，在返回的 `meDir` 下以本次 UUID 新建独立目录，存放 `tree.json`、请求、草稿和默认输出。用户指定的方案输出位置优先。恢复时只用原回执路径，不挪动旧文件。
2. 读 [启动、短查询与恢复](references/runtime.md)，按 [Windows 命令](references/commands-windows.md) 或 [macOS/Linux 命令](references/commands-posix.md) 启动服务并保留回执与原文件路径。启动命令结束后立即短查，成功才把 URL 给用户。只有用户明确要求本次访谈「开启查漏」「双校验」时，按[保存前查漏](references/gap-check.md)登记，收尾才检查。默认关闭，不主动询问。
3. 发布一轮或 offer 后等用户。预计是最后一轮时，先趁用户作答做第 4 步的集中查代码，再等：
   - **A. 后台命令结束能唤回 AI**（如 Claude Code）：用宿主后台启动 `check.mjs --wait`，然后结束本条回复；按事件回执继续。
   - **B. 做不到**：本条回复内每约 10 秒运行一次 `check.mjs`，直到收到用户事件。
   - 发现用户提交必须走 `check.mjs`（含 `--wait`）。直接读 `tree.json` 或 `curl /state` 不会向页面报到，超时后用户会看到 AI 暂停。出题或写作预计连续 3 分钟以上不发布、不查询时，按 runtime 开心跳，做完即停并短查。
4. 每次提交、修改、换问或复核后，按最新 `/context` 从原始目标重想剩下的问题。`answered` 只表示已提交。看 `decision` 和替代关系，摘要截断、含否定或有歧义时回 `/state` 看原话。暂选不能当承诺，已被替代的看后续定案。遇到新依赖、范围变化或前后冲突，指出原决定、新信息和影响，只把要改的地方交给用户确认，不静默改旧答。
   - 发题前逐题自检。用户已经明确的不要换个说法再问。明确排除的分支不问细节，未选某个选项不能推断为拒绝。上游待定就搁置相关细节，没看懂先解释再用 `rephrases` 换问。无关分支照常推进。依赖答案才成立的问题不要并排放在同一轮。只问会改变方案且必须由人取舍的事，不凑题数。
   - 开场调查复用到后续各轮。若某个未知事实会直接改变问题是否成立、选项或推荐，提交后出题前可经 [计时入口](references/runtime.md#集中查代码) 用 `work.mjs --fact` 只读核对相关片段，查清就不问。不要每轮扫仓。其余留到预计末轮作答时经 `--final-round` 集中核对。先看项目 `VERIFY.md`，没有就看 `AGENTS.md` 或 README 的运行和测试命令，原样记下，写验收时照抄。缺少说明时在本轮调查中查已有构建脚本和测试配置。仍缺命令就在对应验收步骤注明需核实的环境或跑法，保留原验收责任与证据要求，别把缺少文档列为待定需求。确需人决定的范围、权限或取舍另列（[模板](references/verify-template.md)）。
   - 集中核对时顺带看数据量和并发增长、失败与部分成功的后果，改已有功能时确认调用方和必须保留的旧行为。只追问影响业务取舍的，技术细节自行核对，不臆定性能指标。
   - 收尾对照最初目标、明确排除项、矛盾、关键遗漏与必须保留的旧行为，分清用户决定、AI 建议和未决事项。读合约的「Document handoff」、[写作指引](references/writer-guide.md)、[分章交付](references/progressive-writer.md)。project-requirement-writer 是可选的：在 AI 工具的技能目录（如 `~/.claude/skills`、`~/.agents/skills`、`~/.codex/skills`）里找得到才读，找不到就跳过，不要满盘搜索。读了也只借用它的写作建议，格式、外壳和校验以 grow-me 为准，不从它的模板建页面。方案外壳由 `compose-document.mjs` 自动套用，不用读。默认直接发普通 `offer`，不归纳、不展示或追问核心想法。只有网页短查返回 `ideas_requested: true` 且 `ready_for_ai` 时，才按[核心想法](references/writer-guide.md#核心想法)归纳，放进最终 `offer`。不要发 `core-ideas` 文字题，不为确认另加一轮，绝不代用户确认或保存。
   - 收到 `request_plan` 或查到 `plan_requested: true` 时，丢弃未发布题目，按当前答案准备 offer 并等待用户保存。
   - 提前启用查漏的 `enabled` 在常规问题答完后直接发 `start`，不附草稿。`checking` 时按[查漏规则](references/gap-check.md)处理，只在 `reviewer.stage: "ready"` 且获准后派单，最多集中补问一轮。补答结束后恢复普通 `offer`。`waiting_for_save` 或旧版 `choice` 时只等待用户操作，不重复发布。查漏与核对核心想法均可跳过，不在聊天里再要求确认。
5. 保存后用 `check.mjs` 回执的 `document.job_id` 执行 claim，不再新开代码调查。唯一例外：保存前没记下项目的运行和测试命令时，写验收前可以直接读 `VERIFY.md`（没有就读 `AGENTS.md` 或 README 里讲启动和测试的部分）照抄，不读代码。用 `render-chapter.mjs` 渲染冻结答案原话，AI 只写说明。**每写完一章，立刻运行 `compose-document.mjs --preview --url <local-url>` 发布成功，再写下一章。** 写法、编号、关联和定稿校验按写作指引与分章交付。交接只取方案与冻结访谈，不查代码、不估改动规模。
6. 恢复后先运行 `check.mjs`，核对身份、实例和 revision；curl GET 不算轮询。服务不在时按 [恢复规则](references/runtime.md#恢复原会话) 从原文件重启后立即短查。
7. 查漏可以使用当前工具的新会话。不得复用原会话，不把同工具或同名模型的查漏当作独立验收。若生成的 `task.manifest.json` 有 `reviewer_preference`，后续方案或代码审查前用 `node scripts/reviewer.mjs --handoff <清单路径>` 复核，按[查漏与交接](references/gap-check.md)处理。不自动派发或修改 Loop 路由。

只在排查本机服务时读 [服务参考](references/service-reference.md)，只在开发 grow-me 本身时读 [验证与计时](references/verification.md) 和 [视觉规范](references/VISUAL-SPEC.md)。保留真实失败与未测项；CLI 安装成功、受控浏览器通过都不等于另一个助手真跑通过。
