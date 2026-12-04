import katex from 'katex';
import { Marked, type Token, type Tokens } from 'marked';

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

function extractFootnotes(markdown: string): { body: string; definitions: Map<string, string> } {
  const definitions = new Map<string, string>();
  const bodyLines: string[] = [];
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  let fence: string | null = null;
  let mathFence: '$$' | '\\]' | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const marker = line.match(/^\s*(`{3,}|~{3,})/)?.[1];
    if (!mathFence && marker) {
      if (!fence) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length && line.trim() === marker) fence = null;
      bodyLines.push(line);
      continue;
    }
    if (!fence) {
      if (!mathFence && /^\s*\$\$/.test(line) && (line.match(/\$\$/g)?.length ?? 0) === 1) mathFence = '$$';
      else if (!mathFence && /^\s*\\\[/.test(line) && !line.includes('\\]')) mathFence = '\\]';
      else if (mathFence && line.includes(mathFence)) mathFence = null;
    }

    if (!fence && !mathFence) {
      const defMatch = /^\[\^([^\s\]]+)\]:[ \t]*(.*)$/.exec(line);
      if (defMatch) {
        const id = defMatch[1]!;
        const defLines = [defMatch[2]!];
        while (i + 1 < lines.length) {
          const next = lines[i + 1]!;
          const cont = /^(?: {2,}|\t)(.*)$/.exec(next);
          if (cont) {
            defLines.push(cont[1]!);
            i++;
            continue;
          }
          if (next.trim() === '' && i + 2 < lines.length && /^(?: {2,}|\t)/.test(lines[i + 2]!)) {
            defLines.push('');
            i++;
            continue;
          }
          break;
        }
        definitions.set(id, defLines.join('\n').trim());
        continue;
      }
    }
    bodyLines.push(line);
  }

  return { body: bodyLines.join('\n'), definitions };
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
  const { body, definitions } = extractFootnotes(markdown);
  const referencedOrder: string[] = [];
  const refCounts = new Map<string, number>();

  const parser = new Marked({ gfm: true });
  parser.use({
    extensions: [
      {
        name: 'mathBlock',
        level: 'block',
        start(src) {
          const match = src.match(/^[ \t]*(?:\$\$|\\\[)/m);
          return match?.index;
        },
        tokenizer(src) {
          const match =
            /^[ \t]*\$\$([\s\S]+?)\$\$(?:[ \t]*\n+|[ \t]*$)/.exec(src) ??
            /^[ \t]*\\\[([\s\S]+?)\\\](?:[ \t]*\n+|[ \t]*$)/.exec(src);
          if (!match) return undefined;
          return { type: 'mathBlock', raw: match[0], text: match[1]!.trim() };
        },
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
        name: 'footnoteRef',
        level: 'inline',
        start(src) {
          const idx = src.indexOf('[^');
          return idx >= 0 ? idx : undefined;
        },
        tokenizer(src) {
          const match = /^\[\^([^\s\]]+)\](?!:)/.exec(src);
          if (!match) return undefined;
          const id = match[1]!;
          if (!definitions.has(id)) return undefined;
          let num = referencedOrder.indexOf(id) + 1;
          if (num === 0) {
            referencedOrder.push(id);
            num = referencedOrder.length;
          }
          const count = (refCounts.get(id) ?? 0) + 1;
          refCounts.set(id, count);
          const refId = count === 1 ? `fnref-${num}` : `fnref-${num}-${count}`;
          return { type: 'footnoteRef', raw: match[0], num, refId };
        },
        renderer(token) {
          const num = Number(token.num);
          const refId = String(token.refId);
          return `<sup class="footnote-ref"><a href="#fn-${num}" id="${refId}" data-footnote-ref>${num}</a></sup>`;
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

  const bodyHtml = await parser.parse(body);
  if (!referencedOrder.length) return bodyHtml;

  const items: string[] = [];
  for (let i = 0; i < referencedOrder.length; i++) {
    const id = referencedOrder[i]!;
    const num = i + 1;
    const rawDef = definitions.get(id) ?? '';
    const backref = `<a href="#fnref-${num}" class="footnote-backref" aria-label="返回正文">↩&#xFE0E;</a>`;
    const defHtml = rawDef.includes('\n')
      ? `${await parser.parse(rawDef)}${backref}`
      : `${await parser.parseInline(rawDef)} ${backref}`;
    items.push(`<li id="fn-${num}">${defHtml}</li>`);
  }
  return `${bodyHtml}<section class="footnotes"><ol>${items.join('')}</ol></section>\n`;
}
