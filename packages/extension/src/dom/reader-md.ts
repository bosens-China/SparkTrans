import katex from 'katex';
import { Marked, type Token, type Tokens } from 'marked';
import markedCjkFriendly from 'marked-cjk-friendly';
import markedFootnote, { type FootnoteRef, type Footnotes } from 'marked-footnote';
import { mathBlockTokenizer } from './markdown';

const ALERT_LABELS = {
  note: '备注',
  tip: '提示',
  important: '重要',
  warning: '注意',
  caution: '警告',
} as const;

type AlertKind = keyof typeof ALERT_LABELS;

function renderMath(tex: string, displayMode: boolean): string {
  const rendered = katex.renderToString(tex, {
    displayMode,
    throwOnError: false,
    output: 'mathml',
    strict: 'ignore',
  });
  // Strip <annotation> and unwrap <semantics> so DOMPurify never leaks raw TeX text.
  const cleaned = rendered
    .replace(/<annotation\b[^>]*>[\s\S]*?<\/annotation>/gi, '')
    .replace(/<\/?semantics\b[^>]*>/gi, '');
  return displayMode ? `<div class="math-block">${cleaned}</div>` : `<span class="math-inline">${cleaned}</span>`;
}

function stripAlertPrefix(tokens: Token[]): { kind: AlertKind; bodyTokens: Token[] } | null {
  const first = tokens[0];
  if (!first || first.type !== 'paragraph' || !first.tokens?.length) return null;
  const firstInline = first.tokens[0];
  if (!firstInline || firstInline.type !== 'text') return null;
  const match = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]*\n|[ \t]*$)/i.exec(firstInline.text);
  if (!match) return null;

  const kind = match[1]!.toLowerCase() as AlertKind;
  const remainder = firstInline.text.slice(match[0].length);
  const updatedInlines = remainder
    ? [{ ...firstInline, text: remainder, raw: remainder }, ...first.tokens.slice(1)]
    : first.tokens.slice(1);
  const bodyTokens = updatedInlines.length
    ? [{ ...first, tokens: updatedInlines }, ...tokens.slice(1)]
    : tokens.slice(1).filter((token, index) => !(index === 0 && token.type === 'space'));
  return { kind, bodyTokens };
}

/** Parses Markdown with KaTeX MathML, GitHub Alerts, footnotes, and `==highlight==` extensions. */
export async function parseReaderMarkdown(markdown: string): Promise<string> {
  const parser = new Marked({ gfm: true }, markedCjkFriendly());
  parser.use({
    extensions: [
      {
        ...mathBlockTokenizer,
        renderer(token) {
          return `${renderMath(String(token.text ?? ''), true)}\n`;
        },
      },
      {
        name: 'mathInline',
        level: 'inline',
        start(src) {
          const match = src.match(/(?:^|[^\\])(\$|\\\()/);
          if (!match || match.index === undefined) return undefined;
          return match.index + match[0].length - match[1]!.length;
        },
        tokenizer(src) {
          const match = /^\\\(([^\n]+?)\\\)/.exec(src) ?? /^\$(?!\s|\$)((?:\\\$|[^$\n])+?)(?<!\s)\$(?!\d)/.exec(src);
          if (!match) return undefined;
          return { type: 'mathInline', raw: match[0], text: match[1]!.trim() };
        },
        renderer(token) {
          return renderMath(String(token.text ?? ''), false);
        },
      },
      {
        name: 'highlightMark',
        level: 'inline',
        start(src) {
          const idx = src.indexOf('==');
          return idx >= 0 ? idx : undefined;
        },
        tokenizer(src) {
          const match = /^==([^\n=](?:[^\n]*?[^\n=])?)==/.exec(src);
          if (!match) return undefined;
          return { type: 'highlightMark', raw: match[0], tokens: this.lexer.inlineTokens(match[1]!) };
        },
        renderer(token) {
          return `<mark>${this.parser.parseInline(token.tokens ?? [])}</mark>`;
        },
      },
    ],
    renderer: {
      blockquote({ tokens }: Tokens.Blockquote) {
        const alert = stripAlertPrefix(tokens);
        if (!alert) return `<blockquote>\n${this.parser.parse(tokens)}</blockquote>\n`;
        const content = this.parser.parse(alert.bodyTokens);
        return `<div class="markdown-alert markdown-alert-${alert.kind}"><p class="markdown-alert-title">${ALERT_LABELS[alert.kind]}</p>${content}</div>\n`;
      },
    },
  });

  // Register the footnote tokenizer first in block precedence, including documents starting with math.
  parser.use(markedFootnote());
  parser.use({
    extensions: [
      {
        name: 'footnoteRef',
        renderer(token) {
          const { id, index } = token as FootnoteRef;
          const refId = index ? `fnref-${id}-${index + 1}` : `fnref-${id}`;
          return `<sup class="footnote-ref"><a href="#fn-${id}" id="${refId}" data-footnote-ref>${id}</a></sup>`;
        },
      },
      {
        name: 'footnotes',
        renderer(token) {
          const { items } = token as Footnotes;
          if (!items.length) return '';
          const notes = items.map(({ refs, content }) => {
            const id = refs[0]!.id;
            const backref = `<a href="#fnref-${id}" class="footnote-backref" aria-label="返回正文">↩&#xFE0E;</a>`;
            return `<li id="fn-${id}">${this.parser.parse(content)} ${backref}</li>`;
          });
          return `<section class="footnotes"><ol>${notes.join('')}</ol></section>\n`;
        },
      },
    ],
  });
  return parser.parse(markdown);
}
