import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { extractArticle } from '@/src/dom/extract';

describe('extractArticle', () => {
  it('extracts markdown with absolute image and link URLs without mutating the page', () => {
    const dom = new JSDOM(
      '<title>Guide</title><main><h1>Guide</h1><p>Read <a href="/docs">the docs</a>.</p><img src="/a.png" alt="Example"><pre><code>const x = 1;</code></pre><script>bad()</script></main>',
      { url: 'https://example.com/post' },
    );
    const result = extractArticle(dom.window.document);
    expect(result.markdown).toContain('https://example.com/docs');
    expect(result.markdown).toContain('https://example.com/a.png');
    expect(result.markdown).toContain('const x = 1;');
    expect(result.markdown).not.toContain('bad()');
    expect(dom.window.document.querySelector('script')).not.toBeNull();
  });

  it('keeps table and list structure while ignoring selection and hidden fallback content', () => {
    const dom = new JSDOM(
      '<title>Guide</title><main><p>First paragraph</p><p>Second paragraph</p><ul><li>One</li><li>Two</li></ul><table><thead><tr><th>Name</th><th>Value</th></tr></thead><tbody><tr><td>A</td><td>1</td></tr></tbody></table><p hidden>Secret</p></main>',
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
    expect(result.markdown).not.toContain('Secret');
  });

  it('preserves code language and resolves article links without altering the DOM', () => {
    const dom = new JSDOM(
      '<title>Guide</title><main><pre><code class="language-js">const name = "Ada";\n</code></pre><p><a href="../other">Other</a></p></main>',
      { url: 'https://example.com/docs/page' },
    );
    const result = extractArticle(dom.window.document);
    expect(result.markdown).toContain('```js');
    expect(result.markdown).toContain('https://example.com/other');
    expect(dom.window.document.querySelector('code')?.className).toBe('language-js');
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
});
