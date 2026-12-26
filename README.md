# grow-me · 让需求长成方案

[统一开发仓](https://github.com/Trunks820/grow) · [反馈问题](https://github.com/Trunks820/grow/issues) · 本仓随正式版自动更新。用 Git 安装的用户可以继续在原目录运行 `git pull`。

把逐轮澄清搬到本机网页：小精灵「圆麻薯」停在一颗芽旁边问你一个问题，你答完，芽开成花，它接一句话；一轮答完，它提着篮子把答案送给 AI；追问沿着依赖长出新枝。保存后，每个话题结成一颗果子，点开就是方案里对应的一章。

**v0.10.2 · MIT 开源。** 使用 v2 访谈协议，v0.2 答了一半的访谈可以直接接着答。旧 v1 访谈只读，继续答题请用 [V1 试用版](https://github.com/Trunks820/grow-me/releases/tag/v0.1.0-alpha.1)。

[下载独立版 ZIP](https://github.com/Trunks820/grow-me/archive/refs/heads/main.zip) · [新版发布记录](https://github.com/Trunks820/grow/releases) · [旧版存档](https://github.com/Trunks820/grow-me/releases)

![圆麻薯停在芽旁提问：合成示例，非真实用户数据](docs/images/ask-preview.png)

## 怎么用

有依据的取舍题，AI 默认给出首选。点「查看推荐」可看到理由，选项不会预先勾选。纯偏好、授权或缺少依据时可以没有推荐。只想听建议或不同意现有选项，也可以直接写在补充框里。

标记「待定」的暂选留到以后再决定。「没看懂」会先换个说法，其他话题可以继续。AI 在出题前可以针对影响选项的事实只读核对相关代码。

只想出方案，直接用 Grow-me 就够了。保存后打开任务文档即可，不需要安装 Grow-loop、选择执行器或开始开发。旁边的 `task.manifest.json` 留给以后想交接时用。

每章写完即可阅读。支持标准输入的助手可以一次交付一章，程序负责核对冻结访谈、生成章节并发布预览。旧的分步写法仍可用。中断后，助手按原会话的简短回执核对已完成的章节和下一步。

验收按业务场景阅读。打开一条就能看准备条件、操作、预期和证据，技术取证说明可展开。交接时共用的准备说明会自动带入对应验收。跨轮改选保留原话，明确标为被替换的决定不再交给开发。未关联的回答会提示核对，不再塞进第一个包。

用 Grow Loop 0.9.0 或更新版本接手后，继续打开原方案，开发清单和验收标准会显示 Loop 最近同步的进度。页面打开时会自动更新，切回标签页也会刷新。双击本地 HTML 时，旁边需要有 Loop 生成的 `task.loop.html`。单独下载或复制的页面只显示冻结方案。Loop 报告会单列新方案标注的业务联验。

早期版本的独立 HTML 可运行 `node "<grow-me>/scripts/loop-progress.mjs" "<原目录>/task.html"`，在原目录生成 `task.live.html` 阅读副本，原文件不变。若 Loop 已经开工，在对应工作区运行 `grow-loop progress --handoff "<原目录>/task.manifest.json"` 补发进度。已提交仅代表开发交付，标有「待人验」的项目仍需人工验收。

配合 Loop 0.9.1-preview.1，缺少可改文件、风险等级等信息的任务会显示「待补充开工信息」。AI 先查项目补齐能确定的内容。验完后告诉 AI 哪一条通过、没通过或受阻，由它按你的原话登记。方案页只显示结果，已通过的项目会从待人验清单移出。

0.10.1 生成的独立页面可以显示人验结果，右侧仍可能列出已通过的条目。用上面的命令生成新版阅读副本即可更新侧栏和开工提示。原清单须与页面匹配，已有同名副本不会被覆盖。

答完后可以直接点「保存并生成任务文档」。核心想法默认关闭，已提交的回答仍会写进方案。想看助手有没有理解偏，点「核对核心想法」。先看简短结论，展开再看理由和原话。你可以逐条修改、移除或补充。选择「不确认，先出方案」时，归纳不会成为交接要求。

需要 Node.js 22+，以及一个能读取 `SKILL.md`、运行终端命令的 AI 编码助手。保存方案不再需要 Python。

### 跟 AI 一起梳理一个真实需求

下载 ZIP 解压，或者用 Git 克隆：

```sh
git clone https://github.com/Trunks820/grow-me.git
```

在 AI 助手里发送，把路径换成你的位置：

```text
读取 /你的路径/grow-me/SKILL.md，使用 grow-me 帮我澄清下面的需求。
先核实现状，独立判断，有不同意见请直说。技术选型你负责，需要我取舍时给出推荐和理由。
启动本机网页让我逐题回答。没有必要的新问题时进入保存阶段，保存后生成方案网页。

需求：……
```

想让助手自动发现这个技能，就克隆到它的技能目录：

```powershell
# 支持 .agents/skills 的助手（Codex 等），Windows PowerShell
git clone https://github.com/Trunks820/grow-me.git "$env:USERPROFILE/.agents/skills/grow-me"

# Claude Code，装好后在 CC 里输入 /grow-me
git clone https://github.com/Trunks820/grow-me.git "$env:USERPROFILE/.claude/skills/grow-me"
```

macOS / Linux 把路径换成 `$HOME/.agents/skills/grow-me` 或 `$HOME/.claude/skills/grow-me`。已经装在 `.agents/skills/grow-me` 的，也可以从 `.claude/skills/grow-me` 建目录链接，两边共用一份。新技能没出现时，重开一次会话。

新访谈的运行文件默认放在 `~/.grow/workspaces/` 下，按项目和访谈隔离。结束后从保存回执打开方案和交接清单，也可以提前指定交付位置。恢复旧访谈时沿用原文件，不会自动搬迁。缺少项目启动说明时，助手会先查现有脚本，把待核实的跑法写在验收步骤里，不要求你重复确认。

遇到分期交付时，助手先问用户最后要办成什么，再说明首期能办到哪一步、余下的事由谁接手。写验收时会核对状态变化和仍生效的限制。如果一条联验关联多条关键约束，却没有在操作中引用任何一条，交接检查会提醒助手复查。程序只检查关联，实际业务结果仍需验证。

### 保存前查漏（可选）

「新会话查漏」和「核对核心想法」都可选。两项都需要时，先查漏，等必要的补问结束再点「核对核心想法」。查漏本身不会开启核心想法。提前选择「够了，先出方案」会跳过两项。

主持人核对并脱敏材料后，查漏命令会在发送前复核选择，运行中自行报到。若中途断开，助手先查原任务状态，避免重复调用模型。查漏用时会按选择、准备、审查和返回后处理分开记录。

选好审查工具和模型后，若本机工具列出了思考强度，就能选择对应档位。默认由工具决定。更换工具或模型时会恢复默认。Codex 按模型列出档位，Claude Code 和 Antigravity 按本机命令提供的选项显示，具体模型仍可能限制可用档位。

单次查漏调用默认限时 2 分钟，明确选择 `high` 时为 3 分钟，`xhigh`、`max` 或 `ultra` 时为 5 分钟。选工具、准备材料和处理意见的耗时另计。超时后不自动重试或降档。保存前只核对访谈决定，保存后由主持助手按成稿复查验收步骤。

收尾时，保持原 AI 对话运行。只装了一款兼容的内置工具也可以查漏。选好工具和模型后点「确认并查漏」，Me 会在空目录另开只读会话，交给它必要的脱敏问答。比如问了「名额保留多久，超时怎么处理」，只答了「两小时」，就只补问超时后的处理。最多补问一轮、三题，仍由你点击保存。查漏可能消耗模型额度。

模型名显示属于不同家族时，菜单会优先推荐。名称无法证明背后实际运行的模型。新会话可能受工具共享记忆影响，同模型也可能重复原来的盲区。用当前工具或明确同名的模型查漏时，结果只供本次访谈参考，选择不会带入后续审查。Loop 对执行和验收的要求保持不变。

本包自带 Grow 的本机探测模块，不用安装 Loop 或额外审查 Skill。直接选择工具，Me 自动选择受限的调用方式。支持 Codex、Claude Code、Grok、Antigravity、DeepSeek Harness 和 Gemini 的兼容版本。Kimi、OpenCode 需要可用的命令入口及明确的只读模式。仅有桌面图标不能查漏。选用时会复核版本、权限和认证条件，失败时告诉你原因。DSH 的隔离调用需要启动环境提供 `DEEPSEEK_API_KEY`。已发送的任务不会改派或自动重试。换工具不一定换模型。没有合适选项时，可以重新检测或跳过。勾选「本次需求后续审查沿用此选择」会在完成查漏后把偏好带入本次交接清单，使用前仍会复核。[查漏与交接规则](references/gap-check.md)

内置目录之外的工具也能被发现。重新检测会查找本机 JetBrains、Zed 的 ACP 命令、全局 npm 包的 Agent 声明和部分具有明显特征的程序名。在 Windows 和 macOS 上还会检查常见的桌面应用位置。只读本机元数据，检测过程中不会自动安装或运行新发现的程序。只有名称匹配时可能误报。找不到安装信息、使用通用启动器或命令名没有特征时也可能漏报。

页面会把新发现的工具标注为未验证。如果正在使用的助手也在其中，可以选它作为当前宿主。仅有安装线索的程序无法接收查漏请求。自定义登记的 ACP 程序仍需与主持工具分离。

## 漏检与 ACP

不知道工具品牌也可以补录。把路径换成你信任的本机程序的绝对路径。仅登记位置时不启动程序。两个 Skill 共用当前用户的 `~/.grow/agents/` 目录，登记不会修改项目路由。

```sh
node scripts/agents.mjs add local-tool "/absolute/path/to/program"
node scripts/agents.mjs list
node scripts/agents.mjs check local-tool
node scripts/agents.mjs remove local-tool
```

若程序支持 [ACP v1 stdio](https://agentclientprotocol.com/protocol/v1/transports)，可以显式登记为 ACP。下面以 DeepSeek Harness 为例，`--` 之后的参数逐项原样传递。

```sh
node scripts/agents.mjs add my-dsh "/absolute/path/to/dsh" --acp -- --profile acp
node scripts/agents.mjs check my-dsh
```

登记 ACP 或检查已有 ACP 时会启动你指定的程序，在空目录建会话，显示协议、恢复能力和工具提供的模型选项，不发送任务。程序本身可能联网或留存空会话。请先用原工具登录，勿把密钥放进参数。路径、启动参数等只写入本机登记文件。升级、迁移或修改启动参数后，核对来源并在原登记命令的 `--` 之前加 `--replace`。删除登记只移除本机记录。

### 独立审查

必须由人确认该程序有可靠的只读隔离，再用 `--acp --review` 登记。Grow 要求工具明确提供 `read-only` 或 `readonly` 模式并在每次委派时重新协商。只声明计划模式、无法切换权限或请求额外授权时会停止。普通检测、读取 IDE 配置或登记名称都不会自动授予审查权限。

[ACP 本身不提供沙箱](https://agentclientprotocol.com/protocol/v1/security)。Grow 不给服务端开放客户端文件或终端能力，拒绝额外权限请求，但无法限制外部程序直接使用自己的系统权限。只登记可信的程序，使用受控的运行环境。

登记通过后，在「请谁来查漏？」面板点「重新检测」。选择标为「选用时检查只读权限」的工具并确认，才会向新建的独立会话提交脱敏材料。若对方报告工具调用，本次结果不采纳。Me 不复用该工具之前的会话。

## AI 停了怎么办

本机服务不带模型、不需要 API Key：**AI 对话负责出题和写方案，网页负责答题和展示。** 你的答案只交给你正在用的 AI 助手。

- 能在后台等待的助手（如 Claude Code）会用等待命令：你一提交，它就被叫醒。做不到的助手每约 10 秒查一次。
- AI 出题、写方案期间，页面靠心跳和工作记录判断它还在，不会误报暂停。
- 真停了，圆麻薯会睡着、冒 zzz。点它会复制一段续接提醒，粘回原来的聊天窗口，喊一声"继续"就能接上。答过的题都存在 `tree.json` 里，不会丢。

### 先看看长什么样

```sh
cd grow-me
npm run demo
```

打开终端打印的本机网址。这是一份**合成的读书会需求**，只读：可以重看生长、点花回看、点果子打开对应章节。不调用 AI，也不代表真实模型的速度。点「结束预览」或按 Ctrl+C 退出。不用先 `npm install`。

![保存后：每个话题结成一颗编号果子，对应方案的一章（合成示例）](docs/images/tree-preview.png)

## 答题时能做什么

- **点一下就定**：单选点选项即确认，芽开花、麻薯接一句话（台词由 AI 出题时预写，没写就用备用句），然后去下一题。多选和填空点「好了」。
- **补一句**：每题下面直接有输入框，想补充就写，不写也行。补充往往比选项更能改变方案。选项都不合适时可以一个都不选，只在框里写你的想法，再点「好了」。
- **随时接着答**：本轮还有现在就能答的题时，关掉气泡后底栏有「下一题」。改本轮已答的题时，点 ×、按 Esc 或切去别的花，改好的内容都会留下（还答不成的改动不算；「没看懂」的说明要点「请 AI 换个说法」才算）；点 × 还会接着回到没答的题。
- **先待定**：拿不准就选「先待定，以后再说」。这题算交了，AI 不会追问，方案里会列进"还没定的"，不会写成你已确认。
- **没看懂**：点「没看懂，换个说法」，可以写一句哪里没懂。AI 下一轮必须换个说法重问，不能原样再问。
- **送答案**：一轮最后一题定下，麻薯提着篮子出发，5 秒后自动交给 AI。这 5 秒里点「等等，我再看看」就能回去改；点树上的花看一眼，关掉后篮子会回来接着送。倒数被取消时，底栏的「交给 AI」随时能交。
- **够了，先出方案**：随时可以喊停。麻薯会先确认一句，没答的题记成待定。
- **改上游答案**：受影响的下游题变成黄叶，逐题复核。
- **刷新不丢**：点过的草稿存在这台电脑的浏览器里，刷新后恢复。

手机上题目从底部拉起一张卡片。系统开启「减少动态效果」时，生长、飞行和开花都直接显示结果。

## 保存后得到什么

- **方案网页**：开头三个框写清现在到哪了、下一步、还有几件没定；然后是"这一版做什么"、按编号排好的开发清单、一张验收表。访谈原话收在每章末尾，编号和会话信息收在页底"记录信息"里。章节写完一章发布一章，先写完的果子先能点开。
- **交接清单 `task.manifest.json`**：放在方案旁边，全文校验通过才写出，格式就是 [grow-loop](https://github.com/Trunks820/grow-loop) 的清单。每个开发项一个包，带依赖、验收标准（每条写明拿什么当证据、只能你验的标成「人验」，没写证据的方案定不了稿）、开工前要问你的问题（待定、没看懂的题），以及这包要照办的你的拍板原话；写了"撤不回的动作"的包（比如写线上数据库、发通知、付费调用），grow-loop 开工前会停下来等你批准。改动大小留给 grow-loop 开工前估。

## 当前边界

- 服务只监听 `127.0.0.1`，朋友要在自己电脑上运行，不是托管网站。
- 出题和写方案的快慢取决于 AI 助手和需求本身。
- 保存后不能再补答，方案也不能嵌进侧边面板；这两件留给以后的版本。
- 原始访谈、答案、聊天记录、本机日志都不在仓库里。提 Issue 或贴截图前，请去掉个人回答。

## 验证情况

- 自动测试：Node 测试和全部浏览器测试通过。
- 自带「模拟用户」（`tests/sim_user.py`）：会在真浏览器里替你答题，让被测的 AI 照常出题、写方案，跑完给打分报告。v0.3 前半段已用它在 Codex、Antigravity（Windows）和 Grok Bot、Muse Spark、dot（Linux）上跑通完整访谈，DeepSeek Harness 第 4 次跑通。
- 新界面（圆麻薯、送答案、没看懂、新版方案）已通过浏览器测试和模拟用户；还没在各个 AI 工具里重跑，Cursor 也还没验。欢迎带着真实需求试用。

### 帮忙试用时，记这四个时间

| 指标 | 起点 | 终点 |
| --- | --- | --- |
| 发现提交 | 答案交给 AI（篮子送出） | AI 读到这一轮答案 |
| 每轮出题 | 答案交给 AI；黄叶场景从最后一题复核确认算起 | 下一轮第一题可以答 |
| 首章可读 | 点「保存并生成」 | 第一颗果子能打开对应章节 |
| 全文完成 | 同上 | 全部章节和三个视图生成、校验完成 |

请附上题数、章节数、所用助手和模型、操作系统。还标着「生成中」的果子不算可读。

[反馈 Bug 或试用结果](https://github.com/Trunks820/grow-me/issues)

## 开发与验证

运行 grow-me 只要 Node。Python 只用于开发测试（浏览器测试和模拟用户）。

```sh
npm test
python -m pip install -r requirements-dev.txt
python -m playwright install chromium
# 浏览器测试：tests/ 下每个 *_browser.py，加上下面几个
python tests/browser_acceptance.py --work outputs/qa/browser
python tests/seeded_growth.py --work outputs/qa/seeded
python tests/schema_acceptance.py
```

每个 `*_browser.py` 都用同样的方式运行：`python tests/<名字>.py --work outputs/qa/<名字>`。

拿一个真实 AI 工具自测：让它按上面的方式开一场访谈，同时运行

```sh
python tests/sim_user.py --auto --find <访谈目录> --report outputs/qa/sim-report.json
```

Linux（包括启用 PEP 668 的 Debian/Ubuntu）先 `python3 -m venv .venv` 再 `. .venv/bin/activate`，在虚拟环境里运行。只需要 Chromium；`--with-deps` 可选，要 root 和 apt。Chromium 下载失败可以换镜像：

```sh
PLAYWRIGHT_DOWNLOAD_HOST=https://cdn.npmmirror.com/binaries/playwright python -m playwright install chromium
```

方案校验器（`scripts/validate-task.mjs`、`read-task.mjs`）最早移植自 ai-dev-workflow，现在两边独立维护，定期对照同步格式规则。接口见 [数据与 HTTP 合约](references/contract.md)，写方案的流程见 [progressive writer](references/progressive-writer.md)。

## 致谢

- 逐轮树状澄清的思路受到 [mattpocock/skills](https://github.com/mattpocock/skills) 中 `grill-me` 的启发。
- 感谢 [LINUX DO](https://linux.do) 社区对开源项目的支持与技术交流氛围，欢迎前往社区交流试用反馈与改进建议。

## License

[MIT](LICENSE) · Copyright 2026 Trunks820
