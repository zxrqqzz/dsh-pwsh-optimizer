# dsh-pwsh-optimizer

> 中文 | [English](README.en.md)

> 让 AI 写出来的 PowerShell **变快**：拦住会挂死或必然慢的写法，并把每条命令的耗时直接怼到模型面前。

DSH（DeepSeek Harness）插件，适用于 Windows。默认**只提示、不拦截**，一条命令都不会挡。

## 它解决什么

模型写 PowerShell 时有两个它看不见的坑：

1. **成功命令没有耗时反馈。** 一条跑了 3 分钟的命令和一条 3 毫秒的命令，到模型眼里长得一模一样。
   它没有"我刚烧了多久"的信号，自然没有优化动机。
2. **有些写法必然慢或必然挂。** `Get-ChildItem -Recurse` 会把每个文件对象化；
   `Get-Content -Wait` 永不返回，只能等 120 秒超时后被杀。

这个插件补上这两件事：慢的命令把耗时亮出来，坏的写法在跑之前就拦下来说清楚。

## 装上之后长这样

**拦住一条会白等 2 分钟的命令：**

```
Error: [pwsh-guard] 这不是命令失败，是效率建议。
这条会慢：递归枚举会把每个文件对象化，代价是 O(文件数)。本机 12,357 个 .js 实测 2,693ms；
真实仓库带 node_modules 时是几十秒到几分钟。
换成：[System.IO.Directory]::EnumerateFiles($p,'*.js','AllDirectories')；找文件更该用 glob 工具
或者：-Filter *.ext / -Depth N 先把规模压下来
（本会话这类写法只会被拦这一次；确有必要原样执行，请在命令里加注释 `# pwsh-guard:allow` 后重发）
```

**跑慢了的命令，结果尾部多一行（模型躲不掉）：**

```
[pwsh-guard] 实测耗时 5.1s（超过 5.0s 阈值）。
```

**同时收到一条带替代写法的提示：**

```
[pwsh-guard] 上一条命令实测 5.1s。
慢在：递归枚举把每个文件对象化…
更快：[System.IO.Directory]::EnumerateFiles($p,'*.js','AllDirectories')
或者：-Filter *.ext 先把规模压下来
```

同一棵树、同一份结果，实测 **5,100ms → 1,131ms**（4.5 倍）。

## 安装

需要 DSH（`dsh` 在 PATH 上）与 pnpm。

```powershell
# 从 npm（推荐，一行装好）
dsh plugin --profile web add dsh-pwsh-optimizer

# 或者直接从 GitHub 源码装
dsh plugin --profile web add github:zxrqqzz/dsh-pwsh-optimizer
```

装完**重启 dsh**，然后新开一个会话验证：

- 系统提示里出现 `## PowerShell 效率`
- 发一条 `Start-Sleep -Seconds 6`，结果末尾出现 `[pwsh-guard] 实测耗时 6.x s`

> 默认 `mode: learn`，只测量与提示。要真正拦截，在 profile 的 `cordis.patch.yml` 里把
> `mode` 改成 `guard`（改完热重载，不用重启）。

## 配置

```yaml
- id: pwsh-guard
  config:
    mode: guard        # learn（默认，只提示）| guard（拦 high）| strict（连 medium 也拦）
    slowMs: 5000       # 超过多少毫秒算慢
```

| 键 | 默认 | 作用 |
|---|---|---|
| `mode` | `learn` | `learn` 只提示；`guard` 拦 high；`strict` 连 medium 也拦 |
| `slowMs` | `5000` | 慢命令阈值 |
| `tools` | `["pwsh"]` | 监视哪些工具 |
| `denyOncePerSession` | `true` | 同一规则本会话只拦一次 |
| `silentFamilies` | `[]` | 整族关掉（如 `[output]`） |
| `rulesFile` | `null` | 换成你自己的规则 JSON |
| `appendTiming` / `slowNotice` | `true` | 分别开关两条反馈通道 |
| `predictiveAfter` / `predictiveMinMs` | `3` / `10000` | 同规则反复拖慢后改用"预测"语气 |
| `liftDenyOnceAfter` | `0` | >0 时重复到该次数就收回"只拦一次"的宽限 |

