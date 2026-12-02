# Changelog

本项目的所有重要变更都记在这里。

格式遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [Semantic Versioning 2.0.0](https://semver.org/lang/zh-CN/)，
判定规则见 [`docs/07-版本约定.md`](docs/07-版本约定.md)。

## [Unreleased]

## [0.2.1] - 2026-12-02

适配 dsh 0.2.2 的契约变动。插件行为不变，只是让「升级体检」不再误报。

### 变更

- 三个管线事件名收口到 `lib/compat.js` 的 `TOOL_EVENTS`；上游改名时只改一处。
- `check:host` 改为**按目录递归扫描**：0.2.2 把事件声明从 `lib/types/index.d.ts` 搬到
  `lib/types/events.d.ts`，按固定路径 grep 会误报「某条契约没了」。
- `check:host` 新增两条契约：`Pre/PostToolDecision` 形状、pwsh 的 `kind: "promoted"` 形态。

### 测试

- 新增 `test/degradation.test.js`（9 条）：服务抛错、字段缺失、未知 `result.value` 形状、
  缺 agent、未知沙箱档——全部断言「不崩、最多少拦」。
- 全量 **102 条**通过（原 93 条）。
- 用 `0.2.2-rc.5` 的类型声明离线构造假安装根：`check:host` 6/6；本机 `0.2.1-rc.2` 同样 6/6。


## [0.2.0] - 2026-11-30

M3 会话内自适应，外加一轮**独立代码审查**后的语义修正。拦截通道（`mode: guard`）已实测：
拦截 → 同规则第二次放行 → 逃生口静默，三条路径均通过。

### 变更（行为面：可能改变哪些命令会被拦）

- **判定改为逐语句 + 先剥离注释与字符串**（新增 `lib/strip.js`）。规则不再跑在原始文本上：
  `Get-ChildItem . -File  # 别用 -Recurse` 不会被尾注释里的 `-Recurse` 误拦；
  `gci . -Recurse; gci . -Filter *.js` 也不会被第二个语句里的 `-Filter` 放过。
  语句在括号深度 0 处按 `;` / 换行切分（管道不切分），单/双引号、here-string、`<# #>` 块注释一并剥离。
- **规则与 allowlist 改为大小写不敏感**（PowerShell 本身如此）。之前 `-filter` 既不满足白名单、
  也不被 gci 规则的负向前瞻看到，会**误拦一条已经正确过滤的命令**；小写 `-wait` 则完全漏拦。
- 规则表逐条修正：
  - `interactive-input`：`-Confirm:$false` 不再算交互等待（之前把「显式关闭确认」当成等用户）。
  - `blocking-wait-process`：去掉行尾锚点，`Start-Process code -Wait -NoNewWindow` 现在能命中；
    `-Wait:$false` 除外。
  - `recurse-then-where`：`?` 需要 token 边界，`ForEach-Object { "$_ $?" }` 不再被当成 Where-Object。
  - `busy-wait-loop`：支持 `do { } while (...)`，有界的 `for ($i=0; ...)` 不再按「确定性挂起」报。
  - `selectstring-recurse`：删掉 `Select-String ... -Recurse` 分支 —— Select-String 没有这个参数，
    那条命令会立刻报参数错误，不是慢命令。
  - `single-file-read`：带 `-Raw` 时不再被白名单短路（否则 strict 下的大文件 `-Raw` 永远不会被提醒）。

### 新增

- `predictiveAfter`（默认 3）+ `predictiveMinMs`（默认 10000）：同一规则在同一会话里反复拖慢、
  且最慢一次超过阈值时，notice 从「教学」切到「预测」——直接报「本会话第 N 次、最慢 X、累计 Y」，
  并指出该写的快写法。
- `liftDenyOnceAfter`（默认 0 = 关闭）：某条规则重复到设定次数后，撤回它的「只拦一次」宽限，改为每次都拦。
- 同一规则的累计耗时（`totalMs`）与规则的「慢写法」描述进入 notice 正文。

### 修复

- **超时转后台（`kind: 'promoted'`）识别不到**。宿主默认 `promoteOnTimeout: true`，跑满超时的命令返回
  `{kind:'promoted', jobId, timeoutMs, output}`，**没有 `timedOut` 字段**——而这正是最常见的长命令形态。
  之前它被当成普通慢命令反馈（「实测耗时 2m00s」），也永远不会教模型转后台。
  现在两条通道都说明「已转成后台 job（job id），用 job_output 收结果」。
- 首次拦截的 reason 末尾原写「本会话同类写法已提示过」，与事实不符。
  现在区分两种真实语义：「只会被拦这一次」/「每次都会被拦」。
- **计时口径**：带 `sandbox_permissions` 的调用，测量窗口包含人工审批等待，而那可能远超命令本身
  （实测：命令 1 秒，审批等了 34 分钟）。这类调用现在**不测量** —— 无法归因的时间宁可不说，
  也不给一个需要读者自己打折的数字；只有真的跑满超时时才带「含审批等待」标注照报。
- **命中统计移出 notice 开关**：`slowNotice: false` 与 `liftDenyOnceAfter` 组合时，后者之前永久失效；
  「被拦后重试」的 hint 也不会再因为关掉 notice 而积压。
- **`silentFamilies` 原来只静音 notice，不阻止 deny** —— 名字上是「关掉一族规则」，行为上却还在拦。
  现在整族关闭：既不拦也不提示。
- **已 allowlist 的慢命令被规则文案自我反驳**：命令已经带了 `-Filter`，notice 还在劝它「改用 -Filter」。
  现在这类命令收到专用文案（慢在规模本身，收窄 `-Path` 或改用宿主工具）。
- 「被拦后重试」的 notice summary 显示成 `0ms · gci-recurse-nofilter`（快命令也有耗时），
  现在按提示类型显示 `retry · gci-recurse-nofilter`。
- **纯注释命令会被当成慢命令拦掉**：`# Get-ChildItem -Recurse` 只是散文。现在整条命令只剩注释
  （含 `<# #>` 块注释）时两个钩子都不参与；带尾注释的真实命令照常判定，不会变成新的逃生通道。
- **超长命令不再参与规则匹配**（>20,000 字符）：部分规则跨 `[^}]*Start-Sleep` 这类跨度匹配，
  对抗性输入会二次回溯；真实命令只有几百字符，拒绝判定是安全方向（宁可少拦）。
- 外部 `rulesFile` 的 `why` / `fast` / `alt` / `measured` 现在按字段上限裁剪后才进入 deny reason 与 notice
  （之前可以塞任意长度文本进提示）。

### 测试

- 新增 `test/corpus.test.js`：20 条必须命中的真实命令（含 `gci` / `gc` / `?` / `measure` 别名与大小写变体）、
  21 条必须保持干净的命令、8 条 allowlist 校验、10 条**复合命令判定**（跨语句/注释/引用不串味）、
  400 条随机拼接命令的不抛异常模糊测试，以及容量上限与对抗性输入的性能用例。
- 新增 `test/strip.test.js`（清洗与语句切分）与 `test/state.test.js`（计时上限、按 agent 隔离、计数累积）——
  这两个模块此前完全没有直接测试。
- 全量 **93 条**测试通过（原 56 条）。
- **真机验证 11 项**（2026-11-27 重启后，直接用自己的 `pwsh` 调用触发）：大小写、尾注释、块注释、
  语句级拦截、只拦一次、逃生口、有界循环、`-Confirm:$false`、阈值静默、耗时行、promoted 转后台
  —— 全部符合预期，明细见 `docs/08` §8。
- 真机上发现并修掉一个只有跑起来才看得见的噪音：转后台的 notice 不再附带无关的「改用 grep/glob」建议。

### 变更（内部）

- `renderDenyReason` / `renderTimingLine` / `renderSlowNotice` 入参扩展（内部 API，不属于公开契约）。
- 守则段正文由 1292 字符压缩到 852 字符 —— 原来超出 1200 预算会被从尾部裁掉，
  而尾行正是「后台 job」与「逃生口」两条关键信息。预算现在由测试锁定。

## [0.1.0] - 待发布

首个可用版本。默认 `mode: learn` —— **只测量、只提示，不拦截任何命令**。

### 新增

- 静态守则段 `guard:pwsh-efficiency`：注册在 `TOOL_PWSH` 之后（order 1011），
  内容为本机实测的「慢写法 → 快写法」对照与「会挂到超时」清单，长度受 `maxSectionChars` 约束。
- 慢命令计时：`tools/execute` 包裹 dispatch 计时（只观测，不改结果），按 `callId` 传给 `tools/post-execute`。
- **两条路反馈**：
  - 工具结果末尾追加一行 `[pwsh-guard] 48.2s`（模型无法忽略）；
  - 命中规则 / 超时 / 被拦后重试时，额外注入一条 `form: 'notice'` 的 `additionalContexts`，
    给出「慢在哪 + 换成什么写法 + 本机实测数字」。
- 规则表 `rules/rules.json`：10 条规则（`block` / `search` / `read` / `count` / `output` 五族）
  + 5 条 allowlist，支持 `rulesFile` 覆盖。
- 拦截路径（`mode: guard` / `strict`）：命中 high 规则时 `deny` 并给出替代写法，
  每会话每规则只拦一次；命令里带 `# pwsh-guard:allow` 可逃生；
  `danger-full-access` 会话与「判不出沙箱档」一律不拦。
- `npm run check:host`：读本机已装 dsh 的 `.d.ts` / `lib/index.js`，断言本插件依赖的
  5 个宿主契约仍在，用于 dsh 升级后的体检。

### 说明

- 计时口径包含沙箱升级审批的等待时间；带 `sandbox_permissions` 的调用会在 notice 里注明。
- 插件自身任何异常都走失败安全：`pre-execute` 返回 allow，`post-execute` 原样放行。
