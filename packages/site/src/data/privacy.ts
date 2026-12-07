import type { Locale } from '../lib/urls';

export interface PolicyItem {
  label: string;
  code?: string;
  text: string;
}

export interface PrivacyCopy {
  metaTitle: string;
  metaDescription: string;
  badges: { text: string; accent?: boolean }[];
  heading: string;
  updatedMeta: string;
  summaryTitle: string;
  summaryText: string;
  notCollectedTitle: string;
  notCollectedLead: string;
  localStorageTitle: string;
  localStorageIntro: string;
  localStorageItems: PolicyItem[];
  localStorageOutro: string;
  networkTitle: string;
  networkIntro: string;
  networkItems: PolicyItem[];
  permissionsTitle: string;
  permissionsItems: PolicyItem[];
  limitedUseTitle: string;
  limitedUseBeforeLink: string;
  limitedUseLinkText: string;
  limitedUseAfterLink: string;
  openSourceTitle: string;
  openSourceBeforeLink: string;
  openSourceLinkText: string;
  openSourceAfterLink: string;
  changesText: string;
  contactTitle: string;
  contactIntro: string;
  emailLabel: string;
  copyEmailButton: string;
  copiedToast: string;
  issuesLabel: string;
}

export const PRIVACY_COPY: Record<Locale, PrivacyCopy> = {
  en: {
    metaTitle: 'Privacy Policy — SparkTrans',
    metaDescription:
      'Privacy Policy for the SparkTrans Chrome extension: local-only storage, zero developer data collection, and transparent third-party AI API requests.',
    badges: [{ text: 'Zero Developer Data Collection', accent: true }, { text: 'Chrome Web Store Compliant' }],
    heading: 'Privacy Policy',
    updatedMeta: 'Effective & Last Updated: December 7, 2026 · Applies to the SparkTrans Chrome Extension',
    summaryTitle: 'Plain-language summary:',
    summaryText:
      'SparkTrans does not run any backend server to collect your data. Your API keys, settings, translation cache, and chat history stay inside your own browser. Webpage text is sent only to the AI API endpoint you explicitly configure when you trigger a translation or chat action.',
    notCollectedTitle: '1. Information We Do Not Collect',
    notCollectedLead:
      'The developers of SparkTrans do not collect, store, track, sell, or share any personal information, browsing history, webpage contents, API keys, usage analytics, or crash telemetry.',
    localStorageTitle: '2. Data Stored Locally on Your Device',
    localStorageIntro:
      'To provide core extension features, SparkTrans stores the following data strictly on your local device:',
    localStorageItems: [
      {
        label: 'Extension Settings',
        code: 'chrome.storage.local',
        text: 'Your chosen AI provider profiles, custom API base URLs, API keys, model IDs, context limits, custom prompts, UI preferences, hidden-domain rules for the floating chat button, and cached model catalog metadata.',
      },
      {
        label: 'Local Caches & History',
        code: 'IndexedDB',
        text: 'Cached webpage translations (bounded by local LRU limits), page-scoped AI chat conversations, and local token usage counters.',
      },
    ],
    localStorageOutro:
      'This data never leaves your browser except for the explicit API requests described in Section 3. You can clear translation caches and chat history or update your settings from the extension options page, or remove everything by uninstalling the extension.',
    networkTitle: '3. External Network Requests',
    networkIntro: 'SparkTrans only initiates network requests in the following transparent scenarios:',
    networkItems: [
      {
        label: 'User-Configured AI Provider Endpoints',
        text: 'When you actively invoke In-Place Translation, Immersive Reading, or Page AI Chat, SparkTrans sends the extracted text of the current page (and, during chat, your messages or read-only DOM snippets requested during that conversation) directly from your browser to the API endpoint you configured (for example, OpenAI, DeepSeek, OpenRouter, SiliconFlow, Volcengine, or a local endpoint such as Ollama / LM Studio). That traffic does not pass through any SparkTrans server and is governed by the privacy policy of the provider you select.',
      },
      {
        label: 'Public Model Catalog Refresh',
        code: 'https://models.dev/api.json',
        text: 'To keep model names and context-length presets up to date, the extension periodically fetches the public catalog from models.dev. This request fetches static metadata only and transmits no personal data, API keys, or webpage content.',
      },
      {
        label: 'Optional Local Companion CLI',
        code: 'sparktrans-bridge',
        text: 'If you explicitly choose to pair the extension with the optional open-source local CLI running on your own machine, communication is restricted to the local loopback address (127.0.0.1). Any credentials managed by the local CLI remain in a local file with restricted permissions on your computer and are never sent to SparkTrans developers.',
      },
    ],
    permissionsTitle: '4. Browser Permissions Explained',
    permissionsItems: [
      {
        label: 'Active Page Access',
        code: 'activeTab, scripting',
        text: 'Extract readable content and inject translated text or the Markdown reader into the active webpage when requested by the user.',
      },
      {
        label: 'Host Permissions',
        code: 'http://*/*, https://*/*',
        text: 'Enable translation and reading across webpages you visit, send direct requests to user-configured AI endpoints, and display the optional floating AI chat launcher (which can be disabled globally or per domain).',
      },
      {
        label: 'Local Persistence',
        code: 'storage, unlimitedStorage',
        text: 'Persist settings, translation cache, chat history, and local token counters reliably in your browser.',
      },
      {
        label: 'Right-Click Menu',
        code: 'contextMenus',
        text: 'Add context menu shortcuts for translation, immersive reading, Markdown extraction, and page AI chat.',
      },
      {
        label: 'Background Worker',
        code: 'offscreen',
        text: 'Run background translation workers so active translation tasks are not interrupted if a page reloads or closes briefly.',
      },
    ],
    limitedUseTitle: '5. Chrome Web Store Limited Use Disclosure',
    limitedUseBeforeLink: "SparkTrans's handling of webpage content and user-provided data strictly adheres to the ",
    limitedUseLinkText: 'Chrome Web Store User Data Policy',
    limitedUseAfterLink:
      ', including the Limited Use requirements. Data is processed solely to deliver the user-requested translation, reading, and page chat features—never for advertising, profiling, data brokering, or creditworthiness assessment.',
    openSourceTitle: '6. Open Source, Independence & Changes',
    openSourceBeforeLink:
      'SparkTrans is open-source software licensed under the MIT License; you can audit the full source code on ',
    openSourceLinkText: 'GitHub',
    openSourceAfterLink:
      '. SparkTrans is an independent project and is not affiliated with, endorsed by, or sponsored by Google, OpenAI, or any third-party AI provider.',
    changesText:
      'If our data practices ever change, we will update this page with a new effective date before releasing the corresponding extension update.',
    contactTitle: '7. Contact Us',
    contactIntro:
      'If you have any questions about this Privacy Policy or how SparkTrans handles data, please reach out:',
    emailLabel: 'Email',
    copyEmailButton: 'Copy',
    copiedToast: 'Email address copied',
    issuesLabel: 'GitHub Issues',
  },
  zh: {
    metaTitle: '隐私政策 — SparkTrans',
    metaDescription: 'SparkTrans Chrome 扩展隐私政策：纯本地存储、开发者零数据收集、透明的第三方 AI 接口请求说明。',
    badges: [{ text: '开发者零数据收集', accent: true }, { text: '符合 Chrome 应用商店规范' }],
    heading: '隐私政策',
    updatedMeta: '生效与最后更新日期：2026 年 12 月 7 日 · 适用于 SparkTrans Chrome 浏览器扩展',
    summaryTitle: '一句话总结：',
    summaryText:
      'SparkTrans 不运营任何数据收集或中转服务器。你的 API Key、模型配置、翻译缓存和 AI 对话记录全部保存在你自己的浏览器本地；网页内容只会在你主动触发翻译或问答时，直接发往你自己配置的 AI 接口。',
    notCollectedTitle: '1. 我们不收集的信息',
    notCollectedLead:
      'SparkTrans 开发者不会收集、存储、追踪、出售或共享你的任何个人身份信息、浏览历史、网页内容、API Key、使用行为分析数据或遥测日志。',
    localStorageTitle: '2. 仅保存在你本机设备的数据',
    localStorageIntro: '为了实现核心功能，SparkTrans 仅在你的本地浏览器中保存以下数据：',
    localStorageItems: [
      {
        label: '扩展配置',
        code: 'chrome.storage.local',
        text: '你配置的服务商信息、自定义接口地址、API Key、模型 ID、上下文长度、自定义提示词、界面偏好、悬浮聊天图标的域名隐藏规则，以及本地缓存的模型目录。',
      },
      {
        label: '本地缓存与历史记录',
        code: 'IndexedDB',
        text: '网页翻译结果缓存（按本地 LRU 策略自动清理）、网页 AI 对话记录以及本地 Token 用量统计。',
      },
    ],
    localStorageOutro:
      '除第 3 节明确说明的联网请求外，上述数据不会离开你的浏览器。你可以随时在扩展设置页清空翻译缓存和聊天记录，或修改配置；卸载扩展后，浏览器会自动移除全部本地存储数据。',
    networkTitle: '3. 对外网络请求说明',
    networkIntro: 'SparkTrans 仅在以下明确、透明的场景下发起网络请求：',
    networkItems: [
      {
        label: '用户自选的 AI 模型接口',
        text: '仅当你主动点击「一键翻译」「沉浸阅读」或使用「网页 AI 聊天」时，扩展会将当前网页提取出的正文内容（以及你在对话中输入的问题或会话中触发的只读页面结构片段）直接从你的浏览器发送至你自己配置的 AI 接口端点（如 OpenAI、DeepSeek、OpenRouter、硅基流动、火山方舟，或 Ollama / LM Studio 等本地端点）。请求不经过任何 SparkTrans 开发者服务器，其数据处理遵循你所选服务商的隐私政策。',
      },
      {
        label: '公开模型目录更新',
        code: 'https://models.dev/api.json',
        text: '为保持模型名称和上下文长度信息准确，扩展会定期（或按你的手动触发）从公开数据源 models.dev 拉取静态模型列表。该请求不包含任何用户身份、API Key 或网页内容。',
      },
      {
        label: '可选本机伴侣 CLI',
        code: 'sparktrans-bridge',
        text: '如果你主动选择配对运行在本机的开源助手 CLI，扩展仅与本机回环地址（127.0.0.1）通信；本机助手管理的授权凭证仅保存在你电脑的受限权限文件中，绝不会上传给 SparkTrans 开发者。',
      },
    ],
    permissionsTitle: '4. 浏览器权限用途说明',
    permissionsItems: [
      {
        label: '当前网页访问与注入',
        code: 'activeTab, scripting',
        text: '在你主动操作时提取当前网页正文，并将译文或 Markdown 沉浸阅读层注入页面。',
      },
      {
        label: '主机权限',
        code: 'http://*/*, https://*/*',
        text: '支持在任意网页执行翻译与正文提取、直连你配置的第三方或本地 AI 接口，以及在已启用时展示网页边缘 AI 聊天入口（支持按域名或全局关闭）。',
      },
      {
        label: '本地持久化存储',
        code: 'storage, unlimitedStorage',
        text: '在浏览器本地稳定保存配置、翻译缓存、AI 对话历史与用量统计。',
      },
      {
        label: '右键菜单快捷入口',
        code: 'contextMenus',
        text: '提供右键菜单快捷操作（一键翻译、沉浸阅读、提取 Markdown、打开 AI 聊天）。',
      },
      {
        label: '后台工作线程',
        code: 'offscreen',
        text: '在后台独立运行翻译工作线程，避免网页刷新或短暂关闭导致正在进行的翻译中断。',
      },
    ],
    limitedUseTitle: '5. Chrome 应用商店有限使用声明',
    limitedUseBeforeLink: 'SparkTrans 对网页内容与用户数据的访问和处理严格遵守 ',
    limitedUseLinkText: 'Chrome Web Store 用户数据政策',
    limitedUseAfterLink:
      '（包含有限使用要求）。所有处理仅用于向你提供翻译、阅读和页面问答功能，绝不用于广告投放、用户画像、数据转售或任何无关用途。',
    openSourceTitle: '6. 开源透明、独立性声明与政策更新',
    openSourceBeforeLink: 'SparkTrans 采用 MIT 开源许可证，全部源码公开在 ',
    openSourceLinkText: 'GitHub',
    openSourceAfterLink:
      ' 可供随时审计。SparkTrans 是独立开源项目，与 Google、OpenAI 或其他任何第三方 AI 服务商均无官方隶属或合作关系。',
    changesText: '若未来数据处理方式发生变化，我们会在发布对应扩展更新前同步修订本页面并更新生效日期。',
    contactTitle: '7. 联系我们',
    contactIntro: '如果你对本隐私政策或数据处理方式有任何疑问，欢迎通过以下方式联系我们：',
    emailLabel: '电子邮箱',
    copyEmailButton: '复制',
    copiedToast: '已复制联系邮箱',
    issuesLabel: 'GitHub Issues',
  },
};
