// Theme (shared with the docs through localStorage 'docs-theme') and the post's Copy link button.
// ponytail: no build step and no fetch; every page works without this script, minus these two extras.
const root = document.documentElement;
try { const t = localStorage.getItem('docs-theme'); if (t) root.dataset.theme = t; } catch {}

const isDark = () =>
  root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;

const theme = document.getElementById('theme');
if (theme) {
  theme.hidden = false;
  theme.setAttribute('aria-pressed', String(isDark()));
  theme.addEventListener('click', () => {
    root.dataset.theme = isDark() ? 'light' : 'dark';
    theme.setAttribute('aria-pressed', String(isDark()));
    try { localStorage.setItem('docs-theme', root.dataset.theme); } catch {}
  });
}

const copy = document.getElementById('copy');
const status = document.getElementById('copied');
if (copy && status && navigator.clipboard) {
  copy.hidden = false;
  let timer;
  const say = (message) => {
    clearTimeout(timer);
    status.textContent = '';
    timer = setTimeout(() => { status.textContent = message; }, 100);
  };
  copy.addEventListener('click', () => {
    navigator.clipboard.writeText(location.href.split('#')[0]).then(
      () => say('Link copied.'),
      () => say("Couldn't copy the link. Copy it from the address bar."),
    );
  });
}
