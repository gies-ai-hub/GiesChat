import { useEffect } from 'react';
import type { ReactNode } from 'react';

/**
 * An error message tied to its field. The field is found by id because some controls
 * (the shared `ControlCombobox`) take no ARIA props: while the message shows, the field
 * is marked invalid and described by it.
 */
export default function FieldError({
  id,
  fieldId,
  children,
}: {
  id: string;
  fieldId: string;
  children: ReactNode;
}) {
  useEffect(() => {
    const field = document.getElementById(fieldId);
    if (!field) {
      return;
    }
    const describedBy = field.getAttribute('aria-describedby');
    field.setAttribute('aria-invalid', 'true');
    field.setAttribute('aria-describedby', describedBy ? `${describedBy} ${id}` : id);
    return () => {
      field.removeAttribute('aria-invalid');
      if (describedBy) {
        field.setAttribute('aria-describedby', describedBy);
      } else {
        field.removeAttribute('aria-describedby');
      }
    };
  }, [id, fieldId]);

  return (
    <span id={id} className="mt-1 text-xs text-red-700 dark:text-red-400" role="alert">
      {children}
    </span>
  );
}
