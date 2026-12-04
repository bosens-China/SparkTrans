import { createReaderIcon, type ReaderIconName } from './reader-icons';
import readerLightboxCss from './reader-lightbox.css?raw';

export { readerLightboxCss };

export interface ReaderLightbox {
  open(img: HTMLImageElement): void;
  close(): void;
  isOpen(): boolean;
  handleKey(event: KeyboardEvent): boolean;
}

const MIN_SCALE = 0.5;
const MAX_SCALE = 4;
const STEP = 0.25;

function makeToolbarButton(
  document: Document,
  label: string,
  tooltip: string,
  icon?: ReaderIconName,
  align?: 'end',
): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = icon ? 'lightbox-btn' : 'lightbox-zoom';
  btn.setAttribute('aria-label', label);
  btn.dataset.tooltip = tooltip;
  if (align) btn.dataset.tooltipAlign = align;
  if (icon) btn.append(createReaderIcon(document, icon, 15));
  return btn;
}

/** Creates an interactive click-to-zoom image lightbox inside the reader overlay. */
export function createReaderLightbox(document: Document, overlay: HTMLElement, article: HTMLElement): ReaderLightbox {
  const root = document.createElement('div');
  root.className = 'reader-lightbox';
  root.hidden = true;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', '图片预览');

  const toolbar = document.createElement('div');
  toolbar.className = 'lightbox-toolbar';
  const zoomOutBtn = makeToolbarButton(document, '缩小', '缩小（-）', 'zoomOut');
  const zoomResetBtn = makeToolbarButton(document, '重置缩放', '重置比例（0）');
  zoomResetBtn.textContent = '100%';
  const zoomInBtn = makeToolbarButton(document, '放大', '放大（+）', 'zoomIn');
  const closeBtn = makeToolbarButton(document, '关闭图片预览', '关闭（Esc）', 'x', 'end');
  toolbar.append(zoomOutBtn, zoomResetBtn, zoomInBtn, closeBtn);

  const stage = document.createElement('div');
  stage.className = 'lightbox-stage';
  const image = document.createElement('img');
  image.className = 'lightbox-img';
  stage.append(image);

  const caption = document.createElement('p');
  caption.className = 'lightbox-caption';
  caption.hidden = true;

  root.append(toolbar, stage, caption);
  overlay.append(root);

  let scale = 1;
  let tx = 0;
  let ty = 0;
  let dragging = false;
  let moved = false;
  let startX = 0;
  let startY = 0;
  let baseX = 0;
  let baseY = 0;

  const renderTransform = () => {
    if (scale <= 1) {
      tx = 0;
      ty = 0;
    }
    image.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
    image.dataset.zoomed = String(scale > 1);
    zoomResetBtn.textContent = `${Math.round(scale * 100)}%`;
  };

  const setScale = (next: number) => {
    scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(next * 100) / 100));
    renderTransform();
  };

  const open = (img: HTMLImageElement) => {
    image.src = img.currentSrc || img.src;
    image.alt = img.alt || '';
    caption.textContent = img.alt.trim();
    caption.hidden = !caption.textContent;
    scale = 1;
    tx = 0;
    ty = 0;
    dragging = false;
    delete image.dataset.dragging;
    renderTransform();
    root.hidden = false;
  };

  const close = () => {
    if (root.hidden) return;
    root.hidden = true;
    dragging = false;
    delete image.dataset.dragging;
    image.removeAttribute('src');
  };

  const isOpen = () => !root.hidden;

  article.addEventListener('click', (event) => {
    const target = event.target as Element | null;
    if (target?.tagName !== 'IMG') return;
    const img = target as HTMLImageElement;
    if (img.classList.contains('emoji') || !img.src) return;
    event.preventDefault();
    event.stopPropagation();
    open(img);
  });

  root.addEventListener('click', (event) => {
    if (event.target === root || event.target === stage) close();
  });

  image.addEventListener('click', (event) => {
    event.stopPropagation();
    if (moved) {
      moved = false;
      return;
    }
    setScale(scale === 1 ? 2 : 1);
  });

  image.addEventListener('pointerdown', (event) => {
    if (scale <= 1 || event.button !== 0) return;
    dragging = true;
    moved = false;
    startX = event.clientX;
    startY = event.clientY;
    baseX = tx;
    baseY = ty;
    image.dataset.dragging = 'true';
    image.setPointerCapture?.(event.pointerId);
  });

  image.addEventListener('pointermove', (event) => {
    if (!dragging) return;
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) moved = true;
    tx = baseX + dx;
    ty = baseY + dy;
    renderTransform();
  });

  const stopDrag = (event: PointerEvent) => {
    if (!dragging) return;
    dragging = false;
    delete image.dataset.dragging;
    image.releasePointerCapture?.(event.pointerId);
  };
  image.addEventListener('pointerup', stopDrag);
  image.addEventListener('pointercancel', stopDrag);

  root.addEventListener(
    'wheel',
    (event) => {
      if (!isOpen()) return;
      event.preventDefault();
      setScale(scale + (event.deltaY < 0 ? STEP : -STEP));
    },
    { passive: false },
  );

  zoomOutBtn.addEventListener('click', () => setScale(scale - STEP));
  zoomInBtn.addEventListener('click', () => setScale(scale + STEP));
  zoomResetBtn.addEventListener('click', () => setScale(1));
  closeBtn.addEventListener('click', close);

  const handleKey = (event: KeyboardEvent): boolean => {
    if (!isOpen()) return false;
    if (event.key === 'Escape') close();
    else if (event.key === '+' || event.key === '=') setScale(scale + STEP);
    else if (event.key === '-') setScale(scale - STEP);
    else if (event.key === '0') setScale(1);
    else return false;
    event.preventDefault();
    return true;
  };

  return { open, close, isOpen, handleKey };
}
