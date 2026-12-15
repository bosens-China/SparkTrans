import githubMarkdownDarkCss from 'github-markdown-css/github-markdown-dark.css?raw';
import githubMarkdownLightCss from 'github-markdown-css/github-markdown-light.css?raw';
import hljsDarkCss from 'highlight.js/styles/github-dark.min.css?raw';
import hljsLightCss from 'highlight.js/styles/github.min.css?raw';
import type { ReaderSettings } from '@/src/services/config';

export interface ReaderThemeController {
  applyTheme: (mode: ReaderSettings['theme']) => void;
  applyLightTheme: (palette: ReaderSettings['lightTheme']) => void;
  dispose: () => void;
}

/** Manages light/dark mode resolution, fixed dark theme, and light-only paper palettes. */
export function createReaderThemeController(
  document: Document,
  overlay: HTMLDivElement,
  lightThemeGroup: HTMLDivElement,
  themeStyle: HTMLStyleElement,
  readerSettings: Pick<ReaderSettings, 'theme' | 'lightTheme'>,
): ReaderThemeController {
  let currentTheme: ReaderSettings['theme'] = readerSettings.theme ?? 'auto';
  let currentLightTheme: ReaderSettings['lightTheme'] = readerSettings.lightTheme ?? 'paper';
  let appliedResolvedTheme: 'light' | 'dark' | undefined;
  const mediaQuery = document.defaultView?.matchMedia?.('(prefers-color-scheme: dark)');

  const sync = () => {
    const resolved: 'light' | 'dark' =
      currentTheme === 'auto' ? (mediaQuery?.matches ? 'dark' : 'light') : currentTheme;
    overlay.dataset.theme = resolved;
    overlay.dataset.lightTheme = currentLightTheme;
    lightThemeGroup.hidden = resolved === 'dark';
    if (resolved !== appliedResolvedTheme) {
      appliedResolvedTheme = resolved;
      themeStyle.textContent =
        resolved === 'dark' ? `${githubMarkdownDarkCss}\n${hljsDarkCss}` : `${githubMarkdownLightCss}\n${hljsLightCss}`;
    }
  };

  const onSystemThemeChange = () => {
    if (currentTheme === 'auto') sync();
  };
  mediaQuery?.addEventListener?.('change', onSystemThemeChange);
  sync();

  return {
    applyTheme(mode) {
      currentTheme = mode;
      sync();
    },
    applyLightTheme(palette) {
      currentLightTheme = palette;
      sync();
    },
    dispose() {
      mediaQuery?.removeEventListener?.('change', onSystemThemeChange);
    },
  };
}
