import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';
import { applyTranslation, collectPageText, restoreTranslation } from '@/src/dom/collector';

describe('page text', () => {
  it('preserves the link and restores only unchanged translations', () => {
    const dom = new JSDOM(
      '<body><p>Hello <a href="/docs">world</a></p><pre><code>code</code></pre><input value="private"></body>',
    );
    globalThis.NodeFilter = dom.window.NodeFilter;
    const { units, nodes } = collectPageText(dom.window.document);
    const link = dom.window.document.querySelector('a')!;
    const clicked = vi.fn();
    link.addEventListener('click', (event) => {
      event.preventDefault();
      clicked();
    });
    expect(units.map((unit) => unit.text)).toEqual(['⟦SPARK_NODE_0⟧Hello ⟦SPARK_NODE_1⟧world⟦SPARK_NODE_2⟧', 'code']);
    expect(units[1]?.kind).toBe('code');
    const first = nodes.get('0')!;
    expect(applyTranslation(first, '⟦SPARK_NODE_0⟧你好 ⟦SPARK_NODE_1⟧世界⟦SPARK_NODE_2⟧')).toBe(true);
    expect(dom.window.document.querySelector('a')?.getAttribute('href')).toBe('/docs');
    link.dispatchEvent(new dom.window.MouseEvent('click', { cancelable: true }));
    expect(clicked).toHaveBeenCalledOnce();
    expect(dom.window.document.querySelector('a')).toBe(link);
    first.parts![1]!.node.data = 'changed by page';
    expect(restoreTranslation(first)).toBe(true);
    expect(dom.window.document.querySelector('p')?.textContent).toBe('Hello changed by page');
  });

  it('skips code blocks when translateCodeBlocks is false', () => {
    const dom = new JSDOM('<body><p>Hello</p><pre><code>const x = 1;</code></pre></body>');
    globalThis.NodeFilter = dom.window.NodeFilter;
    const { units } = collectPageText(dom.window.document, { translateCodeBlocks: false });
    expect(units).toEqual([{ id: '0', text: 'Hello', kind: 'text' }]);
  });

  it('translates highlighted code only when all node markers and originals match', () => {
    const dom = new JSDOM(
      '<body><pre><code><span>const name = </span><span>`Ada`</span><span>; // hello</span></code></pre></body>',
    );
    globalThis.NodeFilter = dom.window.NodeFilter;
    const { units, nodes } = collectPageText(dom.window.document);
    expect(units).toHaveLength(1);
    expect(units[0]?.kind).toBe('code');
    const snapshot = nodes.get('0')!;
    const translated = '⟦SPARK_NODE_0⟧const name = ⟦SPARK_NODE_1⟧`艾达`⟦SPARK_NODE_2⟧; // 你好⟦SPARK_NODE_3⟧';
    expect(applyTranslation(snapshot, translated.replace('⟦SPARK_NODE_2⟧', ''))).toBe(false);
    expect(dom.window.document.querySelector('code')?.textContent).toBe('const name = `Ada`; // hello');
    expect(applyTranslation(snapshot, translated)).toBe(true);
    expect(dom.window.document.querySelectorAll('code span')).toHaveLength(3);
    expect(dom.window.document.querySelector('code')?.textContent).toBe('const name = `艾达`; // 你好');
    expect(restoreTranslation(snapshot)).toBe(true);
    snapshot.parts![1]!.node.data = 'updated';
    expect(applyTranslation(snapshot, translated)).toBe(false);
    expect(snapshot.parts![0]!.node.data).toBe('const name = ');
  });

  it('leaves code blocks with protected descendants untouched', () => {
    const dom = new JSDOM('<body><pre><code>const <span translate="no">name</span> = "Ada";</code></pre></body>');
    globalThis.NodeFilter = dom.window.NodeFilter;
    const result = collectPageText(dom.window.document);
    expect(result.units).toEqual([]);
    expect(result.unsupportedCodeBlocks).toBe(1);
  });

  it('skips editable regions but includes explicitly non-editable text', () => {
    const dom = new JSDOM(
      '<body><p contenteditable="true">Editable</p><p contenteditable="false">Readable</p><p translate="NO">Protected</p></body>',
    );
    globalThis.NodeFilter = dom.window.NodeFilter;
    expect(collectPageText(dom.window.document).units.map((unit) => unit.text)).toEqual(['Readable']);
  });

  it('ignores unmistakable ad containers while keeping navbars and main content', () => {
    const dom = new JSDOM(
      '<body><nav><a href="/docs">Docs</a></nav><ins class="adsbygoogle">Buy now</ins><div data-ad-slot="123">Sponsored Banner</div><p>Core article text</p></body>',
    );
    globalThis.NodeFilter = dom.window.NodeFilter;
    expect(collectPageText(dom.window.document).units.map((unit) => unit.text)).toEqual(['Docs', 'Core article text']);
  });

  it('splits rehype-pretty-code blocks per line, skips punctuation/blank lines, detects plaintext vs js, and keeps block comments together', () => {
    const html = `<body>
      <figure data-rehype-pretty-code-figure="">
        <div class="code-block-wrapper">
          <pre tabindex="0" data-language="text" class="code-block">
            <code data-language="text" style="display:grid">
              <span data-line=""><span># @researcher (sandbox-1)</span></span>
              <span data-line=""><span>-&gt; grep("retry", "src/webhooks/")</span></span>
              <span data-line=""><span>...</span></span>
              <span data-line=""> </span>
              <span data-line=""><span># @builder (worktree-2): checks board mid-task</span></span>
            </code>
          </pre>
        </div>
      </figure>
      <pre data-language="js"><code><span data-line=""><span>/* multi-line</span></span>\n<span data-line=""><span>   block comment */</span></span>\n<span data-line=""><span>const x = 1; // greeting</span></span>\n<span data-line=""><span>}</span></span></code></pre>
    </body>`;
    const dom = new JSDOM(html);
    globalThis.NodeFilter = dom.window.NodeFilter;
    const { units } = collectPageText(dom.window.document);

    expect(units).toEqual([
      { id: '0', text: '# @researcher (sandbox-1)', kind: 'text' },
      { id: '1', text: '-> grep("retry", "src/webhooks/")', kind: 'text' },
      { id: '2', text: '# @builder (worktree-2): checks board mid-task', kind: 'text' },
      {
        id: '3',
        text: '⟦SPARK_NODE_0⟧/* multi-line⟦SPARK_NODE_1⟧   block comment */⟦SPARK_NODE_2⟧',
        kind: 'code',
        lang: 'js',
      },
      { id: '4', text: 'const x = 1; // greeting', kind: 'code', lang: 'js' },
    ]);
  });
});
