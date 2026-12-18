![SparkTrans](.github/assets/banner.jpg)

# SparkTrans

[![Chrome MV3](https://img.shields.io/badge/Chrome-MV3-3b82f6)](https://bosens-china.github.io/SparkTrans/zh/)
[![sparktrans-bridge](https://img.shields.io/npm/v/sparktrans-bridge?label=sparktrans-bridge&color=6366f1)](https://www.npmjs.com/package/sparktrans-bridge)
[![MIT License](https://img.shields.io/badge/license-MIT-0ea5e9)](LICENSE)

SparkTrans 是一款纯前端本地运行的 Chrome 扩展，将网页原地翻译、Markdown 沉浸阅读和网页 AI 对话整合在浏览器内。不依赖开发者中转服务器，自带 API Key 或本地模型即可使用。

[项目主页](https://bosens-china.github.io/SparkTrans/zh/) · [隐私政策](https://bosens-china.github.io/SparkTrans/zh/privacy/) · [问题反馈](https://github.com/bosens-China/SparkTrans/issues)

## 核心能力

| 能力                  | 适用场景与特点                                                                                                 |
| --------------------- | -------------------------------------------------------------------------------------------------------------- |
| **一键原地翻译**      | 在原网页直接替换译文，自动跟踪当前路由下新展开或滚动加载的内容，随时可还原原文或重新翻译                       |
| **Markdown 沉浸阅读** | 提取干净正文并在全屏阅读层流式译读；右键“提取 Markdown”无需配置模型即可复制到剪贴板                            |
| **网页 AI 对话**      | 在侧边抽屉围绕当前网页提问，默认注入正文 Markdown 并支持只读 DOM 探测，历史记录按页面保存在本地                |
| **多模型直连**        | 内置 OpenAI、DeepSeek、OpenRouter、硅基流动和火山方舟预设，兼容任意 OpenAI 接口及 Ollama、LM Studio 等本地模型 |
| **后台稳定运行**      | 翻译任务在浏览器后台工作线程执行，刷新或短暂关闭网页不中断，结果按本地 LRU 策略缓存复用                        |

## 接入个人 ChatGPT 套餐（可选）

如果希望使用个人 ChatGPT 套餐额度，可通过 npm 直接运行本机助手 `sparktrans-bridge`，无需单独配置 API Key：

```bash
npx sparktrans-bridge
```

启动后，将终端输出的 8 位配对码粘贴到扩展的模型配置页即可完成一次性配对；凭证会保存在本机，后续重启自动复用，无需重复填写。如需开机自动后台运行，可执行 `npx sparktrans-bridge service install`（可随时 `service uninstall` 卸载）。服务仅监听 `127.0.0.1`，详细参数见 [sparktrans-bridge 说明](packages/bridge/README.md)。

## 隐私说明

API Key、模型配置、翻译缓存、对话记录和 Token 用量均只保存在本地浏览器。翻译与对话请求由浏览器直连你所配置的模型端点，不经过开发者中转服务器，也不收集用户数据，详见[隐私政策](https://bosens-china.github.io/SparkTrans/zh/privacy/)。

## 协议

本项目基于 [MIT License](LICENSE) 开源。SparkTrans 为独立开源项目，与 Google、OpenAI 或其他 AI 服务商无官方关联。
