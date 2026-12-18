import type { ReaderSettings } from '@/src/services/config';
import { READER_OPTIONS } from '@/src/shared/constants';
import { createReaderIcon, type ReaderIconName } from './reader-icons';

export type ReaderView = (typeof READER_OPTIONS.views)[number][0];

export const defaultReaderSettings: ReaderSettings = {
  fontSize: '16',
  width: '860',
  defaultTocOpen: true,
  theme: 'auto',
  lightTheme: 'paper',
  darkTheme: 'charcoal',
};

export interface ReaderShellRefs {
  overlay: HTMLDivElement;
  header: HTMLElement;
  docTitle: HTMLSpanElement;
  article: HTMLElement;
  aside: HTMLElement;
  tocItems: HTMLElement;
  tocBackdrop: HTMLDivElement;
  tocToggle: HTMLButtonElement;
  tocClose: HTMLButtonElement;
  viewButtons: HTMLButtonElement[];
  appearanceBtn: HTMLButtonElement;
  popover: HTMLDivElement;
  lightThemeGroup: HTMLDivElement;
  darkThemeGroup: HTMLDivElement;
  status: HTMLSpanElement;
  progressTrack: HTMLDivElement;
  progressFill: HTMLDivElement;
  cancel: HTMLButtonElement;
  retry: HTMLButtonElement;
  force: HTMLButtonElement;
  close: HTMLButtonElement;
  toast: HTMLDivElement;
}

export interface CreateReaderShellOptions {
  document: Document;
  title: string;
  hostname: string;
  readerSettings: ReaderSettings;
  onThemeSelect: (mode: ReaderSettings['theme']) => void;
  onLightThemeSelect: (palette: ReaderSettings['lightTheme']) => void;
  onDarkThemeSelect: (palette: ReaderSettings['darkTheme']) => void;
  onFontSizeSelect: (size: string) => void;
  onWidthSelect: (width: string) => void;
}

const THEME_ICONS: Record<ReaderSettings['theme'], ReaderIconName> = {
  auto: 'monitor',
  light: 'sun',
  dark: 'moon',
};

export const THEME_NAMES: Record<string, string> = { auto: '系统', light: '浅色', dark: '深色' };
export const LIGHT_THEME_NAMES: Record<string, string> = Object.fromEntries(
  READER_OPTIONS.lightThemes.map(([id, label]) => [id, label]),
);
export const DARK_THEME_NAMES: Record<string, string> = Object.fromEntries(
  READER_OPTIONS.darkThemes.map(([id, label]) => [id, label]),
);
export const FONT_NAMES: Record<string, string> = { '14': '小', '16': '中', '19': '大' };
export const WIDTH_NAMES: Record<string, string> = { '640': '窄', '860': '适中', '1100': '宽' };

interface TooltipOptions {
  text?: string;
  align?: 'end';
  pos?: 'left';
}

function makeIconButton(
  document: Document,
  icon: ReaderIconName,
  label: string,
  className = 'icon-btn',
  tooltip?: TooltipOptions,
): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.setAttribute('aria-label', label);
  button.dataset.tooltip = tooltip?.text ?? label;
  if (tooltip?.align) button.dataset.tooltipAlign = tooltip.align;
  if (tooltip?.pos) button.dataset.tooltipPos = tooltip.pos;
  button.append(createReaderIcon(document, icon, 16));
  return button;
}

function makePopoverGroup(
  document: Document,
  labelText: string,
  options: ReadonlyArray<readonly [string, string]>,
  currentValue: string,
  dataAttr: 'themeOption' | 'fontSize' | 'width',
  onSelect: (value: string) => void,
  icons?: Record<string, ReaderIconName>,
): HTMLDivElement {
  const group = document.createElement('div');
  group.className = 'popover-group';
  const label = document.createElement('div');
  label.className = 'popover-label';
  label.textContent = labelText;
  const segmented = document.createElement('div');
  segmented.className = 'segmented';

  const buttons: HTMLButtonElement[] = [];
  for (const [value, text] of options) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset[dataAttr] = value;
    btn.classList.toggle('active', value === currentValue);
    btn.setAttribute('aria-pressed', String(value === currentValue));
    if (icons?.[value]) btn.append(createReaderIcon(document, icons[value]!, 13));
    const span = document.createElement('span');
    span.textContent = text;
    btn.append(span);
    btn.addEventListener('click', () => {
      for (const item of buttons) {
        const active = item === btn;
        item.classList.toggle('active', active);
        item.setAttribute('aria-pressed', String(active));
      }
      onSelect(value);
    });
    buttons.push(btn);
    segmented.append(btn);
  }
  group.append(label, segmented);
  return group;
}

