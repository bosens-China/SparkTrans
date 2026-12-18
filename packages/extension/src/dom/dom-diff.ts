const ATOMIC_NS_TAGS = new Set(['svg', 'math']);

function isElement(node: ChildNode): node is Element {
  return node.nodeType === 1;
}

function isText(node: ChildNode): node is Text {
  return node.nodeType === 3;
}

function nodeKey(node: ChildNode): string | null {
  if (!isElement(node)) return null;
  if (node.tagName.toLowerCase() === 'img') {
    const src = node.getAttribute('src');
    return src ? `img:${src}` : null;
  }
  return null;
}

function syncAttributes(existing: Element, next: Element): void {
  const existingNames = existing.getAttributeNames();
  for (const name of existingNames) {
    if (!next.hasAttribute(name)) existing.removeAttribute(name);
  }
  for (const attr of next.attributes) {
    if (existing.getAttribute(attr.name) !== attr.value) {
      existing.setAttribute(attr.name, attr.value);
    }
  }
}

function canReuseElement(existing: Element, next: Element): boolean {
  if (existing.tagName !== next.tagName) return false;
  const tag = existing.tagName.toLowerCase();
  if (tag === 'img') {
    return existing.getAttribute('src') === next.getAttribute('src');
  }
  if (existing.classList.contains('code-block') || next.classList.contains('code-block')) {
    return existing.classList.contains('code-block') && next.classList.contains('code-block');
  }
  return true;
}

/**
 * Patches `existing` in-place to match `next` when compatible, returning the live node kept in DOM.
 * Preserves loaded `<img>`, highlighted `.code-block`, and unchanged subtrees without innerHTML resets.
 */
function patchNode(existing: ChildNode, next: ChildNode): ChildNode {
  if (isText(existing) && isText(next)) {
    if (existing.nodeValue !== next.nodeValue) existing.nodeValue = next.nodeValue;
    return existing;
  }

  if (!isElement(existing) || !isElement(next) || !canReuseElement(existing, next)) {
    existing.parentNode?.replaceChild(next, existing);
    return next;
  }

  const tag = existing.tagName.toLowerCase();
  if (ATOMIC_NS_TAGS.has(tag)) {
    if (existing.outerHTML === next.outerHTML) return existing;
    existing.parentNode?.replaceChild(next, existing);
    return next;
  }

  // Fast path: identical code block (including highlight spans and active copy button state).
  if (existing.classList.contains('code-block')) {
    const prevSig = existing.getAttribute('data-code-sig');
    const nextSig = next.getAttribute('data-code-sig');
    if (prevSig && prevSig === nextSig) return existing;

    // Streaming code block update: keep `.code-block` and `.code-header` mounted, only patch `<pre>` and metadata.
    const prevDeferred = existing.getAttribute('data-code-highlighted') === 'false';
    const nextDeferred = next.getAttribute('data-code-highlighted') === 'false';
    syncAttributes(existing, next);
    const prevLang = existing.querySelector(':scope > .code-header > .code-lang');
    const nextLang = next.querySelector(':scope > .code-header > .code-lang');
    if (prevLang && nextLang && prevLang.textContent !== nextLang.textContent) {
      prevLang.textContent = nextLang.textContent;
    }
    const prevPre = existing.querySelector(':scope > pre');
    const nextPre = next.querySelector(':scope > pre');
    if (prevPre && nextPre) {
      const prevCode = prevPre.querySelector('code');
      const nextCode = nextPre.querySelector('code');
      if (prevCode && nextCode && prevDeferred && nextDeferred) {
        if (prevCode.className !== nextCode.className) prevCode.className = nextCode.className;
        if (prevCode.textContent !== nextCode.textContent) prevCode.textContent = nextCode.textContent;
      } else {
        prevPre.replaceWith(nextPre);
      }
      return existing;
    }
  }

  syncAttributes(existing, next);
  reconcileChildren(existing, next);
  return existing;
}

/** Reconciles a contiguous slice of child nodes inside `parent` before `anchor` without replacing unchanged nodes. */
export function reconcileNodeRange(
  parent: Element,
  oldNodes: ChildNode[],
  nextNodes: ChildNode[],
  anchor: ChildNode | null,
): ChildNode[] {
  const pool = oldNodes.filter((node) => node.parentNode === parent);
  const keyedPool = new Map<string, ChildNode[]>();
  for (const node of pool) {
    const key = nodeKey(node);
    if (!key) continue;
    const bucket = keyedPool.get(key);
    if (bucket) bucket.push(node);
    else keyedPool.set(key, [node]);
  }

  const used = new Set<ChildNode>();
  const result: ChildNode[] = [];
  let poolCursor = 0;

  for (const nextNode of nextNodes) {
    let matched: ChildNode | undefined;
    const key = nodeKey(nextNode);
    if (key) {
      const bucket = keyedPool.get(key);
      while (bucket?.length) {
        const candidate = bucket.shift()!;
        if (!used.has(candidate)) {
          matched = candidate;
          break;
        }
      }
    }
    if (!matched) {
      while (poolCursor < pool.length && used.has(pool[poolCursor]!)) poolCursor++;
      if (poolCursor < pool.length) {
        const positional = pool[poolCursor]!;
        if (!nodeKey(positional) || nodeKey(positional) === key) {
          matched = positional;
          poolCursor++;
        }
      }
    }

    if (matched) {
      used.add(matched);
      const kept = patchNode(matched, nextNode);
      result.push(kept);
    } else {
      result.push(nextNode);
    }
  }

  // Remove old nodes that were not reused.
  for (const oldNode of pool) {
    if (!used.has(oldNode) && oldNode.parentNode === parent) {
      parent.removeChild(oldNode);
    }
  }

  // Place nodes in exact target order before `anchor` with minimal DOM moves.
  let cursor: ChildNode | null = anchor;
  for (let i = result.length - 1; i >= 0; i--) {
    const node = result[i]!;
    if (node.parentNode !== parent || node.nextSibling !== cursor) {
      parent.insertBefore(node, cursor);
    }
    cursor = node;
  }

  return result;
}

/** Reconciles all children of `existing` against `next` in place (React-style DOM diffing). */
export function reconcileChildren(existing: Element, next: Element): void {
  const oldNodes = Array.from(existing.childNodes);
  const nextNodes = Array.from(next.childNodes);
  reconcileNodeRange(existing, oldNodes, nextNodes, null);
}
