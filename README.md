# SparkTrans

SparkTrans 是一款纯前端本地运行的 Chrome 浏览器扩展，支持一键原地翻译网页、Markdown 全屏沉浸阅读与网页 AI 对话。不依赖任何开发者中转服务器，自带 API Key 或本地模型即可使用。

[项目主页](https://bosens-china.github.io/SparkTrans/zh/) · [隐私政策](https://bosens-china.github.io/SparkTrans/zh/privacy/) · [问题反馈](https://github.com/bosens-China/SparkTrans/issues) · [MIT License](LICENSE)

## 主要功能

- **一键原地翻译**：在原网页直接替换译文，自动监听当前路由下交互、展开或滚动加载的新内容，随时可还原原文或重新翻译。
- **Markdown 沉浸阅读**：提取干净正文并在全屏阅读层中流式译读；右键「提取 Markdown」无需配置模型即可直接复制到剪贴板。
- **网页 AI 对话**：在任意网页侧边打开 AI 抽屉围绕当前页面提问，默认注入正文 Markdown 并支持只读 DOM 探测，历史记录按页面保存在本地。
- **灵活接入模型**：内置 OpenAI、DeepSeek、OpenRouter、硅基流动、火山方舟等预设，支持任意 OpenAI 兼容接口及 Ollama / LM Studio 等本地模型；也可选配本机助手（`npx sparktrans-bridge`）接入个人 ChatGPT 套餐额度。
- **后台稳定执行**：翻译任务在浏览器后台工作线程运行，刷新或短暂关闭网页不中断，结果按本地 LRU 策略缓存复用。

## 快速开始

环境要求：Node.js 22.12+、pnpm 与 Chrome 116+。

```bash
pnpm install
pnpm build:extension
```

1. 打开 `chrome://extensions`，启用右上角「开发者模式」。
2. 点击「加载已解压的扩展程序」，选择 `packages/extension/.output/chrome-mv3`。
3. 打开扩展设置填写 API Key 与模型配置，即可通过扩展弹窗或右键菜单使用。

> 如需使用个人 ChatGPT 套餐额度，可参考 [sparktrans-bridge 说明](packages/bridge/README.md) 启动本机助手并完成配对。

## 隐私与开源

- **本地优先**：API Key、模型配置、翻译缓存、对话记录与 Token 用量均仅保存在本地浏览器中，翻译与对话请求直连你所配置的模型端点，开发者不收集任何用户数据。详情见 [隐私政策](https://bosens-china.github.io/SparkTrans/zh/privacy/)。
- **开源协议**：本项目基于 [MIT License](LICENSE) 开源。SparkTrans 为独立开源项目，与 Google、OpenAI 或其他 AI 服务商无官方关联。
