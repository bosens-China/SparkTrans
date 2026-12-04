import hljs from 'highlight.js/lib/common';

const decode = (value: string) =>
  value.replace(
    /&(amp|lt|gt|quot|#x27|#39);/g,
    (entity) =>
      ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#x27;': "'", '&#39;': "'" })[entity] ?? entity,
  );

function stringStructure(value: string): string {
  let result = '';
  for (let i = 0; i < value.length; i++) {
    const rest = value.slice(i);
    if (rest.startsWith('${') || rest.startsWith('#{') || rest.startsWith('$(')) {
      const open = rest[1]!;
      const close = open === '{' ? '}' : ')';
      let depth = 1;
      let end = i + 2;
      while (end < value.length && depth) {
        if (value[end] === open) depth++;
        if (value[end] === close) depth--;
        end++;
      }
      result += value.slice(i, end);
      i = end - 1;
      continue;
    }
    const placeholder = rest.match(
      /^https?:\/\/[^\s"'`<>]+|^[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}|^\{[^{}\r\n]*\}|^\$[A-Za-z_][\w]*|^%(?:\([^)]+\)|\d+\$)?[-+ #0]*(?:\d+|\*)?(?:\.(?:\d+|\*))?[a-zA-Z%]/,
    )?.[0];
    if (placeholder) {
      result += placeholder;
      i += placeholder.length - 1;
      continue;
    }
    const escape = rest.match(/^\\(?:u\{[\da-fA-F]+\}|u[\da-fA-F]{4}|x[\da-fA-F]{2}|[\s\S])/)?.[0];
    if (escape) {
      result += escape;
      i += escape.length - 1;
      continue;
    }
    if (/['"`\n\r]/.test(value[i]!)) result += value[i];
  }
  return result;
}

function structure(html: string): string {
  const modes: ('code' | 'string' | 'comment')[] = ['code'];
  let result = '';
  for (const token of html.match(/<span class="[^"]*">|<\/span>|[^<]+/g) ?? []) {
    if (token.startsWith('<span')) {
      const previous = modes.at(-1)!;
      const mode = token.includes('hljs-subst')
        ? 'code'
        : token.includes('hljs-string')
          ? 'string'
          : token.includes('hljs-comment')
            ? 'comment'
            : previous;
      modes.push(mode);
      if (mode !== previous) result += `⟨${mode}⟩`;
    } else if (token === '</span>') {
      const previous = modes.pop();
      if (previous !== modes.at(-1)) result += `⟨/${previous}⟩`;
    } else {
      const value = decode(token);
      const mode = modes.at(-1);
      if (mode === 'code') result += value;
      else if (mode === 'string') result += stringStructure(value);
      else
        result += (
          value.match(
            /https?:\/\/[^\s"'`<>]+|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}|`[^`]*`|\/\*|\*\/|\/\/|<!--|-->|--|#|\n|\r/g,
          ) ?? []
        ).join('');
    }
  }
  return result;
}

function splitFence(value: string): { outer: string; code: string; language: string } {
  const match = value.match(/^(\s*(?:`{3,}|~{3,})([^\s`~]*)[^\n]*\n)([\s\S]*?)(\n\s*(?:`{3,}|~{3,})[ \t]*(?:\n)?)$/);
  return match
    ? { outer: match[1]! + '\0' + match[4]!, code: match[3]!, language: match[2]! }
    : { outer: '', code: value, language: '' };
}

export function codeIsSafe(original: string, translated: string, preferredLanguage?: string): boolean {
  const removeMarkers = (value: string) => value.replace(/⟦SPARK_NODE_\d+⟧/g, '');
  const from = splitFence(removeMarkers(original));
  const to = splitFence(removeMarkers(translated));
  if (from.outer !== to.outer) return false;
  if (from.code === to.code) return true;
  try {
    const detected =
      from.language && hljs.getLanguage(from.language)
        ? from.language
        : preferredLanguage && hljs.getLanguage(preferredLanguage)
          ? preferredLanguage
          : hljs.highlightAuto(from.code).language;
    if (!detected) return false;
    return (
      structure(hljs.highlight(from.code, { language: detected }).value) ===
      structure(hljs.highlight(to.code, { language: detected }).value)
    );
  } catch {
    return false;
  }
}
