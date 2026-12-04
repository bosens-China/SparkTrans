// Build from collected text nodes only. Copying a subtree would also include excluded text and page attributes.
const semanticTags = new Set(
  'p a strong em b i u s del mark small sub sup span h1 h2 h3 h4 h5 h6 blockquote li ul ol dl dt dd th td caption figcaption label button code pre div section article aside nav header footer main time'.split(
    ' ',
  ),
);

export function simplifiedHtml(root: Element, nodes: Text[]): string {
  const doc = root.ownerDocument;
  const copies = new Map<Element, HTMLElement>();
  const copy = (source: Element): HTMLElement => {
    const existing = copies.get(source);
    if (existing) return existing;
    const element = doc.createElement(semanticTags.has(source.localName) ? source.localName : 'span');
    copies.set(source, element);
    if (source !== root) copy(source.parentElement!).append(element);
    return element;
  };
  const counts = new Map<Element, number>();
  for (const node of nodes) {
    const owner = node.parentElement!;
    counts.set(owner, (counts.get(owner) ?? 0) + 1);
  }
  nodes.forEach((node, index) => {
    const owner = node.parentElement!;
    const parent = copy(owner);
    let target = parent;
    if (counts.get(owner)! > 1) {
      target = doc.createElement('span');
      parent.append(target);
    }
    target.id = String(index);
    target.append(doc.createTextNode(node.data));
  });
  let group = 0;
  for (const element of copies.values()) {
    if (!element.id) element.id = `g${group++}`;
  }
  return copies.get(root)!.outerHTML;
}
