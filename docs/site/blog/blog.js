// Theme (shared with the docs through localStorage 'docs-theme') and the post's Copy link button.
// ponytail: no build step and no fetch; every page works without this script, minus these two extras.
const root = document.documentElement;
try {
  const t = localStorage.getItem('docs-theme');
  if (t) root.dataset.theme = t;
} catch {
  /* storage is blocked: keep the system theme */
}

const isDark = () =>
  root.dataset.theme
    ? root.dataset.theme === 'dark'
    : matchMedia('(prefers-color-scheme: dark)').matches;

const theme = document.getElementById('theme');
if (theme) {
  theme.hidden = false;
  theme.setAttribute('aria-pressed', String(isDark()));
  theme.addEventListener('click', () => {
    root.dataset.theme = isDark() ? 'light' : 'dark';
    theme.setAttribute('aria-pressed', String(isDark()));
    try {
      localStorage.setItem('docs-theme', root.dataset.theme);
    } catch {
      /* storage is blocked: keep the system theme */
    }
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
    timer = setTimeout(() => {
      status.textContent = message;
    }, 100);
  };
  copy.addEventListener('click', () => {
    navigator.clipboard.writeText(location.href.split('#')[0]).then(
      () => say('Link copied.'),
      () => say("Couldn't copy the link. Copy it from the address bar."),
    );
  });
}

// Charts: show one row of the figure's table beside the mark under the pointer. The keyboard and screen
// readers use a see-through range input, one step per row.
for (const plot of document.querySelectorAll('.plot')) {
  const numbers = plot.querySelector('.numbers');
  const isLine = Boolean(plot.querySelector('.line'));
  const marks = [...plot.querySelectorAll(isLine ? 'circle' : '.bar')];
  const heads = [...numbers.querySelectorAll('thead th')].map(
    (th) => th.dataset.short ?? th.textContent,
  );
  const rows = [...numbers.querySelectorAll('tbody tr')].map((tr) => {
    const [name, ...cells] = [...tr.cells].map((cell) => cell.textContent);
    return [
      isLine ? `${heads[0]} ${name}` : name,
      ...cells.map((cell, i) => `${heads[i + 1]}: ${cell}`),
    ];
  });

  const input = document.createElement('input');
  Object.assign(input, {
    type: 'range',
    className: 'explore',
    min: 0,
    max: rows.length - 1,
    value: 0,
  });
  input.setAttribute('aria-label', `${numbers.dataset.name}, values`);
  const tip = document.createElement('div');
  tip.className = 'tip';
  tip.hidden = true;
  tip.setAttribute('aria-hidden', 'true');
  plot.append(input, tip);

  const describe = () => input.setAttribute('aria-valuetext', rows[input.value].join('. '));
  const hide = () => {
    tip.hidden = true;
    marks.forEach((mark) => mark.classList.remove('on'));
  };
  const show = (index) => {
    input.value = index;
    describe();
    marks.forEach((mark, i) => mark.classList.toggle('on', i === index));
    tip.replaceChildren(
      ...rows[index].map((text, i) => {
        const line = document.createElement(i ? 'span' : 'b');
        line.textContent = text;
        return line;
      }),
    );
    tip.hidden = false;
    const box = plot.getBoundingClientRect();
    const mark = marks[index].getBoundingClientRect();
    const middle = mark.left + mark.width / 2 - box.left;
    const right = box.width - tip.offsetWidth - 8;
    const left = isLine ? Math.max(8, Math.min(middle - tip.offsetWidth / 2, right)) : right;
    const top = isLine ? mark.top - box.top - tip.offsetHeight - 10 : 34 - tip.offsetHeight;
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  };
  const nearest = (event) => {
    const distances = marks.map((mark) => {
      const box = mark.getBoundingClientRect();
      return isLine
        ? Math.abs(event.clientX - box.left - box.width / 2)
        : Math.abs(event.clientY - box.top - box.height / 2);
    });
    return distances.indexOf(Math.min(...distances));
  };

  describe();
  plot.addEventListener('pointermove', (event) => show(nearest(event)));
  plot.addEventListener('pointerdown', (event) => show(nearest(event)));
  plot.addEventListener('pointerleave', (event) => {
    if (event.pointerType === 'mouse') hide();
  });
  input.addEventListener('focus', () => show(Number(input.value)));
  input.addEventListener('input', () => show(Number(input.value)));
  input.addEventListener('blur', hide);
  input.addEventListener('keydown', (event) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (isLine || !step) return;
    event.preventDefault();
    show(Math.max(0, Math.min(rows.length - 1, Number(input.value) + step)));
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') hide();
  });
  document.addEventListener('pointerdown', (event) => {
    if (!plot.contains(event.target)) hide();
  });
  plot.closest('figure').querySelector('.hint').hidden = false;
}

// Moving graphics: each runs until paused, and starts paused for people who ask for less motion.
for (const button of document.querySelectorAll('.motion')) {
  const graphic = document.getElementById(button.dataset.moves);
  const setMoving = (moving) => {
    graphic.classList.toggle('moving', moving);
    button.textContent = `${moving ? 'Pause' : 'Play'} ${button.dataset.label}`;
  };
  button.hidden = false;
  button.addEventListener('click', () => setMoving(!graphic.classList.contains('moving')));
  setMoving(!matchMedia('(prefers-reduced-motion: reduce)').matches);
}
