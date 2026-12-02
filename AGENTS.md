# AGENTS.md — 本仓库的 agent 必读约定

`dsh-pwsh-optimizer`：DSH 插件，让 agent 写的 PowerShell 更快
（静态守则段 + 慢命令计时反馈 + 执行前拦截 + 会话内自适应）。
零依赖 ESM 单包；宿主契约靠 `npm run check:host` 体检。

---

## 1. 硬规则：每次改代码后必须给 git 提交说明

**改完代码就要在回复里给出提交说明，不需要用户催。** 格式固定：

```
<type>(<scope>): <一句中文概括，说清改了什么 / 为什么>

- <动词开头的一条改动，带具体文件、行为、数字>
- ...
- 测试：<多少条通过>；<真机验证了什么>
- 版本：vX.Y.Z
```

- `type`：`feat` 新增能力 / `fix` 修缺陷 / `test` 只动测试 / `docs` 只动文档 /
  `refactor` 不改行为 / `perf` / `chore`。跨类时取"用户能感知的那一类"。
- `scope`：本仓库固定 `guard`。
- 每条 bullet 必须是**可核对的事实**：改了哪个文件、哪条规则、什么行为从 A 变成 B、实测多少。
  禁止"优化了性能""改进了健壮性"这类无法核对的句子。
- 动到规则表时，点名规则 id 与新旧行为。
- 动到测试时，写明条数变化（如 `56 → 93`）。

### 版本号由 agent 维护（用户不手改）

- 版本有三个落点，**永远由 agent 同步**：`package.json` 的 `version`（唯一源头）、
  `CHANGELOG.md` 顶部段落、git tag `vX.Y.Z`。用户只按提交说明里的版本号在 GitHub 建 release。
- 改**代码/行为/配置**就 bump：修缺陷 = PATCH，新增能力 = MINOR，破坏性 = MAJOR（判定见 `docs/07`）；
  纯文档提交不 bump。
- 提交说明**最后一行必须**是 `- 版本：vX.Y.Z`，写当前 `package.json` 的版本。

### 长度上限（用户明确要求过：太长）

- 标题：一行，**≤ 40 汉字**，只写"改了什么"。
- bullet：**≤ 5 条**，每条 **≤ 60 汉字**，一行说完。
- 不写子 bullet、不写"详见…"、不在提交说明里复述 CHANGELOG 已有的细节。
- 细节留在 `CHANGELOG.md` 和代码注释里；提交说明只做索引。

### 回复正文也要短

- 默认 **3–5 句**，不列表格、不列清单，除非用户要对比数据或选项。
- 不重复用户已知的结论，不复述刚才做过的事。
- 要展开时先问一句，不要先写一屏再等反馈。

---

## 2. 改动后必跑

| 改了什么 | 必须跑 |
|---|---|
| 任何 `lib/*.js` | `npm test` |
| `rules/rules.json` | `npm test`（**必须同步改 `samples.hit/miss`**） |
| 动到宿主契约 | `npm run check:host` |
| 发版前 | 两项都跑 + `npm pack` 核对产物含 `lib/ rules/ prompt/ types/ cordis.patch.yml` |

> 沙箱提示：本会话默认**拒绝执行 `node.exe`**。跑测试需要一次
> `sandbox_permissions: danger-full-access` 的放行（会弹审批），或请用户在外部终端执行。

---

## 3. 不变量（改代码不得破坏）

1. **失败安全**：插件自身任何异常都只能降级为 allow，绝不阻断命令。
2. **只做减法**：宁可少教一次，不可多拦一次；判不出沙箱档时降级为只提示。
3. **不落盘**：会话内状态（`WeakMap<agent>`），不写 `~/.dsh`、不跨会话、不做统计。
4. **`danger-full-access` 会话不拦不改**。
5. **规则跑在语句上**：先 `lib/strip.js` 剥离注释/字符串/here-string，再按顶层语句判定；
   正则大小写不敏感（PowerShell 语义）。
6. **守则段静态**：`AssembleContext` 拿不到 agent；正文唯一真源是
   `prompt/section-pwsh-optimizer.md`（预算 1200 字符，测试锁死）。
7. **计时只观测**：`tools/execute` 不得改动结果；带 `sandbox_permissions` 的调用不测量。

---

## 4. 常见改动的连带动作

- 增删规则 / 改 severity → 同步 `samples`，跑测试；按 `docs/07` 判 SemVer（新增或升危 = MINOR）。
- 改措辞 → 跑测试；影响拦截或提示文案时，看一眼真机效果（`docs/08` §4）。
- 新增配置键 → 必须带默认值且默认行为不变（MINOR），同步 README 配置块与 `types/dsh.d.ts`。
- 升级 dsh → 先 `npm run check:host`，再走 `docs/08` §3 的真机清单。
- 改包名 / 移动包目录 → 同步 profile 里 patch 行的 `name`（否则覆盖**静默失效**、退回默认 `learn`），
  以及 README 的安装命令。

---

## 5. 文档地图

| 文档 | 什么时候读 |
|---|---|
| `docs/02-实测依据.md` | 要引用性能数字或宿主契约（每条带来源） |
| `docs/10-开发者说明.md` | 改拦截/反馈语义、失败安全时 |
| `docs/07-版本约定.md` | 发版、改配置键、改规则 severity 前 |
| `docs/08-测试策略.md` | 加测试、判断"该自动测还是人验"时 |
| `CHANGELOG.md` | 每次发版前 |
