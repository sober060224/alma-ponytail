# alma-ponytail

把 [ponytail](https://github.com/DietrichGebert/ponytail)（lazy senior dev 风格规则）移植为可独立安装的 Alma 插件：`/ponytail <lite|full|ultra|off>` 切换档位，每轮对话按当前档位把规则注入系统提示词。

社区移植，非上游官方插件。规则文本与档位配置逻辑来自 ponytail 5.4.0（MIT，© DietrichGebert）。

## 安装

Alma 桌面端 → Settings → Plugins → Install → 填入仓库地址：

```
https://github.com/sober060224/alma-ponytail
```

仓库根目录即插件根目录（`manifest.json` 在根、默认分支 `main`），无需 `npm install`——依赖已 vendor 进仓库。

如果之前装过合并版插件 `alma-ponytail-safety`，请先禁用它，否则两套规则会重复注入。

## 用法

| 输入 | 效果 |
| --- | --- |
| `/ponytail lite` / `/ponytail full` / `/ponytail ultra` | 切到对应档位（也可写 `@ponytail`、`$ponytail`、`/ponytail:ponytail`） |
| `/ponytail off`、`stop ponytail`、`normal mode` | 关闭（单独成句才生效） |
| `/ponytail`（不带参数） | 回报当前档位，不改变状态 |

- 默认档位 `full`。
- 切档命令消息会被改写成一句简短确认（如 `PONYTAIL MODE CHANGED — level: lite`），模型只看到确认语。
- 命令可出现在 Alma 自动添加的 `[Message sent-at: ...]` 头之后，插件会先剥掉该头再匹配。

## 状态与存储

- 档位与最近记录存放在插件自己的状态目录：`context.storagePath`（Alma 的 `<userData>/plugin-storage/alma-ponytail/`；宿主未提供时回退到 `~/.config/alma/ponytail/`）。
  - `mode`：当前档位（`off` 也写成文件，不会删文件——删掉会回退默认档位）
  - `last-mode-change.json`：最近一次切档
  - `last-system-inject.json`：最近一次系统提示注入（是否注入、规则长度、线程）
- **不共享** Codex/Pi 的档位（`%APPDATA%\ponytail\config.json` 等），各客户端各自独立。
- 命令面板中的 `Ponytail status`（命令 ID `alma-ponytail.status`）返回当前档位与最近注入/切档记录。

## 工作原理

- `chat.message.willSend`：解析用户消息里的 `/ponytail ...` / `stop ponytail`，写档位文件，并把 `output.content` 改成确认语。
- `chat.system.transform`：每轮请求把 `getPonytailInstructions(当前档位)` 追加到 `output.systemPrompt`。注入失败只记日志，**fail-open**，不影响回复。
- 规则文本由 vendored 的 `vendor/ponytail/hooks/ponytail-instructions.js` 从 `vendor/ponytail/skills/ponytail/SKILL.md` 按档位过滤生成；`vendor/ponytail/hooks/ponytail-config.js` 提供档位文件读写（原子写）。
- 运行时用 `context.extensionPath` 拼绝对路径加载 vendor 模块（打包器不会重写动态 require）。

## 已知边界（第一版）

- 不做子代理注入（`ponytail-subagent` 相关逻辑未移植）。
- 不支持 `review` 档（仅 `off/lite/full/ultra`）；不支持 `/ponytail default <mode>`。
- 不共享 Codex 的 `config.json` 默认档位与 `PONYTAIL_DEFAULT_MODE` 环境变量；默认档位固定为 `full`。
- Alma 的 isolated 线程不投递 `chat.message.willSend` / `chat.system.transform`，这些线程不生效。
- 若修改 `main.ts` 后 `manifest.json` 的 mtime 未变，Alma 可能命中旧的编译缓存，重装或 touch `manifest.json` 即可。

## 开发与测试

```bash
bun test                     # 单元测试（command-parser / mode-store / instructions / 插件端到端）
bun run build                # 与 Alma 相同的打包参数：bun build main.ts --target node --format esm --external electron --external zod
```

CI（`.github/workflows/ci.yml`）在 push/PR 时跑 `bun test` + `bun build`。

目录结构：

```
manifest.json            插件清单（id alma-ponytail，version 0.1.0，main main.ts）
main.ts                  activate：注册 hooks 与 status 命令
src/command-parser.ts    剥 sent-at 头 + 解析 /ponytail 命令
src/mode-store.ts        档位读写（off 落盘、默认 full）
src/prompt-injector.ts   按档位生成注入文本（fail-open）
src/status.ts            status 命令输出
vendor/ponytail/         上游 ponytail 5.4.0：hooks/ponytail-config.js、hooks/ponytail-instructions.js、skills/ponytail/SKILL.md、LICENSE
tests/                   bun test 用例
```

## 许可

MIT。上游 ponytail 版权归 DietrichGebert，详见 `LICENSE` 与 `vendor/ponytail/LICENSE`。
