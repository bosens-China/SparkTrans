# 网页 AI 聊天

所属产品：[SparkTrans 产品需求](../PRD.md)

## 1. 悬浮入口与无缝左右分栏界面

- **当前决策**：在普通 `http://` / `https://` 非受限网页且当前选中的供应商已配置有效上下文长度时，由轻量常驻内容脚本挂载 Shadow DOM 侧边贴靠 AI 悬浮入口（采用贴边圆角胶囊形态 + 品牌暖橙 Spark 专用图标，自动跟随系统浅/深色主题，不直接复用完整产品 Logo）；点击入口、Popup 或右键菜单「AI 聊天」后按需加载右侧固定宽度分栏工作区，并将左侧宿主网页平滑推挤收缩为自适应宽度（`calc(100% - Wpx)`），对标准文档滚动页面自动将宿主滚动容器切换至左侧 `body`（保留滚动位置），使网页滚动条位于 AI 分栏左侧而非紧贴右侧边缘，关闭后彻底还原网页 100% 宽度与原滚动位置。打开分栏时自动隐藏悬浮入口避免遮挡。
- **DeepSeek 式极简双栏与统一动效规范**：
  - 面板内部每次打开默认收起左侧历史侧边栏（可一键展开/收起），右侧为主对话区，支持拖拽左边缘调节总宽度（按 `Esc` 关闭）；视觉沿用现代极简浅/深色主题，自动跟随系统 `prefers-color-scheme`，所有操作图标统一采用 `lucide-react`，品牌图标与扩展主 Logo 保持一致。
  - **统一过渡规则与悬停提示**：首次打开与后续开关分栏工作区、侧边栏展开/收起、侧栏搜索框、悬浮图标隐藏菜单、深度思考块、工具调用详情及删除确认弹窗等所有展开/收起交互均带平滑 CSS 过渡动效；全部操作图标、被截断标题、消息时间戳与存储占用均提供不裁切、防溢出的自定义悬停 Tooltip。
  - **极简信息呈现与隔离滚动条**：侧栏历史标题常态铺满整行，悬停时操作按钮以渐变遮罩浮层显现；删除单条、单域名或全部对话均需二次确认。侧栏底部按 `B / KB / MB` 自适应展示本地存储占用。输入区为浮空圆角卡片 + 右下圆形发送/停止按钮，移除冗余的当前域名重复展示、套餐/模型提示、模型切换与正文注入开关（模型统一在扩展 Popup 或工作台「供应商」页切换）。对话回复底部在复制按钮旁展示 AI 生成完成时间（当日显示 `HH:mm`，跨日附带日期）。对话列表、历史列表、思考区与输入框均使用仅作用于 closed Shadow DOM 内部的细圆角自定义滚动条，绝不影响宿主网页。操作提示显示在对话区顶部居中，不遮挡输入框。
- **移动与隐藏**：
  - 拖拽过程中变为完整圆角悬浮态，松手后以平滑过渡动画贴靠较近一侧（左/右）边缘，并按「停靠侧（左/右）+ 视口高度百分比」全局保存在 `chrome.storage.local`，跨站一致并在窗口缩放时钳制在可见范围内。
  - 不在图标右上角叠加 `×` 关闭角标；改由图标鼠标右键弹出「本次隐藏（刷新恢复）」「在此网站隐藏（按 `hostname` 持久化）」「全局关闭悬浮图标」三级隐藏菜单（悬停提示同步说明拖拽换边与右键隐藏），并在扩展 Popup 提供当前网站快捷隐藏/恢复、在工作台「AI 聊天」页统一管理开关与隐藏域名列表；所有操作均提供即时提示反馈。
- **未配置供应商**：不在网页注入悬浮图标；Popup 与右键菜单仍保留入口，打开后历史对话保持只读可看，输入区替换为「前往配置供应商」引导卡片。
- **权威入口**：[chat-fab.content.ts](../../packages/extension/entrypoints/chat-fab.content.ts)、[chat-drawer.tsx](../../packages/extension/entrypoints/chat-drawer.tsx)、[ChatDrawerApp.tsx](../../packages/extension/src/components/chat/ChatDrawerApp.tsx)。

## 2. 当前域名时间倒序历史与本地存储

- **当前决策**：对话按规范化 URL（去除 `utm_*` 等追踪参数与普通页内锚点，保留 `#/`、`#!` 哈希路由）与域名归档。侧边栏每次打开默认收起，展开后**仅展示当前域名下的对话，严格按时间倒序排列并按日期分组**（今天 / 近 7 天 / `YYYY-MM`），支持新建、搜索、重命名、置顶与删除；打开默认进入当前页面 URL 下最新对话，SPA 路由切换自动跟随。
- **跨 URL 追问、轻量快照与工具限制**：每条对话首次发送时持久化一份轻量清理后 Markdown 正文快照（不存整页完整 HTML）。在对话原页面 URL 继续聊天时，实时注入最新正文并正常开放 DOM 探测工具；若在侧边栏点开同域名下其他页面的旧对话继续追问，不显示跳转原页条，继续基于原页 Markdown 快照作答，但对 DOM 工具实施硬拦截——若模型尝试调用工具则直接返回明确报错（绝不误读当前标签页 DOM），且系统提示词要求 AI 在无法读取用户询问的具体内容时于回复中如实向用户提示。
- **本地存储（独立 100 MB）**：全部聊天数据由扩展后台写入扩展自身域下 `IndexedDB`（`sparktrans_chat/conversations`），与翻译缓存各自独立 100 MB 上限，不写入目标网站域下存储。
  - 占用达 90% 时温和提醒用户前往工作台清理；
  - 超出 100 MB 时按 LRU 优先淘汰最久未访问且未置顶的旧会话，置顶会话受保护不自动淘汰；单条超限或置顶总和超限时拒绝写入并明确提示。
