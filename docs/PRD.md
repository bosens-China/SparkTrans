# SparkTrans 产品需求

## 产品定位

SparkTrans 是以纯前端 Chrome 浏览器扩展为核心的网页翻译工具，默认无需任何服务端即可使用用户配置的 OpenAI 兼容接口进行一键原地翻译或 Markdown 沉浸阅读；同时提供可选的本机伴侣 CLI（`sparktrans-bridge`），供希望使用 ChatGPT 订阅套餐（Plus / Pro）额度的用户合规完成一键登录。

## 产品模块

- [翻译与内容提取](./prd/translation-and-extraction.md)：网页文本翻译和还原、代码块处理、正文 Markdown 转换及沉浸阅读层。
- [后台任务、缓存与本地存储](./prd/tasks-cache-and-storage.md)：异步任务、刷新续接、内容指纹、缓存复用和本地存储。
- [模型配置、用量统计与界面](./prd/settings-usage-and-ui.md)：供应商配置与必填上下文、可选本地助手与 ChatGPT 一键登录、共享提示词、翻译与沉浸阅读设置、用量统计及桌面工作台式界面。

## 全局行为与隐私

- 浏览器扩展 100% 独立运行（可直接上架 Chrome 应用商店）。设置、供应商配置、翻译缓存与用量统计全部保存在浏览器本地（`chrome.storage.local` 与 IndexedDB），不迁移到后端，避免双账本冲突。
- 提供浏览器弹窗和网页右键菜单，均可触发「一键翻译」和「沉浸阅读」；右键菜单同时提供「提取 Markdown」（直接提取网页正文并复制到剪贴板，无需配置模型供应商）。选区不改变处理范围。
- 一键翻译处理网页 `body` 中符合条件的可见文本，仅修改对应文本节点，允许还原，并在当前路由内自动监听与补翻后续动态显示的新增内容（可随时通过弹窗或状态条「停止补翻 / 继续补翻」，路由变化自动停止）；沉浸阅读提取正文为 Markdown 后由模型流式输出译文 Markdown 并安全渲染。
- 翻译任务在扩展本地后台工作线程执行，网页刷新或关闭标签页不会自动取消；浏览器关闭后不要求恢复未完成任务。只有全部内容完成才将任务标记完成。
- 已完成译文保存在本地：一键翻译按页面维度单条存储并持续合并同页动态译文；沉浸阅读按正文内容与展开后的提示词复用缓存。两种模式独立缓存，支持按模式一键清空和强制重新翻译。
- 我们不收集用户数据。普通模式下的 API Key 保存在浏览器本地并直接发往所选 API 端点；启用可选本地助手时，ChatGPT OAuth 令牌仅保存在本机 `0600` 权限文件中，绝不写入浏览器存储或日志。用量在本地按天及模型统计，不统计费用。
- 用户填写一份提示词（包含目标语言与翻译风格要求），两种模式使用各自中文内置系统提示词并将用户提示词通过 `<user>...</user>` XML 标签注入；用户要求只作为翻译偏好，不能修改内部协议。

## 技术与运行边界

- 采用 pnpm workspace Monorepo：`packages/extension`（`@sparktrans/extension`）、`packages/shared`（`@sparktrans/shared`）与 `packages/bridge`（`sparktrans-bridge`，独立可发布的 npm CLI 包，打包时内联 `@sparktrans/shared`）。
- 扩展端：Chrome Manifest V3，WXT、TypeScript、React（启用 React Compiler）、Tailwind CSS（`@radix-ui/react-slot`、`class-variance-authority`）；使用 `@langchain/core`、`@langchain/openai`、`Zod`、`hono/client`（`hc` 类型安全调用本地助手）、`@tanstack/react-query`、`@mdream/js`、`DOMPurify`、`highlight.js`（官方 GitHub 亮/暗配色）、`github-markdown-css` 和 `marked`。Service Worker 负责消息与入口；隐藏页面（Offscreen）托管独立 Worker 调度翻译和流式请求。
- 可选本地助手（`sparktrans-bridge`）：基于 Hono 与 `@hono/node-server`，严格绑定 `127.0.0.1`（默认端口 `17455`），拦截非浏览器扩展与非本机 `Origin` 请求（HTTP 403）。实现 OpenAI Sign in with ChatGPT（开源套餐共享）动态注册 OAuth、PKCE、JWKS 校验、串行化 Refresh Token 轮换、退出远端吊销、Responses API（`store: false`、`stream: true`）到 `/v1/chat/completions` 的兼容转发、实时模型目录（`@opencode-ai/models` + `models.dev`）及 OpenAPI / Swagger 文档。
- 工程规范：仓库根目录统一配置只读 `ESLint` 检查、`Prettier` 格式化、`.gitattributes` 与跨平台 `simple-git-hooks` + `lint-staged` 提交前格式化钩子。
- 页面内容按需处理；阅读层与提示使用 Shadow DOM 隔离，渲染 Markdown 时进行 XSS 消毒。界面纯中文，外观随系统深浅色自动切换。
- 代码块中的自然语言可按开关配置翻译（仅管一键翻译，沉浸阅读始终包含代码块），信任 LLM 结合上下文自行决定注释、字符串与自然语言指令的翻译与保留，不做本地代码语法结构检查；插件仅校验 JSONL 格式与标签 ID 映射，字符串变化可能影响示例程序的行为。

## 非目标

- 不建设公网托管后台服务，不提供账号系统、云端同步、多人共享缓存或统一代付。
- 不强制要求用户安装或运行本地助手；未启动本地助手时扩展所有原有功能不受影响。
- 不提供划词翻译、选区提取、数据备份、费用统计或网页常驻悬浮按钮。
- 不自动检测源语言与目标语言是否相同；不支持 PDF、图片 OCR、电子书或视频字幕翻译。
- 动态内容监听仅作用于一键翻译的当前路由生命周期，不作用于沉浸阅读或提取 Markdown，刷新后不自动恢复监听；不针对移动端浏览器适配。

开发与使用说明见 [README](../README.md)。
