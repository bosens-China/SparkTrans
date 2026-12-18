import githubMarkdownDarkCss from 'github-markdown-css/github-markdown-dark.css?raw';
import githubMarkdownLightCss from 'github-markdown-css/github-markdown-light.css?raw';
import hljsDarkCss from 'highlight.js/styles/github-dark.min.css?raw';
import hljsLightCss from 'highlight.js/styles/github.min.css?raw';
import type { ReaderSettings } from '@/src/services/config';

export interface ReaderThemeController {
  applyTheme: (mode: ReaderSettings['theme']) => void;
  applyLightTheme: (palette: ReaderSettings['lightTheme']) => void;
  applyDarkTheme: (palette: ReaderSettings['darkTheme']) => void;
  dispose: () => void;
}

export interface ReaderThemeTargets {
  overlay: HTMLDivElement;
  lightThemeGroup: HTMLDivElement;
  darkThemeGroup: HTMLDivElement;
}

/** Manages light/dark mode resolution and light/dark reader palettes. */
export function createReaderThemeController(
  document: Document,
  { overlay, lightThemeGroup, darkThemeGroup }: ReaderThemeTargets,
  themeStyle: HTMLStyleElement,
  readerSettings: Pick<ReaderSettings, 'theme' | 'lightTheme' | 'darkTheme'>,
): ReaderThemeController {
  let currentTheme: ReaderSettings['theme'] = readerSettings.theme ?? 'auto';
  let currentLightTheme: ReaderSettings['lightTheme'] = readerSettings.lightTheme ?? 'paper';
  let currentDarkTheme: ReaderSettings['darkTheme'] = readerSettings.darkTheme ?? 'charcoal';
  let appliedResolvedTheme: 'light' | 'dark' | undefined;
  const mediaQuery = document.defaultView?.matchMedia?.('(prefers-color-scheme: dark)');

  const sync = () => {
    const resolved: 'light' | 'dark' =
      currentTheme === 'auto' ? (mediaQuery?.matches ? 'dark' : 'light') : currentTheme;
    overlay.dataset.theme = resolved;
    overlay.dataset.lightTheme = currentLightTheme;
    overlay.dataset.darkTheme = currentDarkTheme;
    lightThemeGroup.hidden = resolved === 'dark';
    darkThemeGroup.hidden = resolved === 'light';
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
    applyDarkTheme(palette) {
      currentDarkTheme = palette;
      sync();
    },
    dispose() {
      mediaQuery?.removeEventListener?.('change', onSystemThemeChange);
    },
  };
}