- **权威入口**：[chat-store.ts](../../packages/extension/src/services/chat-store.ts)、[ChatHistoryPanel.tsx](../../packages/extension/src/components/chat/ChatHistoryPanel.tsx)、[ChatPage.tsx](../../packages/extension/src/pages/options/ChatPage.tsx)。

## 3. 提示词、必注入 Markdown 与双 DOM 探测工具

- **当前决策**：
  - **两层提示词**：沿用「中文内置聊天系统提示词 + `<user>...</user>` 聊天专属用户提示词」结构，工作台「提示词」页支持独立编辑与恢复默认；若当前页处于一键翻译译文状态，上下文自动说明以便模型结合译文回答。
  - **强制必注入清理后的 Markdown 正文**：复用 `@mdream/js` 提取当前页清理后 Markdown（附带标题与规范化 URL），按模型 `contextLength` 控制预算并在超长时提示截断，不再提供关闭开关。
  - **双只读 DOM 探测工具**：在当前页对话中始终注册并说明使用场景（正文提取遗漏侧栏/导航/评论/表单/实时属性或需检查 HTML 结构时调用）：
    1. `get_dom_tree`：排除 SparkTrans 自身 Shadow DOM 与脚本/样式噪音后，返回带 `nodeId`、标签、关键语义属性与文本预览的完整 DOM 层级树。
    2. `get_dom_html`：按 `nodeId` 读取对应层级渲染后的完整 HTML，自动剥离插件自身 UI、脚本与超长 base64 数据，并支持 `offset` / `maxChars` 分片读取。
  - **模型兼容与降级**：OpenAI 兼容接口与本地助手 `sparktrans-bridge`（Chat Completions ↔ SIWC Responses API 双向透传 `tools` / `tool_calls` / `role: "tool"`）均支持工具调用；若目标模型拒绝工具字段，自动降级为纯文本聊天并展示温和提示。
- **边界 / 非目标**：工具严格只读，不支持点击/填表等页面写操作，不支持文件上传、云端同步或受限内置页注入。
- **权威入口**：[dom-tools.ts](../../packages/extension/src/dom/dom-tools.ts)、[chat-prompt.ts](../../packages/extension/src/core/chat-prompt.ts)、[chat-runner.ts](../../packages/extension/src/core/chat-runner.ts)、[responses-adapter.ts](../../packages/bridge/src/gateway/responses-adapter.ts)。

## 4. AG-UI 1.0 多阶段协议、思考交互与渲染复用

- **AG-UI 1.0 事件流**：聊天后台与前端分栏之间基于官方 `@ag-ui/core`（AG-UI 1.0）广播标准事件（`RUN_STARTED`、`REASONING_*`、`TOOL_CALL_*`、`TEXT_MESSAGE_*`、`RUN_FINISHED`、`RUN_ERROR` 与 `CUSTOM`），前端通过纯函数归约器按真实发生顺序组装有序阶段块 `parts`（支持「思考 → 工具 → 再思考 → 正文」交替展示，并向后兼容无 `parts` 的历史消息）。翻译通道保持独立并发机制，不改为 AG-UI。
- **思考过程采集与自动折叠**：同时采集 OpenAI 兼容接口的 `delta.reasoning_content` / `delta.reasoning`、流式正文内联 `<think>...</think>` 标签以及本地助手 `sparktrans-bridge` 转发的 Responses API 思考摘要增量。思考进行中默认展开展示，一旦思考结束或进入正文输出默认自动收起（用户手动点击切换后尊重用户选择，历史消息默认收起可展开）。
- **复用供应商、用量与 Markdown 渲染**：聊天统一复用全局激活的供应商配置，每轮及工具调用的 Token 用量写入 `sparktrans_usage/calls` 并标记来源 `chat`。消息正文与沉浸阅读共用同一套 Markdown 管道（`marked`、`katex`、`highlight.js`、`DOMPurify` XSS 消毒、代码一键复制、安全外链与 `github-markdown-css` 亮暗样式），流式生成时仅节流重绘最新一条气泡。
- **权威入口**：[chat-agui.ts](../../packages/extension/src/shared/chat-agui.ts)、[ChatMessageItem.tsx](../../packages/extension/src/components/chat/ChatMessageItem.tsx)、[markdown-renderer.ts](../../packages/extension/src/dom/markdown-renderer.ts)、[ChatMarkdown.tsx](../../packages/extension/src/components/chat/ChatMarkdown.tsx)。
