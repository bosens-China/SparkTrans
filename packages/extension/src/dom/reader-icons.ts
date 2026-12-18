export type ReaderIconName =
  | 'copy'
  | 'check'
  | 'x'
  | 'refresh'
  | 'appearance'
  | 'toc'
  | 'stop'
  | 'sun'
  | 'moon'
  | 'monitor'
  | 'retry'
  | 'alert'
  | 'zoomIn'
  | 'zoomOut';

type SvgSpec = Array<{ tag: 'path' | 'rect' | 'circle' | 'line'; attrs: Record<string, string> }>;

const SVG_NS = 'http://www.w3.org/2000/svg';

const ICON_SPECS: Record<ReaderIconName, SvgSpec> = {
  copy: [
    { tag: 'rect', attrs: { width: '14', height: '14', x: '8', y: '8', rx: '2', ry: '2' } },
    { tag: 'path', attrs: { d: 'M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2' } },
  ],
  check: [{ tag: 'path', attrs: { d: 'M20 6 9 17l-5-5' } }],
  x: [
    { tag: 'path', attrs: { d: 'M18 6 6 18' } },
    { tag: 'path', attrs: { d: 'm6 6 12 12' } },
  ],
  refresh: [
    { tag: 'path', attrs: { d: 'M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8' } },
    { tag: 'path', attrs: { d: 'M3 3v5h5' } },
    { tag: 'path', attrs: { d: 'M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16' } },
    { tag: 'path', attrs: { d: 'M16 16h5v5' } },
  ],
  appearance: [
    { tag: 'line', attrs: { x1: '21', x2: '14', y1: '4', y2: '4' } },
    { tag: 'line', attrs: { x1: '10', x2: '3', y1: '4', y2: '4' } },
    { tag: 'line', attrs: { x1: '21', x2: '12', y1: '12', y2: '12' } },
    { tag: 'line', attrs: { x1: '8', x2: '3', y1: '12', y2: '12' } },
    { tag: 'line', attrs: { x1: '21', x2: '16', y1: '20', y2: '20' } },
    { tag: 'line', attrs: { x1: '12', x2: '3', y1: '20', y2: '20' } },
    { tag: 'line', attrs: { x1: '14', x2: '14', y1: '2', y2: '6' } },
    { tag: 'line', attrs: { x1: '8', x2: '8', y1: '10', y2: '14' } },
    { tag: 'line', attrs: { x1: '16', x2: '16', y1: '18', y2: '22' } },
  ],
  toc: [
    { tag: 'path', attrs: { d: 'M3 6h18' } },
    { tag: 'path', attrs: { d: 'M3 12h12' } },
    { tag: 'path', attrs: { d: 'M3 18h15' } },
  ],
  stop: [
    {
      tag: 'rect',
      attrs: { x: '6', y: '6', width: '12', height: '12', rx: '2.5', fill: 'currentColor', stroke: 'none' },
    },
  ],
  sun: [
    { tag: 'circle', attrs: { cx: '12', cy: '12', r: '4' } },
    { tag: 'path', attrs: { d: 'M12 2v2' } },
    { tag: 'path', attrs: { d: 'M12 20v2' } },
    { tag: 'path', attrs: { d: 'm4.93 4.93 1.41 1.41' } },
    { tag: 'path', attrs: { d: 'm17.66 17.66 1.41 1.41' } },
    { tag: 'path', attrs: { d: 'M2 12h2' } },
    { tag: 'path', attrs: { d: 'M20 12h2' } },
    { tag: 'path', attrs: { d: 'm6.34 17.66-1.41 1.41' } },
    { tag: 'path', attrs: { d: 'm19.07 4.93-1.41 1.41' } },
  ],
  moon: [{ tag: 'path', attrs: { d: 'M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z' } }],
  monitor: [
    { tag: 'rect', attrs: { width: '20', height: '14', x: '2', y: '3', rx: '2' } },
    { tag: 'line', attrs: { x1: '8', x2: '16', y1: '21', y2: '21' } },
    { tag: 'line', attrs: { x1: '12', x2: '12', y1: '17', y2: '21' } },
  ],
  retry: [
    { tag: 'path', attrs: { d: 'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8' } },
    { tag: 'path', attrs: { d: 'M3 3v5h5' } },
  ],
  alert: [
    { tag: 'circle', attrs: { cx: '12', cy: '12', r: '9' } },
    { tag: 'path', attrs: { d: 'm15 9-6 6' } },
    { tag: 'path', attrs: { d: 'm9 9 6 6' } },
  ],
  zoomIn: [
    { tag: 'circle', attrs: { cx: '11', cy: '11', r: '8' } },
    { tag: 'path', attrs: { d: 'm21 21-4.3-4.3' } },
    { tag: 'line', attrs: { x1: '11', x2: '11', y1: '8', y2: '14' } },
    { tag: 'line', attrs: { x1: '8', x2: '14', y1: '11', y2: '11' } },
  ],
  zoomOut: [
    { tag: 'circle', attrs: { cx: '11', cy: '11', r: '8' } },
    { tag: 'path', attrs: { d: 'm21 21-4.3-4.3' } },
    { tag: 'line', attrs: { x1: '8', x2: '14', y1: '11', y2: '11' } },
  ],
};

/** Creates a Lucide-style SVG icon node without using innerHTML. */
export function createReaderIcon(document: Document, name: ReaderIconName, size = 16): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  for (const part of ICON_SPECS[name]) {
    const el = document.createElementNS(SVG_NS, part.tag);
    for (const [key, value] of Object.entries(part.attrs)) {
      el.setAttribute(key, value);
    }
    svg.append(el);
  }
  return svg;
}
