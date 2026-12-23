<p align="center"><img src="assets/logo/cospan.svg" width="330" alt="COSPAN"></p>

<h1 align="center">Cospan：跨 Coding Agent 统一编排 CLI、插件与 MCP</h1>

<p align="center"><a href="README.md">English</a> | <a href="README.zh-CN.md">简体中文</a></p>

<p align="center">
  <a href="https://antigravity.google/product/antigravity-cli"><img src="assets/badges/antigravity-plugin.svg" height="20" alt="Antigravity: plugin"></a> <a href="https://developers.openai.com/codex/"><img src="assets/badges/codex-plugin.svg" height="20" alt="Codex: plugin"></a> <a href="#安装"><img src="assets/badges/dsh-plugin.svg" height="20" alt="DeepSeek Harness: plugin"></a><br>
  <a href="https://claude.com/claude-code"><img src="assets/badges/claude-code-plugin.svg" height="20" alt="Claude Code: plugin"></a> <a href="#安装"><img src="assets/badges/grok-plugin.svg" height="20" alt="Grok Build: plugin"></a><br>
  <a href="#cospan-flow"><img src="assets/badges/cospan-flow.svg" height="20" alt="cospan-flow: workflow"></a> <a href="LICENSE"><img src="assets/badges/license-mit.svg" height="20" alt="license: MIT"></a>
</p>

