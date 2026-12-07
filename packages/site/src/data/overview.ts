import type { Locale } from '../lib/urls';

export interface FeatureItem {
  title: string;
  description: string;
}

export interface OverviewCopy {
  metaTitle: string;
  metaDescription: string;
  badges: { text: string; accent?: boolean }[];
  heading: string;
  lead: string;
  primaryCta: string;
  secondaryCta: string;
  featuresLabel: string;
  features: FeatureItem[];
}

export const OVERVIEW_COPY: Record<Locale, OverviewCopy> = {
  en: {
    metaTitle: 'SparkTrans — Web Translation, Immersive Reading & Page AI Chat',
    metaDescription:
      'SparkTrans is a local-first Chrome extension for in-place web translation, Markdown immersive reading, and page-aware AI chat using your own AI API key.',
    badges: [{ text: 'Local-First · BYOK', accent: true }, { text: 'Chrome MV3' }, { text: 'MIT Open Source' }],
    heading: 'Translate webpages, read in Markdown, and chat with any page.',
    lead: 'SparkTrans runs directly in your browser without any developer-hosted relay server. Bring your own OpenAI-compatible API key (or local model endpoint), keep all settings and caches on your device, and read technical documentation effortlessly.',
    primaryCta: 'View on GitHub',
    secondaryCta: 'Read Privacy Policy',
    featuresLabel: 'Key features',
    features: [
      {
        title: 'In-Place Translation',
        description:
          'Translates pages directly in the DOM while tracking newly loaded content on the current route, with one-click toggle back to the original text.',
      },
      {
        title: 'Markdown Immersive Reader',
        description:
          'Extracts clean article content as Markdown for distraction-free reading, or copies Markdown directly from the context menu without any API key.',
      },
      {
        title: 'Page-Aware AI Chat',
        description:
          'Ask questions about the active page from a docked drawer with local conversation history stored in IndexedDB and optional read-only DOM inspection.',
      },
      {
        title: 'Privacy by Architecture',
        description:
          'No telemetry, no developer backend, and no data selling. Requests go directly from your browser to the AI provider endpoint you configure.',
      },
    ],
  },
  zh: {
    metaTitle: 'SparkTrans — 网页翻译、沉浸阅读与网页 AI 助手',
    metaDescription:
      'SparkTrans 是一款纯前端本地运行的 Chrome 扩展，支持原地翻译网页、Markdown 沉浸阅读与网页 AI 问答。',
    badges: [{ text: '纯前端本地运行 · 自带 API Key', accent: true }, { text: 'Chrome MV3' }, { text: 'MIT 开源' }],
    heading: '原地翻译网页、沉浸式 Markdown 阅读与网页 AI 问答。',
    lead: 'SparkTrans 是一款在浏览器本地独立运行的 Chrome 扩展，不依赖开发者搭建的中转服务器。支持自带 OpenAI 兼容接口或本地模型，配置、缓存与对话记录均保存在你的浏览器中，助力高效阅读英文技术文档与长文。',
    primaryCta: '访问 GitHub 仓库',
    secondaryCta: '查看隐私政策',
    featuresLabel: '核心特性',
    features: [
      {
        title: '一键原地翻译',
        description: '在原网页直接替换译文并自动监听当前路由下新展开的内容，随时可一键还原原文或重新翻译。',
      },
      {
        title: 'Markdown 沉浸阅读',
        description: '提取干净正文并在全屏阅读层中流式译读；右键「提取 Markdown」无需配置 API Key 即可直接使用。',
      },
      {
        title: '网页 AI 对话',
        description:
          '围绕当前网页随时发起提问，对话记录按域名与链接本地持久化保存在 IndexedDB 中，支持只读页面结构探测。',
      },
      {
        title: '架构级隐私保护',
        description: '不收集遥测数据，无开发者后端中转。你的 API Key 仅存本机，请求由浏览器直连你选择的模型端点。',
      },
    ],
  },
};
