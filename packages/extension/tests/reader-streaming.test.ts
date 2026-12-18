import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { partitionUnits } from '@/src/core/chunks';
import {
  assembleImmersiveTranslation,
  buildTitleUnit,
  extractTranslatedTitle,
  protectMarkdownImages,
  restoreMarkdownImages,
  TITLE_UNIT_ID,
} from '@/src/core/immersive-media';
import { runTranslation } from '@/src/core/task-runner';
import { TokenRateTracker } from '@/src/core/token-rate';
import { progressText } from '@/src/core/translation-status';
import { markdownUnits } from '@/src/dom/markdown';
import { renderMarkdownContent } from '@/src/dom/markdown-renderer';
import { completeStreamingMarkdown } from '@/src/dom/markdown-stream';
import type { TranslationProgress, Unit } from '@/src/shared/types';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('immersive image URL protection', () => {
  const freediumUrl = 'https://freedium-mirror.cfd/img/medium/700/1*oj0my92OXODrvOYzM-Xz9A.jpeg';

  it('replaces image URLs outside code blocks and restores them verbatim', () => {
    const src = [
      `![Post cover image](${freediumUrl})`,
      '',
      'Inline code `![ignore](https://example.com/inline.png)` stays intact.',
      '',
      '```md',
      '![fenced](https://example.com/code.png)',
      '```',
      '',
      `<img src="${freediumUrl}" alt="dup" />`,
    ].join('\n');

    const { text, urls } = protectMarkdownImages(src);
    expect(urls).toEqual([freediumUrl]);
    expect(text).toContain('![Post cover image](spark-img-0)');
    expect(text).toContain('<img src="spark-img-0" alt="dup" />');
    expect(text).toContain('`![ignore](https://example.com/inline.png)`');
    expect(text).toContain('![fenced](https://example.com/code.png)');

    const translated = text.replace('Post cover image', '文章封面图片');
    const restored = restoreMarkdownImages(translated, urls, false);
    expect(restored).toContain(`![文章封面图片](${freediumUrl})`);
    expect(restored).toContain(`<img src="${freediumUrl}" alt="dup" />`);
    expect(restoreMarkdownImages('![封面](Spark-Img-0)', urls, false)).toBe(`![封面](${freediumUrl})`);
  });

  it('does not treat inline triple-backtick code as a fenced code block', () => {
    const src = `\`\`\`inline\`\`\`\n\n![cover](${freediumUrl})`;
    const { text, urls } = protectMarkdownImages(src);
    expect(urls).toEqual([freediumUrl]);
    expect(text).toContain('![cover](spark-img-0)');
  });

  it('avoids premature placeholder restoration mid-stream for multi-digit indices', () => {
    const urls = Array.from({ length: 13 }, (_, i) => `https://cdn.example.com/${i}.png`);
    expect(restoreMarkdownImages('![图](spark-img-1', urls, true)).toBe('![图](spark-img-1');
    expect(restoreMarkdownImages('![图](spark-img-12)', urls, true)).toBe('![图](https://cdn.example.com/12.png)');
  });

  it('protects image URLs sent to the LLM during runTranslation and restores them in stream and results', async () => {
    const units: Unit[] = [{ id: '0', text: `![Post cover image](${freediumUrl})\n\nHello`, kind: 'text' }];
    let seenByModel = '';
    const streamed: string[] = [];

    const result = await runTranslation(
      units,
      500,
      async (batch, _signal, onText) => {
        seenByModel = batch.map((u) => u.text).join('');
        onText('![文章封面图片](spark-img-0)\n\n你');
        return '![文章封面图片](spark-img-0)\n\n你好';
      },
      new AbortController().signal,
      (p) => {
        if (p.streaming?.['0']) streamed.push(p.streaming['0']);
      },
      1,
      'immersive',
    );

    expect(seenByModel).toContain('spark-img-0');
    expect(seenByModel).not.toContain('oj0my92OXODrvOYzM-Xz9A');
    expect(streamed.at(-1)).toContain(freediumUrl);
    expect(result.results['0']).toBe(`![文章封面图片](${freediumUrl})\n\n你好`);
  });
});