**跨 Coding Agent 的统一后台协作——让 Claude Code、Codex、Antigravity、DeepSeek Harness 和 Grok Build 互相调用。**
零运行时依赖的本地 CLI、原生宿主插件与 stdio MCP Server，既能一句话在后台随手派活，也能把高频配合写成可复用的跨客户端工作流（[`cospan-flow`](#cospan-flow)）。

[![Cospan 连接 Antigravity、Codex、Claude Code 与 DeepSeek Harness](assets/design.png)](assets/design.svg)

<p align="center"><a href="#安装"><b>安装</b></a> · <a href="#常见用法"><b>常见用法</b></a> · <a href="#cospan-flow"><b>cospan-flow</b></a> · <a href="#底层机制"><b>底层机制</b></a> · <a href="#与同类方案对比"><b>方案对比</b></a> · <a href="#faq"><b>FAQ</b></a></p>

## 40 秒演示

https://github.com/user-attachments/assets/43384bfd-ca36-4d6b-9074-84ca5257cc20

## 为什么做 Cospan

各家强力编程模型，往往都是在自家配套的客户端和工具链里调教得最好——所以真正该被调用的最小单位其实是**“模型 + 它自家的原生客户端”**。不同模型各有擅长：**Gemini 4 Carbon**（`agy`）适合做架构设计和方案规划，**GPT-6.2-Sol**（`codex`）适合深挖代码漏洞做 Review，**GPT-6.1-Terra**（`codex`）适合配合 Codex 直接操作浏览器测页面，而 **Claude**（`claude`）写前端界面和交互细节很稳。以前想把它们配合起来，只能人肉在不同窗口之间来回复制粘贴“传话”；现在可以让当前对话里的 AI 直接把活派给另一家。

沿用了 [`agy-staff`](https://github.com/keli-wen/agy-staff) 验证过的思路，Cospan 把跨客户端派活做成了**默认丢到后台跑、结果按需看**的模式：主对话把任务发出去之后不会卡住，也不会被对方翻文件、跑命令的过程刷屏，平时只收回总结好的结论，真要盯进度或查完整执行记录时再拉取即可。临时找帮手用 `/cospan-<工具>` 一句话派活；经常重复的多步闭环，直接用 [`cospan-flow`](#cospan-flow) 沉淀成不挑宿主的跨客户端工作流反复调用。

![Why Cospan 极简线条插画：从人肉传话（You are the router）变成让 AI 之间直接互相派活（Agents orchestrate peers）](assets/why.png)

## 常见用法

### 一句话派活，剩下全自动

直接用 `/cospan-<工具>`（Claude Code 里是 `/cospan:<工具>`，Codex 里是 `$cospan:<工具>`），在指令里写清楚想用的**模型**、**思考深度（effort）**和**超时时间**就行：

```text
/cospan-codex 用 sol（high effort，20m 超时）审查 src/webhook/ 的改动，找出可能漏掉的边界问题。
```

> [!TIP]
> **背后的流程不用你操心：** 收到指令后，你当前使用的 AI 会自动整理任务（文字太长会自动写成临时文件）、丢到后台启动（`send`）、在后台安安静静等结果（`wait`）或按需瞄一眼进度快照（`observe`），拿到报告后还能在同一段会话里接着追问（`continue`）。

### 统一任务侧边栏（`agy` 和 `dsh`）

装在 **Antigravity (`agy`)** 或 **DeepSeek Harness (`dsh`)** 里时，还会多出一个统一的 Cospan 侧边栏——用极简的 **`本会话 | 全部`** 双 Tab 视角（跨仓库追踪本会话任务、置顶单根/多根工作区、按仓库懒加载折叠历史并自动归并 Git worktree）总览五家后台进度，点进 `cospan-flow` 查看阶段拓扑与 `refine` 迭代轮次、看问答详情并按需清理历史记录（[安装方式 ↓](#安装)）：

<p align="center">
  <img src="assets/sidebar-extension.png" width="780" alt="Antigravity (agy) 与 DeepSeek Harness (dsh) 中的 Cospan 统一侧边栏面板截图：左侧为五家任务的统一列表，右侧为 cospan-flow 实时阶段拓扑与 refine 轮次详情页">
</p>

### 跨工具配合的几个常见场景

- <img src="assets/badges/cuj-parallel-review.svg" height="18" alt="Parallel Review"> **后台同时派 2 个 Sol 分头查代码** _（Antigravity → 2× Codex）_ — 把 `webhook/` 和 `retry/` 两个模块的排查拆给两个 `sol` 并行去查，你本地照常跑单测、改代码，两头互不耽误，谁查完结果自动回来汇总：

  > `/cospan-codex` _“同时派 2 个 `sol` 分别审查 `webhook/` 与 `retry/` 的改动，找出真正的 Bug。”_

  ![Gemini 4 Carbon 使用 2 个并行 GPT-6.2-Sol 在后台同时审查 webhook/ 与 retry/](assets/cuj-carbon-sol.svg)

- <img src="assets/badges/cuj-second-brain.svg" height="18" alt="Second Brain"> **请 Carbon 当第二大脑多轮把关方案** _（Codex ⇄ Antigravity）_ — 用 Astra 写代码时让另一家模型帮着挑 `docs/plan.md` 方案里的毛病、问有没有更稳的改法，同一段上下文还能接着追问崩溃恢复细节，主窗口不用干等：

  > `$cospan:agy` _“请 `carbon` 帮忙看看 `docs/plan.md` 方案哪里有盲点、有没有更简洁的做法，并继续核实崩溃恢复。”_

  ![GPT-6.2-Astra 跨 2 轮咨询 Gemini 4 Carbon，挑刺 docs/plan.md 并核实崩溃恢复](assets/cuj-astra-carbon.svg)

- <img src="assets/badges/cuj-computer-use.svg" height="18" alt="Computer Use"> **把打开浏览器实测页面的活交给 Terra** _（Claude Code → Codex）_ — 主线留在 **Claude Sonnet** 写代码、跑单测，把“打开本地网页、实际走一遍结账优惠券流程、看看手机屏幕下有没有遮挡”交给 **GPT-6.1-Terra** 去点点看：

  > `/cospan:codex` _“让 `terra` 打开本地应用，实际走一遍结账优惠券流程并检查界面状态。”_

  <img src="assets/cuj-claude-terra-zh.gif" width="540" alt="Claude Sonnet 让 GPT-6.1-Terra 打开浏览器，在 375px 下测试 SAVE20 并抓出移动端按钮遮挡 Bug">

<details>
<summary>更多协作场景（分流省额度与多步科研流水线）</summary>

- <img src="assets/badges/cuj-fast-sidecars.svg" height="18" alt="Fast Sidecars"> **把翻代码和跑核查分给快又省的模型，替 Fable 省额度** _（Claude Code → Antigravity + DeepSeek Harness）_ — 一边让 `hydrogen` 去梳理鉴权刷新入口，一边让 `v4.1-flash` 去查并发 401 下的锁竞争，主对话保持干净，不浪费旗舰模型上下文和额度：

  > _“让 `hydrogen` 快速梳理鉴权刷新入口，同时让 `v4.1-flash` 核查并发 401 下的锁竞争。”_

  ![Claude Fable 并行将鉴权梳理交给 Gemini 4 Hydrogen，将竞争核查交给 DeepSeek V4.1 Flash](assets/cuj-fanout-sidecars.svg)

- <img src="assets/badges/cuj-full-pipeline.svg" height="18" alt="Full Pipeline"> **让 Carbon 当总管，串起多模型接力干完整套流程** _（Antigravity ⇄ Codex + ×N Antigravity）_ — 先请 `astra` 审方案，再并发派多个 `hydrogen` 跑完各组实验，然后交给 `sol` 做最终审查，最后把 `sol` 提的修改意见退回给 `hydrogen` 收尾改干净：

  > _“先让 `astra` 审查我的方案，再同时派 `hydrogen` 跑完各组实验，接着让 `sol` 做最终审查，并把 `sol` 的建议交回 `hydrogen` 过最后一遍。”_

  ![Carbon 作为主控与 Astra 敲定方案，派 Hydrogen ×N 并行做实验，经 Sol 审查后由 Hydrogen 完成最后一轮修改](assets/cuj-research-pipeline.svg)

</details>

## 可信的第二意见

`cospan review` 让其他模型复核你的改动，并把结论绑定到它们实际看到的代码：

```bash
cospan review --by codex/sol,claude/opus --author claude --wait
cospan review accept <review-id> A1 B2    # 这条说得对
cospan review reject <review-id> A3       # 这条不成立
cospan review stats                       # 各模型的结论被采纳的比例，按代码作者区分
```

- **同一份快照**：所有模型读同一份代码（含未提交的改动），你可以继续编辑。之后改过的文件，相关结论会被标出。
- **看得出是否一致**：每条结论都注明是否有其他模型指出同一位置。
- **积累你自己的战绩**：换个模型复核并不总是更好，所以 Cospan 会统计谁复核谁的代码时，结论被你采纳得更多。

`cospan inbox` 列出所有工作区里等你处理的事；`cospan overview [<项目>]` 说明每个项目到哪了：哪些会话在等你回答、哪些 agent 在跑、还有多少没提交。它读取 Orca 的实时状态，加上 `--status-url` 还能读 `kg serve` 的项目看板；看板里没有的项目只显示状态，不显示对话内容。[`orca/`](orca/) 里的 Orca 插件把两者放进侧边栏和状态栏：`orca plugin dev load <cospan 仓库>/orca`。

## 隔离

| 任务           | 在哪里运行                            | 什么会进入你的目录                                                                                                                    |
| :------------- | :------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------ |
| `--readonly`   | 派发时生成的一次性快照                | 没有                                                                                                                                  |
| 写任务（默认） | 独立的 git worktree，包含未提交的改动 | `cospan accept <id>` 之后才进入，只改文件，不暂存也不提交，也不会覆盖你已有的 git 忽略文件；`cospan reject <id>` 会保留补丁和这些文件 |
| `--in-place`   | 你的目录                              | 全部，立即生效                                                                                                                        |

在 macOS 上，系统还会禁止任务写入原目录，shell 命令也不例外；其他系统目前只有目录隔离。仓库没有提交或含子模块时在原地运行；flow 的写步骤共用 flow 的目录。在 `config.json` 里设置 `"isolation": false` 可以关闭。

Cospan 启动的 agent 最多可以再派发 `maxDepth` 层（默认 2）。后台任务会继承调用方会话的代理；如果那个代理只服务会话自身，就给目标单独配置：`{"defaults": {"agy": {"env": {"HTTPS_PROXY": "http://127.0.0.1:7897"}}}}`（`null` 表示删除变量）。

其他 [ACP](https://agentclientprotocol.com) agent 可以通过 [`acpx`](https://github.com/openclaw/acpx) 单次运行：`cospan send --to acpx --model opencode --prompt "..."`。

<a id="cospan-flow"></a>

## <img src="assets/icons/cospan-flow.svg" width="22" height="22" alt=""> cospan-flow 工作流

各家客户端内置的工作流一般只能调自家模型；`cospan-flow` 不绑定特定宿主或私有 DSL，默认把仓库级工作流写在 `<workspace>/.cospan/flows/<name>/flow.mjs` 随项目进 Git（全局 `~/.cospan/flows/` 仅用于跨仓库的个人通用工具；纯 `.mjs` 零运行时依赖，同目录 `.md` 可直接 `import`），写好后就能从任意客户端发起。`cospan/flow` 提供的四个原语直接对应 [_Building Effective Agents_](https://www.anthropic.com/research/building-effective-agents) 里的几类基础工作流模式：

| 原语                            | 说明                                                                                                                                                                                                                                                                                                   |
| :------------------------------ | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`agent(spec, opts)`**         | **Prompt Chaining / Routing / Sectioning**：声明无状态的 `Model × Harness` 单元（支持 `effort`、`readonly`、JSON `schema` 校验重试与 `{ cwd }`）。`.run()` 返回可续接的 `Session`（含 `.continue()`、`.touches()`、`.diff`），直接配合 JS 原生 `await`、`if`、`Promise.all` 串联、分支或并行拆分任务。 |
| **`synthesize(prompt, opts)`**  | **Parallelization (Voting)**：让多个 `agents` 在 `readonly` 下各自独立分析同一问题、互不锚定，再由 `synthesizer` 汇总共识与取舍。                                                                                                                                                                      |
| **`orchestrate(prompt, opts)`** | **Orchestrator-Workers**：由 `lead` 在运行时按需拆解复杂任务，从 `workers` 名册动态并发派发 `0..N` 个子任务，执行完返回 `lead` 自身可继续追问的 `Session`。                                                                                                                                            |
| **`refine(session, opts)`**     | **Evaluator-Optimizer**：由 `evaluator`（独立评审模型或 JS 校验函数）基于轻量 L0 Git 变更清单做审查，未通过时通过 `.continue()` 把修改意见带回原 `session` 迭代修复，直到 `pass` 或遇到真正的 P0 `blocked` 停下。                                                                                      |

> `/cospan-flow` _“运行 `ship` 修复重试锁边界问题（#20）。”_

![cospan-flow 动态演示：运行 .cospan/flows/ship/flow.mjs，以 orchestrate() 与 refine() 编排全部 5 个 Harness（Claude、Antigravity、DeepSeek、Grok、Codex），左侧同步展示代码与阶段 Flow Profile，右侧实时呈现 Sidebar Flow 拓扑树](assets/cuj-cospan-flow.svg)

宿主会在后台独立进程跑完整个流程（也可以直接让 AI 帮你写好工作流脚本），不占主对话上下文，跑完自动附带阶段耗时与瓶颈画像（支持通过 `trace.upsertIn(prBody)` 将 Mermaid 执行图直接写入 PR 描述）。本仓库自用的两条工作流见 [`.cospan/flows/review/flow.mjs`](.cospan/flows/review/flow.mjs)（只读并行审查与精简）和 [`.cospan/flows/dev/flow.mjs`](.cospan/flows/dev/flow.mjs)（基于原生 `refine()` 串联 review → simplify 修复闭环的端到端开发流）。

<details>
<summary>完整示例：串起全部 4 个原语的端到端开发工作流（<code>.cospan/flows/ship/flow.mjs</code>）</summary>

```js
import { agent, synthesize, orchestrate, refine } from 'cospan/flow';
import specPrompt from './spec.md'; // 同目录 .md/.txt 提示词可直接按 UTF-8 字符串 import

const architect = agent('agy/gemini-4-carbon', { effort: 'high', readonly: true });
const secAuditor = agent('codex/gpt-6.2-sol', { effort: 'high', readonly: true });
const techLead = agent('agy/gemini-4-neon', { effort: 'high' });
const moduleCoder = agent('agy/gemini-4-hydrogen', {
  effort: 'high',
  description: 'Implement scoped module edits and unit tests.',
});

export default async ({ prompt: taskPrompt }) => {
  // 1. Parallelization (Voting)：跨模型独立分析 -> 汇总统一设计方案
  const plan = await synthesize(`${specPrompt}\n\n${taskPrompt}`, {
    agents: [architect, secAuditor],
    synthesizer: architect,
    stage: 'plan',
  });

  // 2. Orchestrator-Workers：lead 运行时动态拆单派发 -> 返回可续接的 Session
  let leadSession = await orchestrate(plan.text, {
    lead: techLead,
    workers: { coder: moduleCoder, explorer: architect },
    stage: 'implement',
  });

  // 3. Evaluator-Optimizer：基于轻量 L0 Git 清单做审查并打回原会话迭代修复
  leadSession = await refine(leadSession, {
    evaluator: secAuditor,
    criteria: 'Follow REVIEW.md. Flag real bugs and race conditions only.',
    maxRounds: 2,
    stage: 'review',
  });
  if (leadSession.blocked) return leadSession; // 仅在真正 P0 阻塞时提前停下

  // 4. Prompt Chaining：在同一会话里跑完验证门禁并输出总结
  return await leadSession.continue('Run full test gates and summarize the changes.', {
    stage: 'verify',
  });
};
```

</details>

## 安装

需要 **Node.js `>= 20.6`** 以及你想调用的命令行工具（`agy`、`claude`、`codex`、`dsh`、`grok` 装了哪几个就能连哪几个）。

> [!TIP]
> <img src="assets/icons/cospan-pixel.svg" width="16" height="16" alt=""> **推荐方式：直接让 AI 帮你安装**。把下面这段话发给你正在用的任意 Coding Agent，它会自动识别你的系统与客户端完成安装并做体检：
>
> ```text
> 请读取 https://raw.githubusercontent.com/keli-wen/cospan/master/docs/INSTALL_FOR_AGENTS.md 的原始内容
> （用 curl 拉取原文，不要只看摘要），按里面的步骤为当前客户端安装并验证 Cospan，最后用中文告诉我结果。
> ```

<details>
<summary>手动分端安装命令</summary>

**Antigravity (`agy`)**

```bash
git clone https://github.com/keli-wen/cospan.git ~/.cospan/repo
node ~/.cospan/repo/bin/cospan.mjs install --host agy
```

**Claude Code (`claude`)**

```bash
claude plugin marketplace add keli-wen/cospan
claude plugin install cospan@cospan
```

**OpenAI Codex (`codex`)**

```bash
codex plugin marketplace add https://github.com/keli-wen/cospan
codex plugin add cospan@cospan
```

**DeepSeek Harness (`dsh`)**

```bash
dsh plugin --profile desktop add github:keli-wen/cospan
```

_（也可以直接在 DeepSeek Harness 桌面端侧边栏 **Plugins** 里填 `github:keli-wen/cospan` 安装。）_

**Grok Build (`grok`)**

```bash
grok plugin marketplace add keli-wen/cospan
grok plugin install cospan@cospan --trust
```

装完记得重启一次 Claude Code、Codex 或 Grok Build 让插件生效。

</details>

<details>
<summary>更新插件与健康检查</summary>

- **Antigravity (`agy`)**：`git -C ~/.cospan/repo pull --ff-only && node ~/.cospan/repo/bin/cospan.mjs install --host agy`
- **Claude Code (`claude`)**：`claude plugin marketplace update cospan && claude plugin update cospan@cospan`
- **OpenAI Codex (`codex`)**：`codex plugin marketplace upgrade && codex plugin add cospan@cospan`
- **DeepSeek Harness (`dsh`)**：`dsh plugin --profile desktop add 'github:keli-wen/cospan#<tag-or-commit>'`
- **Grok Build (`grok`)**：`grok plugin update cospan`

Claude Code 和 Codex 会按版本号缓存插件，更新完要重启客户端才能生效。随时可以跑 `node <cospan路径>/bin/cospan.mjs doctor --check`（不消耗任何模型额度）检查五家 CLI（`agy`、`codex`、`claude`、`dsh`、`grok`）路径和参数是否正常；Windows 写法和缓存强制刷新细节见 [docs/INSTALL_FOR_AGENTS.md](docs/INSTALL_FOR_AGENTS.md)。

</details>

## 支持的工具与模型

| 客户端                       | 模型家族                 | 调用前缀    | 内置模型简写                                                   |
| ---------------------------- | ------------------------ | ----------- | -------------------------------------------------------------- |
| **Antigravity** (`agy`)      | Google · Gemini & Claude | `/cospan-*` | `neon`, `carbon`, `hydrogen`, `opus`, `sonnet`                 |
| **Codex** (`codex`)          | OpenAI · GPT             | `$cospan:*` | `sol`, `terra`, `astra`, `luna`                                |
| **Claude Code** (`claude`)   | Anthropic · Claude       | `/cospan:*` | `sonnet`, `opus`, `haiku`, `fable`                             |
| **DeepSeek Harness** (`dsh`) | DeepSeek 及自定义提供商  | `/cospan-*` | `v4.1-flash` / `flash`, `v4-pro` / `pro`, `<provider>/<model>` |
| **Grok Build** (`grok`)      | xAI · Grok               | `/cospan:*` | `build`, `fast`                                                |

_后续还会陆续接入更多工具——Cospan 的驱动层设计得比较轻量，接入新的编程 Agent CLI 很方便。_

## 底层机制

下面这张时序图展示了一个跨客户端后台任务的完整生命周期：主 Agent 通过 `send` 将任务交给目标 `Model × Harness` 在后台独立运行，随后通过 `wait`（含多任务批量 `WaitAll`）非阻塞等待结果；需要了解进展时通过 `observe` 按需拉取不超过 `8 KiB` 的活动快照，回收干净的结论与改动摘要，必要时直接用 `continue` 恢复同一段原生会话：

[![Cospan 异步委派与渐进式披露生命周期：主 Agent 通过 send 派发后台任务，非阻塞等待，按需 observe 限长快照，并可通过 continue 恢复原会话](assets/integration.png)](assets/integration.svg)

子进程完整的原始事件日志保存在仓库目录外的 `~/.cospan/trajectories/`，避免污染当前工作区。单次等待到期不会中断后台执行，需要停止时通过 `cancel <id>` 清理任务及整个子进程组。

## 与同类方案对比

| 方案类别                   | 代表项目                                     | 与 Cospan 的核心区别                                                                                                                                                          |
| :------------------------- | :------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **单向 / 点对点桥接插件**  | `openai/codex-plugin-cc`、`agy-staff`        | 聚焦于单一宿主调用单一目标（如仅 Claude Code → Codex）。Cospan 支持**五端对称互调**，补齐了多任务批量 `WaitAll`、跨 worktree 侧边栏与可编程工作流 `cospan-flow`。             |
| **中心化多端工作台**       | T3 Code、Orca、Multica、AgentsRoom           | 提供独立的桌面 IDE 或任务看板，由人类在新界面里切分支和建会话。Cospan 是**去中心化插件与 CLI**：留在你原本的主力客户端里，由当前主 Agent 按需在后台自主派活。                 |
| **API 反代与模型路由**     | `claude-code-router`、`9router`、CLIProxyAPI | 在同一个外壳里替换底层模型 API，容易损失原生工具链调教与独占能力。Cospan 直接本地调用官方原生无头 CLI，始终保留完整的 **`Model × Harness`**（如 Codex Terra 浏览器控制）。    |
| **手动 Git Worktree 切换** | Shell 脚本、多终端窗口手动复制               | 需要人工来回传话、盯进度与搬运 Diff。Cospan 自动处理非阻塞派发（`send`/`wait`）、限长 `<= 8 KiB` 进度查看（`observe`）以及多阶段闭环（`synthesize`/`orchestrate`/`refine`）。 |

_更详细的架构取舍对比可参考深度介绍文中的 [Appendix：与常见邻近方案的对比](https://lastwhisper.dev/zen-of-harness-engineering/cospan-intro/#appendix)。_

<a id="faq"></a>

## 常见问题（FAQ）

### Claude Code 和 Codex 可以互相调用吗？

可以。Cospan 支持 **Antigravity (`agy`)**、**OpenAI Codex (`codex`)**、**Claude Code (`claude`)**、**DeepSeek Harness (`dsh`)** 与 **Grok Build (`grok`)** 五端双向互调（例如在 Claude Code 里用 `/cospan:codex`，在 Codex 里用 `$cospan:claude` 或 `$cospan:agy`），同时也提供标准 stdio MCP 工具。

### 怎么把 Claude Code、Codex、Antigravity 串成一个工作流？

临时派活直接用 `/cospan-<工具>`；固定重复的多阶段配合（如跨模型方案评审 → 并行开发 → 独立 Review 回炉）可以写成 `.cospan/flows/<name>/flow.mjs`，用 `cospan/flow` 的四个原语（`agent`、`synthesize`、`orchestrate`、`refine`）编排，从任意客户端通过 `/cospan-flow` 后台拉起。

### 需要换 IDE、额外配 API Key 或搭反向代理吗？

不需要。Cospan 是零运行时依赖的本地 Node.js CLI、原生插件和 MCP Server，直接驱动你本机已登录的官方 CLI，复用现有订阅配额，不代理也不中转账号凭据。

### 后台同时跑多个 Agent 会不会撑爆主对话上下文？

不会。后台子进程的完整事件流会写入仓库外的 `~/.cospan/trajectories/`；主对话默认只拿简洁的最终结论，必要时通过 `observe` 拉取不超过 `8 KiB` 的活动快照，`refine()` 评审循环也只基于轻量 L0 Git 变更清单交换信息。

## 路线图

- [ ] **基于 SSH 的跨机对等委派** — 通过短连接 SSH（局域网 / Tailscale）将任务异步投递给另一台机器闭环执行并按需取回结果，无需挂长连接，远端凭据与敏感环境留在本地。

## 参考与许可

- **深度介绍** — [cospan: 跨 Coding Agent 的统一编排](https://lastwhisper.dev/zen-of-harness-engineering/cospan-intro/)（[English](https://lastwhisper.dev/en/zen-of-harness-engineering/cospan-intro/)）· 介绍为什么以完整的 `Model × Harness` 为最小编排单位、异步委派与渐进式披露接口设计、日常跨端协作场景及走向 `cospan-flow` 的思考。
- **[`agy-staff`](https://github.com/keli-wen/agy-staff)** — 把 Google Antigravity CLI（`agy`）作为快速帮手和第二大脑接入 Claude Code、Codex、DeepSeek Harness、Pi 与 OpenCode。Cospan 把 `agy-staff` 里率先跑通并做过评测（[Bench v1 技术报告](https://lastwhisper.dev/zen-of-harness-engineering/agy-staff-bench-v1/)）的后台任务与按需查看结果这套机制，进一步推广成了各家工具之间互相派活的通用插件。
- **社区** — [LINUX DO](https://linux.do/)（新的理想型社区，_Where possible begins_），欢迎交流使用经验。
- **许可证** — [MIT](LICENSE) © 2026 Keli Wen · 发布说明见 [`docs/releases/`](docs/releases/) · 架构与工程规范见 [`AGENTS.md`](AGENTS.md)。
