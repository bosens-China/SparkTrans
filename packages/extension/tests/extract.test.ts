import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { extractArticle } from '@/src/dom/extract';

describe('extractArticle', () => {
  it('extracts markdown with absolute image and link URLs and code language without mutating the page', () => {
    const dom = new JSDOM(
      '<title>Guide</title><main><h1>Guide</h1><p>Read <a href="/docs">the docs</a> and <a href="../other">Other</a>.</p><img src="/a.png" alt="Example"><pre><code class="language-js">const x = 1;\n</code></pre><script>bad()</script></main>',
      { url: 'https://example.com/docs/page' },
    );
    const result = extractArticle(dom.window.document);
    expect(result.markdown).toContain('https://example.com/docs');
    expect(result.markdown).toContain('https://example.com/other');
    expect(result.markdown).toContain('https://example.com/a.png');
    expect(result.markdown).toContain('```js');
    expect(result.markdown).toContain('const x = 1;');
    expect(result.markdown).not.toContain('bad()');
    expect(dom.window.document.querySelector('script')).not.toBeNull();
    expect(dom.window.document.querySelector('code')?.className).toBe('language-js');
  });

  it('preserves literal math placeholders in source text and links alongside a real formula', () => {
    const { document } = new JSDOM(
      '<main><p>SPARKMATH0TOKEN <a href="/SPARKMATH0TOKEN">示例</a></p><math><semantics><mi>x</mi><annotation encoding="application/x-tex">x+y</annotation></semantics></math></main>',
      { url: 'https://example.com' },
    ).window;
    const { markdown } = extractArticle(document);
    expect(markdown).toContain('SPARKMATH0TOKEN');
    expect(markdown).toContain('https://example.com/SPARKMATH0TOKEN');
    expect(markdown.match(/\$x\+y\$/g)).toHaveLength(1);
  });

  it('keeps table and list structure while ignoring selection', () => {
    const dom = new JSDOM(
      '<title>Guide</title><main><p>First paragraph</p><p>Second paragraph</p><ul><li>One</li><li>Two</li></ul><table><thead><tr><th>Name</th><th>Value</th></tr></thead><tbody><tr><td>A</td><td>1</td></tr></tbody></table></main>',
      { url: 'https://example.com/post' },
    );
    const range = dom.window.document.createRange();
    range.selectNodeContents(dom.window.document.querySelector('p')!);
    dom.window.getSelection()!.addRange(range);
    const result = extractArticle(dom.window.document);
    expect(result.markdown).toContain('First paragraph');
    expect(result.markdown).toContain('Second paragraph');
    expect(result.markdown).toContain('| Name');
    expect(result.markdown).toContain('One');
  });

  it('falls back to full-body mdream conversion when a page has no main landmark or headings', () => {
    const dom = new JSDOM(
      '<title>Simple</title><body><div><p>Just a paragraph with <a href="../other">link</a></p></div></body>',
      { url: 'https://example.com/docs/page' },
    );
    const result = extractArticle(dom.window.document);
    expect(result.fallback).toBe(true);
    expect(result.markdown).toContain('Just a paragraph with');
    expect(result.markdown).toContain('https://example.com/other');
  });

  it.each(['main', 'div'])('filters hidden subtrees before converting a %s', (tag) => {
    const { document } = new JSDOM(`<style>.private { display: none }</style>
      <${tag}><p>Visible paragraph</p><section hidden>Secret A</section>
      <div aria-hidden="true"><p>Secret B</p></div><span class="private">Secret C</span>
      <span style="visibility:hidden">Secret D</span><span style="opacity:0">Secret E</span>
      <details><summary>Public summary</summary>Secret F</details></${tag}>`).window;
    const original = document.body.innerHTML;
    const result = extractArticle(document);
    expect(result.fallback).toBe(tag === 'div');
    expect(result.markdown).toContain('Visible paragraph');
    expect(result.markdown).toContain('Public summary');
    expect(result.markdown).not.toContain('Secret');
    expect(document.body.innerHTML).toBe(original);
  });

  it('retains article introductions and images without alt text', () => {
    const { document } = new JSDOM(
      '<article><p>Introduction</p><h2>Diagram</h2><img src="map.png"></article><article><p>Next story</p></article>',
      { url: 'https://example.com/docs/page' },
    ).window;
    expect(extractArticle(document).markdown).toMatch(
      /Introduction[\s\S]*## Diagram[\s\S]*!\[\]\(https:\/\/example\.com\/docs\/map\.png\)[\s\S]*Next story/,
    );
  });

  it('preserves KaTeX and MathJax formulas cleanly without duplication or escaping', () => {
    const { document } = new JSDOM(
      `<main>
        <p>Inline <span class="katex"><span class="katex-mathml"><math><semantics><mrow><mi>E</mi></mrow><annotation encoding="application/x-tex">E = mc^2</annotation></semantics></math></span><span class="katex-html" aria-hidden="true">E=mc2</span></span> and <mjx-container><math><semantics><mrow></mrow><annotation encoding="application/x-tex">a_1 + b_2</annotation></semantics></math></mjx-container>.</p>
        <span class="katex-display"><span class="katex"><span class="katex-mathml"><math display="block"><semantics><mrow></mrow><annotation encoding="application/x-tex">\\int_0^1 x^2 dx = \\frac{1}{3}</annotation></semantics></math></span><span class="katex-html" aria-hidden="true">visual</span></span></span>
      </main>`,
      { url: 'https://example.com/math' },
    ).window;
    const { markdown } = extractArticle(document);
    expect(markdown).toContain('$E = mc^2$');
    expect(markdown).toContain('$a_1 + b_2$');
    expect(markdown).toContain('$$\n\\int_0^1 x^2 dx = \\frac{1}{3}\n$$');
    expect(markdown).not.toContain('E=mc2');
    expect(markdown).not.toContain('visual');
    expect(markdown).not.toContain('a\\_1');
  });

  it('drops non-content media, canvas, svg, and embed fallback text', () => {
    const { document } = new JSDOM(
      `<body>
        <p>Main story</p>
        <video>No video support</video>
        <audio>No audio support</audio>
        <canvas>No canvas support</canvas>
        <svg><text>Decorative SVG</text></svg>
        <object>No plugin</object>
      </body>`,
      { url: 'https://example.com/media' },
    ).window;
    const { markdown } = extractArticle(document);
    expect(markdown).toContain('Main story');
    expect(markdown).not.toMatch(/No video|No audio|No canvas|Decorative SVG|No plugin/);
  });
  it('uses readable text for SVG MathJax without TeX and keeps decorative SVG out', () => {
    const { document } = new JSDOM(
      '<main><p>A<mjx-container><svg aria-label="朗读说明"><title>备用标题</title></svg></mjx-container>B</p><mjx-container display="true"><svg><desc>公式描述</desc></svg></mjx-container><mjx-container><svg/></mjx-container><svg><title>装饰图</title></svg></main>',
    ).window;
    const { markdown } = extractArticle(document);
    expect(markdown).toContain('A[公式：朗读说明]B');
    expect(markdown).toContain('[公式：公式描述]');
    expect(markdown).toContain('[公式]');
    expect(markdown).not.toMatch(/装饰图|备用标题|\$/);
  });
});

it('preserves blank lines inside code fences on pages containing formulas', () => {
  const code = 'first\n\n\n\nlast';
  const { document } = new JSDOM(
    `<main><pre><code>${code}</code></pre><math display="block"><annotation encoding="application/x-tex">x</annotation></math></main>`,
  ).window;
  const { markdown } = extractArticle(document);
  expect(markdown).toContain(code);
  expect(markdown).toContain('$$\nx\n$$');
});
