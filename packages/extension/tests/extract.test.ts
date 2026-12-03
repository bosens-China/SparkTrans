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

  it('preserves common MathJax and KaTeX source instead of removing formulas', () => {
    const dom = new JSDOM(
      '<title>Formula</title><main><p>Inline <span class="katex"><math><semantics><annotation encoding="application/x-tex">x^2</annotation></semantics></math></span></p><script type="math/tex; mode=display">\\frac{a}{b}=c</script></main>',
      { url: 'https://example.com/' },
    );
    const result = extractArticle(dom.window.document);
    expect(result.markdown).toContain('$x^2$');
    expect(result.markdown).toContain('$$');
    expect(result.markdown).toContain('\\frac{a}{b}=c');
    expect(dom.window.document.querySelector('script')).not.toBeNull();
  });
});
