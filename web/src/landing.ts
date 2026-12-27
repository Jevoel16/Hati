import { inject } from '@vercel/analytics';
import { beforeSend } from './lib/analytics.ts';
import { applyTheme, parseTheme, readTheme, type Theme } from './lib/theme.ts';

inject({ beforeSend });

// The header (wide screens) and the footer (phones) each have a picker, and both show the choice.
function setUpThemePickers() {
  const buttons = document.querySelectorAll<HTMLButtonElement>('[data-theme-option]');
  const show = (theme: Theme) => {
    for (const b of buttons)
      b.setAttribute('aria-pressed', String(b.dataset.themeOption === theme));
  };
  show(readTheme());
  for (const b of buttons) {
    b.addEventListener('click', () => {
      const theme = parseTheme(b.dataset.themeOption ?? null);
      applyTheme(theme);
      show(theme);
    });
  }
}

setUpThemePickers();
