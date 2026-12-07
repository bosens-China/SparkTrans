import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';
import { translationMessages } from '@/src/core/prompt';
import { parseTranslations } from '@/src/dom/response';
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
    const wire = translationMessages('one_click', '', units)[1]!.content;
    expect(wire).toContain('<p id="0">Hello <a id="0/1">world</a></p>');
    expect(wire).not.toMatch(/href|private|SPARK_NODE/);
    expect(units[1]?.kind).toBe('code');
    const first = nodes.get('0')!;
    const results = parseTranslations('{"id":"0/1","value":"世界"}\n{"id":"0","value":"你好 "}', units);
    expect(applyTranslation(first, results.get('0')!)).toBe(true);
    expect(dom.window.document.querySelector('p')?.textContent).toBe('你好 世界');
    expect(dom.window.document.querySelector('a')?.getAttribute('href')).toBe('/docs');
    link.dispatchEvent(new dom.window.MouseEvent('click', { cancelable: true }));
    expect(clicked).toHaveBeenCalledOnce();
    expect(dom.window.document.querySelector('a')).toBe(link);
    first.parts![1]!.node.data = 'changed by page';
    expect(restoreTranslation(first)).toBe(true);
    expect(dom.window.document.querySelector('p')?.textContent).toBe('Hello changed by page');
  });

  it('addresses text on both sides of nested tags and escapes HTML-looking text', () => {
    const dom = new JSDOM(
      '<p class="secret">Read <strong><a href="/private">guide</a></strong> &lt;x&gt;.<span hidden>hidden</span></p>',
    );
    globalThis.NodeFilter = dom.window.NodeFilter;
    const { units, nodes } = collectPageText(dom.window.document);
    const html = translationMessages('one_click', '', units)[1]!.content;
    expect(html).toContain('<span id="0">Read </span>');
    expect(html).toContain('<a id="0/1">guide</a>');
    expect(html).toContain('<span id="0/2"> &lt;x&gt;.</span>');
    expect(html).not.toMatch(/private|secret|hidden/);
    const result = parseTranslations('{"id":"0/2","value":"。"}\n{"id":"0","value":"阅读"}', units);
    expect(applyTranslation(nodes.get('0')!, result.get('0')!)).toBe(true);
    expect(dom.window.document.querySelector('p')!.textContent).toBe('阅读guide。hidden');
  });

  it('keeps model-only wrappers out of the live DOM during collection, translation and restoration', () => {
    const { window } = new JSDOM('<p>Read <a href="/docs">the guide</a> today</p>');
    globalThis.NodeFilter = window.NodeFilter;
    const paragraph = window.document.querySelector('p')!;
    const observer = new window.MutationObserver(() => {});
    observer.observe(window.document.body, { childList: true, attributes: true, subtree: true });

    const { units, nodes } = collectPageText(window.document);
    const html = translationMessages('one_click', '', units)[1]!.content;
    expect(html).toContain('<span id="0">Read </span>');
    expect(html).toContain('<span id="0/2"> today</span>');
    const result = parseTranslations(
      '{"id":"0","value":"阅读"}\n{"id":"0/1","value":"指南"}\n{"id":"0/2","value":"（今天）"}',
      units,
    );
    const snapshot = nodes.get('0')!;
    expect(applyTranslation(snapshot, result.get('0')!)).toBe(true);
    expect(paragraph.innerHTML).toBe('阅读<a href="/docs">指南</a>（今天）');
    expect(restoreTranslation(snapshot)).toBe(true);
    expect(paragraph.innerHTML).toBe('Read <a href="/docs">the guide</a> today');
    expect(observer.takeRecords()).toHaveLength(0);
    observer.disconnect();
  });

  it('skips code blocks when translateCodeBlocks is false', () => {
    const dom = new JSDOM('<body><p>Hello</p><pre><code>const x = 1;</code></pre></body>');
    globalThis.NodeFilter = dom.window.NodeFilter;
    const { units } = collectPageText(dom.window.document, { translateCodeBlocks: false });
    expect(units).toEqual([{ id: '0', text: 'Hello', kind: 'text', html: '<p id="0">Hello</p>', path: [0] }]);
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
    const translated = JSON.stringify(['const name = ', '`艾达`', '; // 你好']);
    expect(applyTranslation(snapshot, JSON.stringify(['missing segments']))).toBe(false);
    expect(dom.window.document.querySelector('code')?.textContent).toBe('const name = `Ada`; // hello');
    expect(applyTranslation(snapshot, translated)).toBe(true);
    expect(dom.window.document.querySelectorAll('code span')).toHaveLength(3);
    expect(dom.window.document.querySelector('code')?.textContent).toBe('const name = `艾达`; // 你好');
    expect(restoreTranslation(snapshot)).toBe(true);
    snapshot.parts![1]!.node.data = 'updated';
    expect(applyTranslation(snapshot, translated)).toBe(false);
    expect(snapshot.parts![0]!.node.data).toBe('const name = ');
  });

  it('skips protected descendants inside code blocks individually without dropping the rest', () => {
    const dom = new JSDOM('<body><pre><code>const <span translate="no">name</span> = "Ada";</code></pre></body>');
    globalThis.NodeFilter = dom.window.NodeFilter;
    const result = collectPageText(dom.window.document);
    expect(result.units).toHaveLength(1);
    expect(result.units[0]?.kind).toBe('code');
    expect(result.units[0]?.text).toBe(JSON.stringify(['const ', ' = "Ada";']));
    expect(result.units[0]?.html).not.toContain('name');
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

  it('splits multi-line code blocks per line and skips whitespace-only lines', () => {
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

    expect(units.map(({ id, text, kind }) => ({ id, text, kind }))).toEqual([
      { id: '0', text: '# @researcher (sandbox-1)', kind: 'code' },
      { id: '1', text: '-> grep("retry", "src/webhooks/")', kind: 'code' },
      { id: '2', text: '...', kind: 'code' },
      { id: '3', text: '# @builder (worktree-2): checks board mid-task', kind: 'code' },
      { id: '4', text: '/* multi-line', kind: 'code' },
      { id: '5', text: '   block comment */', kind: 'code' },
      { id: '6', text: 'const x = 1; // greeting', kind: 'code' },
      { id: '7', text: '}', kind: 'code' },
    ]);
  });

  it('collects inline code, standalone URLs, and numeric/symbol text nodes for the LLM, while skipping whitespace-only pages', () => {
    const dom = new JSDOM(
      '<body><p>Run <code>/swarm Add retries</code> now</p><p>https://example.com/docs</p><p>42</p><p>---</p></body>',
    );
    globalThis.NodeFilter = dom.window.NodeFilter;
    const { units } = collectPageText(dom.window.document);
    expect(units.map((unit) => unit.text)).toEqual([
      JSON.stringify(['Run ', '/swarm Add retries', ' now']),
      'https://example.com/docs',
      '42',
      '---',
    ]);
    expect(units[0]?.html).toContain('<code id="1">/swarm Add retries</code>');
    expect(translationMessages('one_click', '', units)[1]?.content).toContain(
      '<code id="0/1">/swarm Add retries</code>',
    );

    const blankDom = new JSDOM('<body><p>   \n  </p><pre><code>  \n </code></pre></body>');
    expect(collectPageText(blankDom.window.document).units).toEqual([]);
  });

  it('excludes non-translatable media, embed, template, and math formula containers', () => {
    const dom = new JSDOM(
      `<body>
        <p>Intro</p>
        <video>No video</video>
        <audio>No audio</audio>
        <canvas>No canvas</canvas>
        <object>No object</object>
        <embed src="demo.swf">
        <template><p>Template text</p></template>
        <svg><text>Chart</text></svg>
        <span class="katex"><span class="katex-mathml"><math><semantics><mrow><mi>E</mi></mrow><annotation encoding="application/x-tex">E = mc^2</annotation></semantics></math></span></span>
        <mjx-container><math><mi>x</mi></math></mjx-container>
        <div aria-hidden="TRUE">Hidden upper</div>
        <p>Outro</p>
      </body>`,
    );
    globalThis.NodeFilter = dom.window.NodeFilter;
    expect(collectPageText(dom.window.document).units.map((unit) => unit.text)).toEqual(['Intro', 'Outro']);
  });

  it('wraps one-click batches with outer semantic parent tags while skipping generic div wrappers', () => {
    const dom = new JSDOM(
      '<body><nav><p>Home</p></nav><main><div class="wrap"><article><h2>Title</h2><p>Body</p></article></div></main><footer><p>Terms</p></footer></body>',
    );
    globalThis.NodeFilter = dom.window.NodeFilter;
    const { units } = collectPageText(dom.window.document);
    const fullWire = translationMessages('one_click', '', units)[1]!.content;
    expect(fullWire).toBe(
      [
        '<nav>',
        '<p id="0">Home</p>',
        '</nav>',
        '<main>',
        '<article>',
        '<h2 id="1">Title</h2>',
        '<p id="2">Body</p>',
        '</article>',
        '</main>',
        '<footer>',
        '<p id="3">Terms</p>',
        '</footer>',
      ].join('\n'),
    );
    // Even when split into a sub-batch, outer semantic tags remain balanced around the slice.
    const splitWire = translationMessages('one_click', '', [units[2]!])[1]!.content;
    expect(splitWire).toBe(['<main>', '<article>', '<p id="2">Body</p>', '</article>', '</main>'].join('\n'));
  });
  it('computes paths for flat lists with a linear number of sibling reads per scan', () => {
    const count = 1000;
    const { window } = new JSDOM('<ul>' + '<li>Item</li>'.repeat(count) + '</ul>');
    const { document } = window;
    globalThis.NodeFilter = window.NodeFilter;
    const previous = vi.spyOn(window.Element.prototype, 'previousElementSibling', 'get');
    const next = vi.spyOn(window.Element.prototype, 'nextElementSibling', 'get');
    const { units } = collectPageText(document);
    expect(units.map(({ path }) => path)).toEqual(Array.from({ length: count }, (_, index) => [0, index]));
    expect(previous.mock.calls.length + next.mock.calls.length).toBeLessThan(count * 3);
    const first = document.querySelector('li')!;
    first.parentElement!.append(first);
    expect(collectPageText(document, { roots: [first] }).units[0]!.path).toEqual([0, count - 1]);
  });

  it('assigns IDs only to nodes with their own collected text', () => {
    const { window } = new JSDOM('<article><p><strong><em>first</em></strong><i>second</i></p></article>');
    globalThis.NodeFilter = window.NodeFilter;
    const wire = translationMessages('one_click', '', collectPageText(window.document).units)[1]!.content;
    expect(wire).toContain('<p><strong><em id="0">first</em></strong><i id="0/1">second</i></p>');
  });
});
