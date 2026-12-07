# SparkTrans

SparkTrans 是一款基于 WXT 和 React 的 Chrome 扩展，可以原地翻译网页，或在独立阅读层中以 Markdown 形式进行沉浸阅读。扩展本身纯前端独立运行、无需部署公网服务端；同时提供可选的本机伴侣 CLI（`sparktrans-bridge`），支持合规接入 OpenAI「Sign in with ChatGPT」使用个人 ChatGPT 套餐（Plus / Pro）额度。

## 仓库结构（pnpm Monorepo）

- `packages/extension`（`@sparktrans/extension`）：Chrome MV3 浏览器扩展
- `packages/bridge`（`sparktrans-bridge`）：可选本机 Hono 伴侣 CLI，提供 ChatGPT 一键登录、Responses API 兼容转发与实时模型目录
- `packages/shared`（`@sparktrans/shared`）：前后端共享 Zod Schema、常量与模型目录解析器

## 开发与安装

需要 Node.js 22.12 或更高版本、pnpm 和 Chrome 116 或更高版本。

```bash
pnpm install
pnpm dev          # 启动浏览器扩展开发模式
pnpm dev:bridge   # 可选：启动本机 Hono 助手（默认 127.0.0.1:17455）
```

常用检查、构建与测试命令：

```bash
pnpm lint          # ESLint 代码检查（只读）
pnpm format        # Prettier 格式化
pnpm format:check  # Prettier 格式校验（只读）
pnpm compile       # 全仓库 TypeScript 类型检查
pnpm test          # 全仓库单元测试（bridge + extension）
pnpm build         # 全仓库构建（shared + bridge + extension）
```

如需运行使用模拟模型的 Chromium 端到端检查，先准备 Chromium / Chrome for Testing，然后运行 `CHROME_PATH="/path/to/chromium" pnpm test:browser`（以及 `test:browser:ui`、`test:browser:lifecycle`）。

在 Chrome 打开 `chrome://extensions`，开启开发者模式，选择「加载已解压的扩展程序」，选择 `packages/extension/.output/chrome-mv3` 目录。

## 使用

1. **纯前端模式（默认）**：打开扩展设置（工作台），进入「供应商」页面选择服务商并填写 API Key、模型 ID 与**上下文长度（Token）**；也可以填写自定义 OpenAI 兼容接口，本地模型可不填 API Key。
2. **可选 ChatGPT 套餐一键登录**：在终端启动本机助手（发布后运行 `npx sparktrans-bridge`，本地开发运行 `pnpm dev:bridge`），在「供应商」页输入终端显示的 8 位数字配对码，点击「配对并连接」。首次使用时，再点击「使用 ChatGPT 继续」完成登录并选择模型。详细选项见 [packages/bridge/README.md](packages/bridge/README.md)。
3. 在普通网页中通过扩展弹窗或右键菜单使用「一键翻译」或「沉浸阅读」；右键菜单还支持「提取 Markdown」（无需配置模型即可直接提取正文并复制到剪贴板）。一键翻译在当前路由内会自动监听并补翻交互、展开或滚动显现的新内容，路由变化自动停止，并可在弹窗或状态条随时点击「停止补翻 / 继续补翻」；再次点击一键翻译可还原原文，弹窗与全屏 Markdown 阅读层均支持「重新翻译」。
4. **网页 AI 聊天**：配置供应商后，普通网页边缘会出现可拖拽吸边、可按域名或全局隐藏的悬浮 AI 图标（也可随时从弹窗或右键菜单打开）。打开后以左右无缝分栏形式展开（左侧网页自适应、右侧固定宽度工作区并默认展开当前域名按时间倒序的历史侧边栏），对话保存在扩展域本地 IndexedDB（独立 100 MB 上限），默认自动注入清理后的正文 Markdown，并支持两步式只读 DOM 探测工具（`get_dom_tree` 与 `get_dom_html`，同时兼容本地助手 ChatGPT 套餐转发）。
5. 在「提示词」页面可分别配置翻译提示词与 AI 聊天专属提示词；在「翻译」「沉浸阅读」「AI 聊天」页面可分别调整各项开关、隐藏域名列表并管理本地缓存与聊天记录。

翻译任务在扩展后台工作线程运行。刷新或关闭网页后，再次翻译相同内容可继续已有任务；关闭整个浏览器后不恢复未完成任务。完成的结果保存在本地 IndexedDB（默认按最多 500 条 / 100 MB LRU 自动淘汰）：一键翻译按页面维度单条存储并增量合并同页动态译文，沉浸阅读按正文内容与提示词复用。

单次请求上下文预算基于所选供应商的 `contextLength / 2` 动态估算，并非精确 Token 计数；整篇内容不超过预算时不切分以保留完整上下文，超出时按广度均分并发请求，过长且不能自然切分的单个段落会提示失败。

代码块默认随正文一并交给模型翻译其中的自然语言部分（如注释、字符串与自然语言指令），信任模型自行保留语法与标识符，不在本地做代码结构拦截。也可以在「翻译」设置中关闭一键翻译时的代码块翻译。

## 隐私与模型目录

- 我们不收集用户数据。普通模式下的 API Key、配置、翻译缓存与用量保存在浏览器本地，翻译请求直接发送到所选 API 端点。
- 使用可选本机助手时，`sparktrans-bridge` 仅监听 `127.0.0.1` 并拦截非浏览器扩展来源请求；ChatGPT OAuth 凭证仅保存在本机 `0600` 权限文件中，不会写入浏览器存储或日志。
- 内置模型信息基于 models.dev 快照，可通过 `pnpm update:catalog` 更新；扩展支持每日自动拉取远端最新目录（连接本地助手时优先通过助手同步）。本项目采用 [MIT 许可证](LICENSE)。

产品需求参见 [文档索引](docs/index.md)。
