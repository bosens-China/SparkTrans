# SparkTrans 产品需求

## 产品定位

SparkTrans 是以纯前端 Chrome 浏览器扩展为核心的网页翻译与 AI 问答工具，默认无需任何服务端即可使用用户配置的 OpenAI 兼容接口进行一键原地翻译、Markdown 沉浸阅读或网页 AI 聊天；同时提供可选的本机伴侣 CLI（`sparktrans-bridge`），供希望使用 ChatGPT 订阅套餐（Plus / Pro）额度的用户合规完成一键登录。

## 产品模块

- [翻译与内容提取](./prd/translation-and-extraction.md)：网页文本翻译和还原、代码块处理、正文 Markdown 转换及沉浸阅读层。
- [网页 AI 聊天](./prd/ai-chat.md)：网页悬浮入口与右侧抽屉、按 URL 层级管理对话、独立 100 MB 本地存储、双 DOM 探测工具及共用 Markdown 渲染。
- [后台任务、缓存与本地存储](./prd/tasks-cache-and-storage.md)：异步任务、刷新续接、内容指纹、缓存复用和本地存储。
- [模型配置、用量统计与界面](./prd/settings-usage-and-ui.md)：供应商配置与必填上下文、可选本地助手与 ChatGPT 一键登录、翻译与聊天提示词、翻译/沉浸阅读/AI 聊天设置、用量统计及桌面工作台式界面。

## 全局行为与隐私

- 浏览器扩展 100% 独立运行（可直接上架 Chrome 应用商店）。设置、供应商配置、翻译缓存、AI 聊天记录与用量统计全部保存在浏览器本地（`chrome.storage.local` 与扩展域 `IndexedDB`），不迁移到后端，避免双账本冲突。
- 提供浏览器弹窗和网页右键菜单，均可触发「一键翻译」「沉浸阅读」与「AI 聊天」；右键菜单同时提供「提取 Markdown」（直接提取网页正文并复制到剪贴板，无需配置模型供应商）。已配置有效供应商时在普通网页提供可拖拽、可按域名或全局关闭的轻量悬浮 AI 图标。选区不改变翻译处理范围。
- 一键翻译处理网页 `body` 中符合条件的可见文本，仅修改对应文本节点，允许还原，并在当前路由内自动监听与补翻后续动态显示的新增内容（可随时通过弹窗或状态条「停止补翻 / 继续补翻」，路由变化自动停止）；沉浸阅读提取正文为 Markdown 后由模型流式输出译文 Markdown 并安全渲染。
- 翻译任务在扩展本地后台工作线程执行，网页刷新或关闭标签页不会自动取消；浏览器关闭后不要求恢复未完成任务。只有全部内容完成才将任务标记完成。
- 已完成译文保存在本地：一键翻译按页面维度单条存储并持续合并同页动态译文；沉浸阅读按正文内容与展开后的提示词复用缓存。两种模式独立缓存，支持按模式一键清空和强制重新翻译。
- 我们不收集用户数据。普通模式下的 API Key 保存在浏览器本地并直接发往所选 API 端点；启用可选本地助手时，ChatGPT OAuth 令牌仅保存在本机 `0600` 权限文件中，绝不写入浏览器存储或日志。用量在本地按天及模型统计，不统计费用。
- 用户可分别配置翻译提示词（供一键翻译与沉浸阅读共用）与 AI 聊天专属提示词，均通过 `<user>...</user>` XML 标签安全注入各自中文内置系统提示词，不破坏内部协议。

## 技术与运行边界

- 采用 pnpm workspace Monorepo：`packages/extension`（`@sparktrans/extension`）、`packages/shared`（`@sparktrans/shared`）与 `packages/bridge`（`sparktrans-bridge`，独立可发布的 npm CLI 包，打包时内联 `@sparktrans/shared`）。
- 扩展端：Chrome Manifest V3，WXT、TypeScript、React（启用 React Compiler）、Tailwind CSS（`@radix-ui/react-slot`、`class-variance-authority`）；使用 `@ag-ui/core`（AI 聊天 AG-UI 1.0 事件流）、`@langchain/core`、`@langchain/openai`、`Zod`、`hono/client`（`hc` 类型安全调用本地助手）、`@tanstack/react-query`、`@mdream/js`、`DOMPurify`、`highlight.js`（官方 GitHub 亮/暗配色）、`github-markdown-css` 和 `marked`。Service Worker 负责消息与入口；隐藏页面（Offscreen）托管独立 Worker 调度翻译与流式聊天及工具调用。
- 可选本地助手（`sparktrans-bridge`）：基于 Hono 与 `@hono/node-server`，严格绑定 `127.0.0.1`（默认端口 `17455`），拦截非浏览器扩展与非本机 `Origin` 请求（HTTP 403）。实现 OpenAI Sign in with ChatGPT（开源套餐共享）动态注册 OAuth、PKCE、JWKS 校验、串行化 Refresh Token 轮换、退出远端吊销、Responses API（`store: false`、`stream: true`，含 `tools`/`tool_calls` 与思考摘要 `reasoning_content` 双向转发）到 `/v1/chat/completions` 的兼容转发、实时模型目录（`@opencode-ai/models` + `models.dev`）及 OpenAPI / Swagger 文档。
- 工程规范：仓库根目录统一配置只读 `ESLint` 检查、`Prettier` 格式化、`.gitattributes` 与跨平台 `simple-git-hooks` + `lint-staged` 提交前格式化钩子。
- 页面内容按需处理；阅读层与提示使用 Shadow DOM 隔离，渲染 Markdown 时进行 XSS 消毒。界面纯中文，外观随系统深浅色自动切换。
- 代码块中的自然语言可按开关配置翻译（仅管一键翻译，沉浸阅读始终包含代码块），信任 LLM 结合上下文自行决定注释、字符串与自然语言指令的翻译与保留，不做本地代码语法结构检查；插件仅校验 JSONL 格式与标签 ID 映射，字符串变化可能影响示例程序的行为。

## 非目标

- 不建设公网托管后台服务，不提供账号系统、云端同步、多人共享缓存或统一代付。
- 不强制要求用户安装或运行本地助手；未启动本地助手时扩展所有原有功能不受影响。
- 不提供划词翻译、选区提取、数据备份或费用统计。
- 不自动检测源语言与目标语言是否相同；不支持 PDF、图片 OCR、电子书或视频字幕翻译。
- 动态内容监听仅作用于一键翻译的当前路由生命周期，不作用于沉浸阅读或提取 Markdown，刷新后不自动恢复监听；不针对移动端浏览器适配。

开发与使用说明见 [README](../README.md)。
