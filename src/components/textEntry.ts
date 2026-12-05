/** Input types that open no on-screen keyboard (a tick box, a button, a picker). */
const NO_KEYBOARD = new Set(['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit']);

/**
 * Whether focusing `target` opens the phone's on-screen keyboard: a text-like input, a textarea or
 * editable content (not disabled or read-only). The bottom bar hides while that is so, otherwise
 * the keyboard pushes it up over the field.
 */
export function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target instanceof HTMLInputElement) return !NO_KEYBOARD.has(target.type) && !target.disabled && !target.readOnly;
  if (target instanceof HTMLTextAreaElement) return !target.disabled && !target.readOnly;
  if (target instanceof HTMLElement) {
    const editable = target.getAttribute('contenteditable');
    return editable !== null && editable !== 'false';
  }
  return false;
}