describe('translated title XML and ordered streaming assembly', () => {
  it('extracts complete and partial streaming <spark-title> tags cleanly', () => {
    expect(extractTranslatedTitle('<spark', true)).toEqual({ body: '', titlePending: true });
    expect(extractTranslatedTitle('<spark-title>从浅层到深层</spark-ti', true)).toEqual({
      title: '从浅层到深层',
      body: '',
      titlePending: true,
    });
    expect(extractTranslatedTitle('<spark-title>从浅层到深层</spark-title>\n\n正文开始', true)).toEqual({
      title: '从浅层到深层',
      body: '正文开始',
      titlePending: false,
    });
  });

  it('holds back later concurrent batches until earlier batches finish into results', () => {
    const units: Unit[] = [
      buildTitleUnit('Original Title'),
      { id: '0', text: 'Batch 0', kind: 'text' },
      { id: '1', text: 'Batch 1', kind: 'text' },
    ];
    const progress: TranslationProgress = {
      status: 'running',
      total: 2,
      completed: 0,
      results: {},
      streaming: {
        [TITLE_UNIT_ID]: '<spark-title>中文标题</spark-title>\n\n第一段正在输出',
        '0': '',
        '1': '第二段先跑出来的内容',
      },
      failed: [],
    };

    const whileBatch0Streams = assembleImmersiveTranslation(units, progress, true);
    expect(whileBatch0Streams.title).toBe('中文标题');
    expect(whileBatch0Streams.body).toBe('第一段正在输出');
    expect(whileBatch0Streams.body).not.toContain('第二段');

    const afterBatch0Completes = assembleImmersiveTranslation(
      units,
      {
        ...progress,
        results: { [TITLE_UNIT_ID]: '<spark-title>中文标题</spark-title>\n\n第一段完成\n\n', '0': '' },
        streaming: { '1': '第二段正在输出' },
      },
      true,
    );
    expect(afterBatch0Completes.body).toBe('第一段完成\n\n第二段正在输出');

    // Empty initial chunk from batch 0 must still block batch 1 from jumping ahead.
    const whileBatch0Empty = assembleImmersiveTranslation(
      units,
      { ...progress, streaming: { [TITLE_UNIT_ID]: '', '0': '', '1': '第二段抢跑内容' } },
      true,
    );
    expect(whileBatch0Empty.body).toBe('');
  });

  it('packs <spark-title> into batch 0 together with an H1-leading long article', () => {
    const md = `# Main Heading\n\n${'Paragraph A. '.repeat(25)}\n\n## Section 2\n\n${'Paragraph B. '.repeat(25)}`;
    const contentUnits = markdownUnits(md);
    const units = [buildTitleUnit('Main Heading - Site', contentUnits[0]?.path), ...contentUnits];
    const { batches } = partitionUnits(units, 450, 'immersive');
    expect(batches.length).toBeGreaterThan(1);
    expect(batches[0]!.length).toBeGreaterThan(1);
    expect(batches[0]![0]!.id).toBe(TITLE_UNIT_ID);
    expect(batches[0]![1]!.id).toBe('0');
  });
});

describe('streaming token rate and progress status', () => {
  it('estimates rolling tok/s while streaming and hides it on completion', () => {
    const tracker = new TokenRateTracker();
    tracker.record('这是一段用于测试流式速度的中文译文内容。', 1000);
    expect(tracker.rate(1100)).toBeUndefined();
    tracker.record('继续输出更多文字，模拟一秒内的真实吞吐量。', 2000);
    const rate = tracker.rate(2000);
    expect(rate).toBeGreaterThan(10);

    expect(
      progressText({
        status: 'running',
        total: 2,
        completed: 1,
        percent: 53,
        tokensPerSec: 128,
        results: {},
        failed: [],
      }),
    ).toBe('翻译中… 53% · 128 tok/s');
    expect(
      progressText({
        status: 'completed',
        total: 2,
        completed: 2,
        percent: 100,
        tokensPerSec: 128,
        results: {},
        failed: [],
      }),
    ).toBe('翻译完成');
  });
});