function makePaletteGroup<T extends string>(
  document: Document,
  labelText: string,
  ariaLabel: string,
  groupAttr: 'lightThemeGroup' | 'darkThemeGroup',
  optionAttr: 'lightThemeOption' | 'darkThemeOption',
  palettes: ReadonlyArray<readonly [T, string, string, string]>,
  currentPalette: T,
  onSelect: (palette: T) => void,
): HTMLDivElement {
  const group = document.createElement('div');
  group.className = 'popover-group';
  group.dataset[groupAttr] = 'true';
  const label = document.createElement('div');
  label.className = 'popover-label';
  label.textContent = labelText;
  const swatches = document.createElement('div');
  swatches.className = 'theme-swatches';
  if (palettes.length === 2) swatches.dataset.columns = '2';
  swatches.setAttribute('role', 'group');
  swatches.setAttribute('aria-label', ariaLabel);

  const buttons: HTMLButtonElement[] = [];
  for (const [id, text, bg, ink] of palettes) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'theme-swatch-btn';
    btn.dataset[optionAttr] = id;
    btn.classList.toggle('active', id === currentPalette);
    btn.setAttribute('aria-pressed', String(id === currentPalette));
    const dot = document.createElement('span');
    dot.className = 'theme-swatch-dot';
    dot.style.backgroundColor = bg;
    const inkDot = document.createElement('span');
    inkDot.className = 'theme-swatch-ink';
    inkDot.style.backgroundColor = ink;
    dot.append(inkDot);
    const name = document.createElement('span');
    name.textContent = text;
    btn.append(dot, name);
    btn.addEventListener('click', () => {
      for (const item of buttons) {
        const active = item === btn;
        item.classList.toggle('active', active);
        item.setAttribute('aria-pressed', String(active));
      }
      onSelect(id);
    });
    buttons.push(btn);
    swatches.append(btn);
  }
  group.append(label, swatches);
  return group;
}

