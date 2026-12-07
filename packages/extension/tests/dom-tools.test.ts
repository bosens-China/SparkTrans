import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';
import { collectChatPageContext, executeDomTool, getDomHtml, getDomTree } from '@/src/dom/dom-tools';
import type { TranslationAwareDocument } from '@/src/shared/types';
import { collectPageText } from '@/src/dom/collector';
import { extractArticle } from '@/src/dom/extract';
import { renderMarkdownContent } from '@/src/dom/markdown-renderer';

describe('dom-tools', () => {
  it('excludes injected UI from initial and incremental translation, reader Markdown, chat context and both DOM tools', () => {
    const { window } = new JSDOM(
      '<main><p>Visible article</p><div data-sparktrans-ui="chat-fab">Plugin host text</div></main>',
      { url: 'https://example.com' },
    );
    const doc = window.document;
    const host = doc.querySelector('[data-sparktrans-ui]')!;
    host.attachShadow({ mode: 'closed' }).innerHTML = '<button>Plugin shadow text</button>';
    vi.stubGlobal('NodeFilter', window.NodeFilter);
    try {
      const tree = getDomTree(doc, { includeHidden: true });
      const nodeId = /\[(n\d+)\] <body>/.exec(tree.content)![1];
      const outputs = [
        JSON.stringify(collectPageText(doc).units),
        extractArticle(doc).markdown,
        collectChatPageContext(doc).markdown,
        tree.content,
        getDomHtml(doc, { nodeId }).content,
      ];
      for (const output of outputs) {
        expect(output).toContain('Visible article');
        expect(output).not.toMatch(/Plugin host text|Plugin shadow text|chat-fab/);
      }
      expect(collectPageText(doc, { roots: [host] }).units).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
      window.close();
    }
  });

  it('builds a clean DOM tree excluding SparkTrans UI, scripts, styles, and hidden nodes', () => {
    const dom = new JSDOM(
      `<!doctype html>
      <html>
        <head><title>Demo Docs</title></head>
        <body>
          <header id="top" role="banner"><h1>SparkTrans Guide</h1></header>
          <main id="content">
            <article class="prose"><p>Main text</p></article>
            <aside id="sidebar" aria-label="侧栏导航"><a href="/a">Link A</a></aside>
          </main>
          <div hidden><p>Hidden secret</p></div>
          <script>window.__secret = 1;</script>
          <div data-sparktrans-ui="chat-drawer"><p>Internal Chat UI</p></div>
        </body>
      </html>`,
      { url: 'https://docs.example.com/guide?utm_source=twitter#intro' },
    );

    const tree = getDomTree(dom.window.document, { maxDepth: 4 });
    expect(tree.ok).toBe(true);
    expect(tree.content).toMatch(/\[n\d+\] <body>/);
    expect(tree.content).toContain('<header#top role="banner">');
    expect(tree.content).toContain('<aside#sidebar aria-label="侧栏导航">');
    expect(tree.content).not.toContain('Internal Chat UI');
    expect(tree.content).not.toContain('window.__secret');
    expect(tree.content).not.toContain('Hidden secret');
  });

  it('reads rendered HTML for an issued node ID, stripping scripts, SparkTrans UI, and huge base64 data URIs with pagination', () => {
    const hugeBase64 = 'A'.repeat(260);
    const dom = new JSDOM(
      `<!doctype html>
      <html>
        <body>
          <section id="target">
            <p>Hello Rendered DOM</p>
            <img src="data:image/png;base64,${hugeBase64}" alt="pic" />
            <script>alert(1)</script>
            <div data-sparktrans-ui="toast">Toast</div>
          </section>
        </body>
      </html>`,
      { url: 'https://example.com/page' },
    );

    const doc = dom.window.document;
    const tree = getDomTree(doc);
    const nodeId = /\[(n\d+)\] <section#target>/.exec(tree.content)?.[1];
    expect(nodeId).toBeTruthy();
    const read = () => executeDomTool(doc, { name: 'get_dom_html', args: { nodeId } }, 'https://example.com/page');
    doc.body.prepend(doc.createElement('div'));
    const html = read();
    expect(html.ok).toBe(true);
    expect(html.content).toContain('Hello Rendered DOM');
    expect(html.content).toContain('[data-uri-omitted]');
    expect(html.content).not.toContain('alert(1)');
    expect(html.content).not.toContain('Toast');
    expect(getDomHtml(doc, { nodeId, offset: 10, maxChars: 500 }).content).toContain('当前片段 10..');
    expect(getDomHtml(doc).ok).toBe(false);
    expect(getDomHtml(doc, { nodeId: 'script' }).ok).toBe(false);

    const target = doc.querySelector('#target')!;
    target.setAttribute('data-sparktrans-ui', 'chat');
    expect(read().ok).toBe(false);
    target.removeAttribute('data-sparktrans-ui');
    target.replaceWith(target.cloneNode(true));
    expect(read().ok).toBe(false);
    doc.body.append(target);
    expect(read().ok).toBe(true);
    dom.window.history.pushState({}, '', '/next');
    expect(executeDomTool(doc, { name: 'get_dom_tree', args: {} }, 'https://example.com/page').ok).toBe(false);
    expect(getDomHtml(doc, { nodeId }).ok).toBe(false);
  });

  it('always collects cleaned Markdown page context with translation status', () => {
    const dom = new JSDOM(
      `<!doctype html>
      <html>
        <head><title>Article Title</title></head>
        <body>
          <main><h1>Hello</h1><p>World paragraph.</p></main>
          <div data-sparktrans-ui="chat-fab">AI</div>
        </body>
      </html>`,
      { url: 'https://blog.example.com/post/1?utm_medium=cpc#top' },
    );

    (dom.window.document as TranslationAwareDocument).__sparkTransPageStatus = () => 'translated';
    const ctx = collectChatPageContext(dom.window.document);
    expect(ctx.url).toBe('https://blog.example.com/post/1');
    expect(ctx.translationSummary).toContain('一键翻译');
    expect(ctx.domain).toBe('blog.example.com');
    expect(ctx.markdown).toContain('World paragraph.');
    expect(ctx.markdown).not.toContain('AI');
    expect(ctx.allowDomTools).toBe(true);
  });

  it('renders Chinese bold ending in punctuation before the next sentence', async () => {
    const { document } = new JSDOM('').window;
    const lead =
      '这个网页是 Philschmid 的文章索引页，核心主题是 AI Agents 的构建与演进，以及 Gemini 相关模型和 API 的应用。';
    const literal = '**说明：**当前';
    await renderMarkdownContent({
      document,
      container: document.body,
      content: [
        `**${lead}**页面列出了文章。`,
        '- **Agents 与架构**：涉及 MCP。',
        '**说明：**当前页面只展示文章索引。',
        '**调用：**API 返回结果',
        '**説明：**このページ',
        `\`${literal}\``,
        `\`\`\`markdown\n${literal}\n\`\`\``,
        String.raw`\*\*说明：\*\*当前`,
      ].join('\n\n'),
      codeCopyTimers: new Map(),
    });
    expect([...document.querySelectorAll('strong')].map((el) => el.textContent)).toEqual([
      lead,
      'Agents 与架构',
      '说明：',
      '调用：',
      '説明：',
    ]);
    expect(document.querySelector('p')?.textContent).toBe(lead + '页面列出了文章。');
    expect([...document.querySelectorAll('code')].map((el) => el.textContent?.trim())).toEqual([literal, literal]);
    expect(document.querySelector('p:last-child')?.textContent).toBe(literal);
  });

  it('shares the sanitized Markdown renderer for chat bubbles', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="bubble"></div></body></html>');
    const container = dom.window.document.getElementById('bubble')!;
    const rendered = await renderMarkdownContent({
      document: dom.window.document,
      container,
      content: '**Hello** [link](https://example.com) <script>alert(1)</script>\n\n```ts\nconst x = 1;\n```',
      codeCopyTimers: new Map(),
    });
    expect(rendered).toBe(true);
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('a')?.getAttribute('target')).toBe('_blank');
    expect(container.querySelector('.code-block .code-copy')).not.toBeNull();
  });
});
