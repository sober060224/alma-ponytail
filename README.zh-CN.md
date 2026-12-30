# alma-ponytail

**把 Ponytail（偷懒资深开发模式）移植到 Alma。** 按 thread 隔离档位、可配置默认档、七个 skill 自动同步、子代理规则注入。

[English →](./README.md)

> **社区移植，非官方。** 本插件把 Dietrich Gebert（v5.4.0）的 [ponytail](https://github.com/DietrichGebert/ponytail) 移植到 [Alma](https://alma.app) 插件 API，与上游作者无关。

[![CI](https://github.com/sober060224/alma-ponytail/actions/workflows/ci.yml/badge.svg)](https://github.com/sober060224/alma-ponytail/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/sober060224/alma-ponytail)](https://github.com/sober060224/alma-ponytail/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
![Alma](https://img.shields.io/badge/Alma-%3E%3D0.1.0-blue)

## 功能

- 🎚️ **四档位** — `off`、`lite`、`full`、`ultra`，每轮请求把规则注入系统提示。
- 🧵 **按 thread 隔离** — 每个会话 thread 各自记录档位。
- ⚙️ **可配置默认档** — 新 thread 继承默认档（`/ponytail default <mode>`）。
- 🛠️ **同步七个 skill** — 主 skill `ponytail` 加 `ponytail-audit`、`-debt`、`-gain`、`-help`、`-review`、`-task-to-pr`，激活时复制到 Alma 个人 skills 目录（只覆盖带管理标记的目录，绝不覆盖你自己的同名目录）。
- 🔤 **Skill 别名** — `/ponytail-review`、`/ponytail-audit` 等会指示模型调用对应 skill。
- 🤖 **覆盖子代理** — 把当前 thread 规则追加进 `Task` 子代理的 prompt。
- 📊 **状态栏** — 显示最后活跃 thread 的有效档，切换 thread 时自动刷新；每次切档弹一条提示。

## 演示

```
你：/ponytail ultra
Alma: PONYTAIL MODE CHANGED — level: ultra

你：/ponytail status
Alma: Ponytail status — current thread level: ultra | default level: full (source: fallback)

你：/ponytail default lite
Alma: PONYTAIL DEFAULT MODE SAVED — default: lite

你：/ponytail
Alma: Ponytail status — current thread level: ultra | default level: lite (source: config)

你：/ponytail-review src/auth.ts
Alma: Use the Skill tool to invoke the "ponytail-review" skill immediately and follow its instructions.
      User-supplied arguments (pass them to the skill verbatim):
      src/auth.ts

你：<ponytail> lite
Alma: PONYTAIL MODE CHANGED — level: lite
```

## 安装

三种方式任选其一。

**方式 A — Alma 桌面端。** 打开 **Settings → Plugins → Install**，粘贴 GitHub URL 并确认：

```
https://github.com/sober060224/alma-ponytail
```

**方式 B — HTTP API**（Alma 服务端默认端口 `23001`，安装字段是 `sourcePath`）：

```bash
curl -sS -X POST http://127.0.0.1:23001/api/plugins \
  -H "Content-Type: application/json" \
  -d '{"sourcePath":"https://github.com/sober060224/alma-ponytail","source":"global"}'
```

**方式 C — 本地克隆。** 克隆仓库后用本地绝对路径安装：

```bash
git clone https://github.com/sober060224/alma-ponytail.git
curl -sS -X POST http://127.0.0.1:23001/api/plugins \
  -H "Content-Type: application/json" \
  -d '{"sourcePath":"/absolute/path/to/alma-ponytail","source":"global"}'
```

安装后如插件未启用，请在设置里启用。

> 安装器拉取 `main` 分支，要求 `manifest.json` 在仓库根；不会执行 `npm install`，运行期依赖全部 vendor 进仓库。

## 使用

| 命令 | 作用 |
| --- | --- |
| `/ponytail lite` / `full` / `ultra` / `off` | 设置当前 thread 档位 |
| `/ponytail status` | 报告当前档位与默认档 |
| `/ponytail default <off\|lite\|full\|ultra>` | 只改全局默认档，不改本对话覆盖 |
| `/ponytail reset` | 删除本对话覆盖，重新跟随全局默认（幂等） |
| `/ponytail`（无参） | 当前非 off 时只报告状态；当前为 off 时切回默认档（默认档是 off 则切 full） |
| `stop ponytail` / `normal mode` | 关闭当前 thread 的 ponytail |

标签语法（同样的命令也可以写成以 `<ponytail>` 标签开头的消息）：

| 标签写法 | 作用 |
| --- | --- |
| `<ponytail> ultra` / `lite` / `full` / `off` | 设置当前 thread 档位 |
| `<ponytail>status</ponytail>` | 报告当前档位与默认档 |
| `<ponytail> default <off\|lite\|full\|ultra>` | 设置默认档 |
| `<ponytail>`（裸标签） | 等同不带参数的 `/ponytail` |

结束标签 `</ponytail>` 可省略；只有匹配的 `</ponytail>` 才结束块，多余或不匹配的结束标签片段会从参数里剥掉。Skill 别名只支持斜杠写法，`<ponytail-review>` 这类标签写法不会被识别。

Skill 别名（模型调用同名 skill，附加参数原样传入）：

| 别名 | Skill |
| --- | --- |
| `/ponytail-review` | `ponytail-review` |
| `/ponytail-audit` | `ponytail-audit` |
| `/ponytail-debt` | `ponytail-debt` |
| `/ponytail-gain` | `ponytail-gain` |
| `/ponytail-help` | `ponytail-help` |
| `/ponytail-task-to-pr` | `ponytail-task-to-pr` |

`status` 命令（命令 id `alma-ponytail.status`）返回 JSON：当前档位、默认档、默认档来源、配置文件路径、最近注入与最近切档。

## 配置

**默认档优先级**（从高到低）：

1. 环境变量 `PONYTAIL_DEFAULT_MODE`
2. 本插件自己的 `config.json` —— 由 `/ponytail default <mode>` 或 Alma 扩展设置里的 **Ponytail → defaultMode** 写入
3. `full`

`config.json` 的 `defaultMode` 是唯一事实源：启动时单向同步到 Alma 设置项（绝不反向覆盖 config），只有用户在设置界面手动修改才回写 config。`/ponytail default <mode>` 原子写入 `config.json` 并尽力同步 Alma 设置项，不写旧版 `mode` 文件。旧版全局 `mode` 不再参与运行期判定，仅在 `config.json` 无 `defaultMode` 时迁移一次。某 thread 的有效档优先级：本对话覆盖（`threads/<tid>.mode`）> 环境变量 `PONYTAIL_DEFAULT_MODE` > `config.json` `defaultMode` > `full`。

状态目录：插件存储目录（`context.storagePath`，通常是 `%APPDATA%\alma\plugin-storage\alma-ponytail`）：

- `config.json` — `{ "defaultMode": "<mode>" }`，以及可选的 `"hideStatus"` / `"quietStartup"` 布尔键
- `threads/<threadId>.mode` — 每个 thread 的档位
- `mode` — 旧版单文件，`/ponytail default` 从不写入，只在一次性迁移时读取一次

环境变量与 `config.json` 开关（环境变量一旦设置即优先于同名 `config.json` 键）：

| 环境变量 / `config.json` 键 | 默认 | 作用 |
| --- | --- | --- |
| `PONYTAIL_HIDE_STATUS` / `"hideStatus"` | `false` | 清空状态栏文本（tooltip 仍显示档位并标注 `hidden by setting`），规则照常注入 |
| `PONYTAIL_QUIET_STARTUP` / `"quietStartup"` | `false` | 静默后台提示（非命令触发、非错误级），如技能被跳过的警告；命令回复不受影响 |
| `PONYTAIL_MAP` | `1` | 设为 `0` 关闭注入规则附带的代码库地图 |
| `PONYTAIL_MAP_CHARS` | `2000` | 代码库地图字符预算；非法或非正值回落为 `2000` |
| `PONYTAIL_SUBAGENT_MATCHER` | （无） | 大小写不敏感正则，仅当 `Task` 的 `subagent_type` 或 `agent_id` 匹配时才追加规则（正则非法或超过 200 字符则不筛选） |

布尔型环境变量把 `0`、`false`、`no` 和空串视为假，其余视为真。`/ponytail band ...` 在 Alma 上不支持：会被拒绝并提示，不改任何档位或设置。`/ponytail review` 同样被拒绝，并指向 `/ponytail-review` skill 别名。

本插件**不读** Codex/Pi 的 `%APPDATA%\ponytail`，在 Alma 里切档不会影响其他工具。

## 已知限制

- **切档指令仍会过一轮模型**：Alma 的 `chat.message.willSend` 不支持取消本轮，`/ponytail …` 被改写成简短确认后由模型回复，不是宿主即时处理。
- **isolated 线程不投递 chat hook**：isolated thread 收不到 `chat.system.transform` / `chat.message.willSend`。
- **slash 命令非宿主原生**：Alma 没有插件原生 slash 命令注册表，这些只是被插件识别的普通消息。
- **子代理靠 Task 注入而非 system transform**：实测 Task 子代理收不到插件 `chat.system.transform`，故插件把当前 thread 规则追加到 `Task` 工具的 `prompt`（已含 `PONYTAIL MODE ACTIVE` 时不重复）。
- **状态栏/提示依赖 Alma 版本与权限**：`createStatusBarItem` / `showNotification` 不可用或 `notifications` 权限未授予时静默跳过，不影响核心功能。

## 开发

```bash
bun test                 # 单元测试
bun build main.ts --target node --format esm --external electron --external zod --outfile dist/main.mjs
```

CI（`.github/workflows/ci.yml`）在每次 push / PR 上运行两者。

## 致谢与许可

- 上游 ponytail © 2026 Dietrich Gebert — <https://github.com/DietrichGebert/ponytail>，MIT。
- 由 sober060224 移植到 Alma，社区移植。

MIT License，见 [LICENSE](./LICENSE)；上游许可保留在 [`vendor/ponytail/LICENSE`](./vendor/ponytail/LICENSE)。