**逃生口**：命令里带注释 `# pwsh-guard:allow` 即不拦、不提示、不计时。

```powershell
Get-ChildItem C:\data -Recurse   # pwsh-guard:allow
```

## 它不会做什么

- **不改写你的命令。** 只会 deny + 说明，换不换写法由模型自己决定。
- **不做 token 压缩。** 那是 `dsh-pwsh-rtk-rewrite` 那类插件的活，与本插件正交。
- **不落盘、不跨会话学习、不做统计。** 会话结束状态即丢弃。
- **不接管审批、不提升权限、不替代沙箱。**
- **不拦"本来就慢但必须跑"的命令**（编译、安装、测试），只拦**写法**导致的慢。

## 安全性

插件只做一件事：返回 `allow` 或 `deny`。它不改参数、不碰沙箱、不申请权限，
`danger-full-access` 会话完全不插手；自身任何异常都降级为放行，绝不阻断命令。

规则表是纯数据，被替换最坏结果是"多拦几条命令"（可用性），**不可能导致提权或执行**。
给模型的建议也都是只读操作（枚举、搜索、读尾部），没有一条是删除或绕过审批。

真正的权限边界在 `dsh-pwsh-sandbox`。本插件是效率层，帮不上安全，也不削弱安全。

## 它是怎么判断的

- **逐语句判定**：先剥离注释、字符串、here-string，再按 `;` / 换行切分（括号里的 `;` 不切）。
  所以 `# 别用 -Recurse` 不会误拦，`gci -Recurse; gci -Filter *.js` 也不会被第二段放过。
- **大小写不敏感**：`-filter` 与 `-Filter` 等价，和 PowerShell 本身一致。
- **超时转后台单独识别**：宿主默认把超时命令转成后台 job，插件会提示"用 job_output 收"，
  而不是把超时等待说成命令耗时。
- 完整判定流程见 [`docs/09-策略流程图.md`](docs/09-策略流程图.md)，
  性能数字与宿主契约的来源见 [`docs/02-实测依据.md`](docs/02-实测依据.md)。

## 兼容性

| 项 | 说明 |
|---|---|
| 平台 | Windows（依赖 dsh 的 `pwsh` 工具） |
| 验证环境 | DSH 0.2.1-rc.2 + Windows PowerShell 5.1 |
| 版本策略 | **不写 `engines.dsh`**（放行型），任何 dsh 版本都能加载；升级后用 `npm run check:host` 体检 5 个宿主契约 |
| 平台差异 | 规则在 pwsh 7 上同样适用，但 README 里的性能数字来自 PowerShell 5.1 |

## 开发

```powershell
npm test              # 93 条，零依赖，node:test
npm run check:host    # 断言本机 dsh 的 5 个宿主契约还在（升级后先跑这个）
```

维护者视角的机制与边界说明（通道分工、失败安全逐条清单、配置全表）见 [`docs/10-开发者说明.md`](docs/10-开发者说明.md)。

<details>
<summary>目录结构与文档索引</summary>

```
lib/            index.js（装配 + 3 个 hook）、strip.js（语义清洗与语句切分）、
                rules.js、notice.js、state.js、probe.js、compat.js、message.js、section.js
rules/rules.json  10 条规则 + 5 条 allowlist，每条自带 samples.hit/miss（测试即回归）
prompt/         守则段正文（唯一真源，852 字符 / 预算 1200）
scripts/        check-host.mjs
test/           93 条测试
docs/ 02 实测依据 / 07 版本约定（SemVer） / 08 测试策略 /
       09 策略流程图（Mermaid） / 10 开发者说明
AGENTS.md       给 agent 的必读约定（提交说明格式、改动后必跑、不变量）
```

改规则必须同步改 `samples`，否则测试会红；发版请对照 `docs/07`。

</details>

## 收录授权

This project authorizes [DSH Plugin](https://dsh-plugin.org/) to list this repository and display its plugin information.

本项目授权 [DSH Plugin](https://dsh-plugin.org/) 收录本仓库并展示插件信息。

## License

MIT