describe('incremental DOM-diff Markdown renderer', () => {
  it('completes unclosed streaming syntax and suppresses partial trailing images', () => {
    expect(completeStreamingMarkdown('**正在加粗').text).toBe('**正在加粗**');
    expect(completeStreamingMarkdown('看图 ![封面](spark-img-0').text).toBe('看图 ');
    const fenced = completeStreamingMarkdown('```ts\nconst x = 1;');
    expect(fenced.hasOpenFence).toBe(true);
    expect(fenced.text).toBe('```ts\nconst x = 1;\n```');
  });

  it('preserves existing <img> and earlier paragraph DOM nodes across streaming updates', async () => {
    const dom = new JSDOM('<!doctype html><html><body><article></article></body></html>', {
      url: 'https://example.com/',
    });
    vi.stubGlobal('window', dom.window);
    vi.stubGlobal('document', dom.window.document);
    vi.stubGlobal('Node', dom.window.Node);
    vi.stubGlobal('Element', dom.window.Element);

    const doc = dom.window.document;
    const article = doc.querySelector('article')!;
    const timers = new Map<HTMLButtonElement, ReturnType<typeof setTimeout>>();

    const frame1 = '![封面](https://cdn.example.com/cover.png)\n\n第一段文字\n\n第二段正在';
    await renderMarkdownContent({
      document: doc,
      container: article,
      content: frame1,
      codeCopyTimers: timers,
      streaming: true,
    });

    const imgNode1 = article.querySelector('img');
    const firstPNode1 = article.querySelectorAll('p')[1];
    expect(imgNode1?.getAttribute('src')).toBe('https://cdn.example.com/cover.png');

    const frame2 = `${frame1}流式输出\n\n\`\`\`js\nconst a = 1;`;
    await renderMarkdownContent({
      document: doc,
      container: article,
      content: frame2,
      codeCopyTimers: timers,
      streaming: true,
    });

    expect(article.querySelector('img')).toBe(imgNode1);
    expect(article.querySelectorAll('p')[1]).toBe(firstPNode1);
    const codeBlockStreaming = article.querySelector('.code-block');
    expect(codeBlockStreaming).not.toBeNull();
    expect(codeBlockStreaming?.getAttribute('data-code-highlighted')).toBe('false');

    const frame3 = `${frame2}\n\`\`\``;
    await renderMarkdownContent({
      document: doc,
      container: article,
      content: frame3,
      codeCopyTimers: timers,
      streaming: false,
    });

    expect(article.querySelector('img')).toBe(imgNode1);
    expect(article.querySelector('.code-block')).toBe(codeBlockStreaming);
    expect(article.querySelector('.code-block')?.getAttribute('data-code-highlighted')).toBe('true');
    expect(article.querySelector('pre code .hljs-keyword')?.textContent).toBe('const');
  });

  it('clears external loading placeholders even when the previous render had zero blocks', async () => {
    const dom = new JSDOM('<!doctype html><html><body><article></article></body></html>', {
      url: 'https://example.com/',
    });
    vi.stubGlobal('window', dom.window);
    vi.stubGlobal('document', dom.window.document);
    vi.stubGlobal('Node', dom.window.Node);
    vi.stubGlobal('Element', dom.window.Element);

    const doc = dom.window.document;
    const article = doc.querySelector('article')!;
    const timers = new Map<HTMLButtonElement, ReturnType<typeof setTimeout>>();

    await renderMarkdownContent({ document: doc, container: article, content: '', codeCopyTimers: timers });
    const hint = doc.createElement('p');
    hint.className = 'loading-hint';
    hint.textContent = '正在等待模型流式输出译文…';
    article.replaceChildren(hint);

    await renderMarkdownContent({
      document: doc,
      container: article,
      content: '新译文开始输出',
      codeCopyTimers: timers,
      streaming: true,
    });
    expect(article.querySelector('.loading-hint')).toBeNull();
    expect(article.textContent?.trim()).toBe('新译文开始输出');
  });
});