/** Builds the Shadow DOM layout, single-row header, appearance popover, and right-hand TOC shell. */
export function createReaderShell({
  document,
  title,
  hostname,
  readerSettings,
  onThemeSelect,
  onLightThemeSelect,
  onDarkThemeSelect,
  onFontSizeSelect,
  onWidthSelect,
}: CreateReaderShellOptions): ReaderShellRefs {
  const overlay = document.createElement('div');
  overlay.className = 'overlay';

  const header = document.createElement('header');
  const metaGroup = document.createElement('div');
  metaGroup.className = 'header-meta';
  const actionsGroup = document.createElement('div');
  actionsGroup.className = 'header-actions';

  const docTitle = document.createElement('span');
  docTitle.className = 'doc-title';
  docTitle.textContent = title || hostname || '沉浸阅读';

  const statusGroup = document.createElement('div');
  statusGroup.className = 'status-group';
  const status = document.createElement('span');
  status.className = 'status-pill';
  status.textContent = '翻译中…';
  const cancel = makeIconButton(document, 'stop', '取消翻译', 'icon-btn danger-ghost');
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'retry-btn';
  retry.setAttribute('aria-label', '重试失败内容');
  retry.append(createReaderIcon(document, 'retry', 13), document.createTextNode('重试'));
  retry.hidden = true;
  statusGroup.append(status, cancel, retry);
  metaGroup.append(docTitle, statusGroup);

  const progressTrack = document.createElement('div');
  progressTrack.className = 'header-progress';
  progressTrack.setAttribute('role', 'progressbar');
  progressTrack.setAttribute('aria-label', '翻译进度');
  progressTrack.setAttribute('aria-valuemin', '0');
  progressTrack.setAttribute('aria-valuemax', '100');
  progressTrack.setAttribute('aria-valuenow', '0');
  const progressFill = document.createElement('div');
  progressFill.className = 'header-progress-fill';
  progressTrack.append(progressFill);

  const viewSwitch = document.createElement('div');
  viewSwitch.className = 'view-switch';
  viewSwitch.setAttribute('role', 'group');
  viewSwitch.setAttribute('aria-label', '阅读视图');
  const viewButtons: HTMLButtonElement[] = [];
  for (const [value, itemLabel] of READER_OPTIONS.views) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.view = value;
    button.textContent = itemLabel;
    button.setAttribute('aria-pressed', String(value === 'translation'));
    button.classList.toggle('active', value === 'translation');
    viewButtons.push(button);
    viewSwitch.append(button);
  }

  const appearanceBtn = makeIconButton(document, 'appearance', '排版与主题');
  appearanceBtn.setAttribute('aria-expanded', 'false');
  const popover = document.createElement('div');
  popover.className = 'appearance-popover';
  popover.hidden = true;
  const lightThemeGroup = makePaletteGroup(
    document,
    '浅色纸张',
    '浅色纸张配色',
    'lightThemeGroup',
    'lightThemeOption',
    READER_OPTIONS.lightThemes,
    readerSettings.lightTheme ?? 'paper',
    onLightThemeSelect,
  );
  const darkThemeGroup = makePaletteGroup(
    document,
    '深色配色',
    '深色阅读配色',
    'darkThemeGroup',
    'darkThemeOption',
    READER_OPTIONS.darkThemes,
    readerSettings.darkTheme ?? 'charcoal',
    onDarkThemeSelect,
  );
  popover.append(
    makePopoverGroup(
      document,
      '阅读主题',
      READER_OPTIONS.themes.map(([v]) => [v, THEME_NAMES[v] ?? v] as const),
      readerSettings.theme ?? 'auto',
      'themeOption',
      (val) => onThemeSelect(val as ReaderSettings['theme']),
      THEME_ICONS,
    ),
    lightThemeGroup,
    darkThemeGroup,
    makePopoverGroup(
      document,
      '正文字号',
      READER_OPTIONS.fontSizes.map(([v]) => [v, FONT_NAMES[v] ?? v] as const),
      readerSettings.fontSize,
      'fontSize',
      onFontSizeSelect,
    ),
    makePopoverGroup(
      document,
      '版心宽度',
      READER_OPTIONS.widths.map(([v]) => [v, WIDTH_NAMES[v] ?? v] as const),
      readerSettings.width,
      'width',
      onWidthSelect,
    ),
  );

  const force = makeIconButton(document, 'refresh', '重新翻译');
  force.disabled = true;
  const tocToggle = makeIconButton(document, 'toc', '目录');
  const close = makeIconButton(document, 'x', '关闭', 'icon-btn', { text: '关闭阅读（Esc）', align: 'end' });
  const divider = document.createElement('span');
  divider.className = 'divider';
  actionsGroup.append(viewSwitch, divider, appearanceBtn, force, tocToggle, close, popover);
  header.append(metaGroup, actionsGroup, progressTrack);

  const layout = document.createElement('div');
  layout.className = 'layout';
  const articleColumn = document.createElement('main');
  articleColumn.className = 'article-column';
  const article = document.createElement('article');
  article.className = 'markdown-body';
  article.style.fontSize = `${readerSettings.fontSize}px`;
  article.style.maxWidth = `${readerSettings.width}px`;
  articleColumn.append(article);

  const tocBackdrop = document.createElement('div');
  tocBackdrop.className = 'toc-backdrop';
  tocBackdrop.hidden = true;

  const aside = document.createElement('aside');
  aside.className = 'toc-panel';
  aside.setAttribute('aria-label', '文章目录');
  const tocHeader = document.createElement('div');
  tocHeader.className = 'toc-header';
  const tocTitle = document.createElement('span');
  tocTitle.textContent = '目录';
  const tocClose = makeIconButton(document, 'x', '收起目录', 'icon-btn toc-close', { pos: 'left' });
  tocHeader.append(tocTitle, tocClose);
  const tocItems = document.createElement('nav');
  tocItems.className = 'toc-nav';
  aside.append(tocHeader, tocItems);

  const toast = document.createElement('div');
  toast.className = 'reader-toast';
  toast.setAttribute('role', 'status');
  toast.setAttribute('aria-live', 'polite');
  toast.hidden = true;

  layout.append(articleColumn, aside);
  overlay.append(header, tocBackdrop, layout, toast);

  return {
    overlay,
    header,
    docTitle,
    article,
    aside,
    tocItems,
    tocBackdrop,
    tocToggle,
    tocClose,
    viewButtons,
    appearanceBtn,
    popover,
    lightThemeGroup,
    darkThemeGroup,
    status,
    progressTrack,
    progressFill,
    cancel,
    retry,
    force,
    close,
    toast,
  };
}
