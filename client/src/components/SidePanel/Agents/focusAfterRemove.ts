/**
 * A focused remove button leaves with its row, which would drop focus to the page.
 * Call it before removing: it focuses the next remove button marked with `attribute`
 * inside `list`, else the previous one, else `fallback`.
 */
export default function focusAfterRemove(
  button: HTMLElement,
  list: HTMLElement | null,
  attribute: string,
  fallback: () => HTMLElement | null | undefined,
) {
  const buttons = Array.from(list?.querySelectorAll<HTMLElement>(`[${attribute}]`) ?? []);
  const index = buttons.indexOf(button);
  const next = index === -1 ? undefined : (buttons[index + 1] ?? buttons[index - 1]);
  (next ?? fallback())?.focus();
}
