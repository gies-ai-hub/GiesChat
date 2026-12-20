import { useRef, useState, useEffect } from 'react';
import { Check } from 'lucide-react';
import {
  Button,
  Spinner,
  OGDialog,
  OGDialogTitle,
  OGDialogContent,
  OGDialogDescription,
} from '@librechat/client';
import { useLocalize } from '~/hooks';
import { cn } from '~/utils';

export type IconStatus = { text: string; error?: boolean };

type IconChoicesProps = {
  images: string[];
  busy: boolean;
  status: IconStatus;
  returnFocus: React.RefObject<HTMLButtonElement>;
  onMore: () => void;
  onUse: (image: string) => void;
  onClose: () => void;
};

/** The generated icons as one radio group; nothing changes until Use this icon. */
export default function IconChoices({
  images,
  busy,
  status,
  returnFocus,
  onMore,
  onUse,
  onClose,
}: IconChoicesProps) {
  const localize = useLocalize();
  const groupRef = useRef<HTMLFieldSetElement>(null);
  const [selected, setSelected] = useState(0);
  useEffect(() => setSelected(0), [images]);

  const use = () => {
    if (!busy && images[selected]) {
      onUse(images[selected]);
    }
  };

  return (
    <OGDialog open={true} onOpenChange={(open: boolean) => !open && onClose()}>
      <OGDialogContent
        className="w-11/12 max-w-xl"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          groupRef.current?.querySelector<HTMLInputElement>('input:checked')?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus.current?.focus();
        }}
      >
        <OGDialogTitle>{localize('com_ui_generate_icon_pick')}</OGDialogTitle>
        <OGDialogDescription className="text-sm text-text-secondary">
          {localize('com_ui_generate_icon_pick_intro')}
        </OGDialogDescription>
        <fieldset ref={groupRef} aria-busy={busy} className="relative mt-2">
          <legend className="sr-only">{localize('com_ui_generate_icon_pick')}</legend>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {images.map((image, index) => (
              <label key={index} className="relative block cursor-pointer">
                <input
                  type="radio"
                  name="generated-icon"
                  className="peer sr-only"
                  checked={selected === index}
                  onChange={() => setSelected(index)}
                />
                <img
                  src={`data:image/png;base64,${image}`}
                  alt={localize('com_ui_generate_icon_option', {
                    0: index + 1,
                    1: images.length,
                  })}
                  className="aspect-square w-full rounded-xl border border-border-medium object-cover peer-checked:ring-4 peer-checked:ring-[color:var(--illini-orange-deep)] peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-text-primary"
                />
                <span
                  aria-hidden="true"
                  className="absolute right-1.5 top-1.5 hidden size-6 items-center justify-center rounded-full bg-surface-submit text-white peer-checked:flex"
                >
                  <Check className="size-4" strokeWidth={3} />
                </span>
              </label>
            ))}
          </div>
          {busy && (
            <span
              aria-hidden="true"
              className="absolute inset-0 flex items-center justify-center rounded-xl bg-white/70 dark:bg-black/60"
            >
              <Spinner className="size-8" />
            </span>
          )}
        </fieldset>
        <p
          role="status"
          className={cn(
            'min-h-5 text-sm',
            status.error ? 'text-red-600 dark:text-red-400' : 'text-text-secondary',
          )}
        >
          {status.text}
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            variant="outline"
            className="mr-auto aria-disabled:cursor-progress aria-disabled:opacity-60"
            aria-disabled={busy}
            onClick={() => !busy && onMore()}
          >
            {localize('com_ui_generate_icon_more')}
          </Button>
          <Button variant="outline" onClick={onClose}>
            {localize('com_ui_cancel')}
          </Button>
          <Button
            className="aria-disabled:cursor-progress aria-disabled:opacity-60"
            aria-disabled={busy}
            onClick={use}
          >
            {localize('com_ui_generate_icon_use')}
          </Button>
        </div>
      </OGDialogContent>
    </OGDialog>
  );
}
