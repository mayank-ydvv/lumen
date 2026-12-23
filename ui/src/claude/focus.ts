/** Takes the keyboard if what had it is gone. For `ref`, on something with `tabIndex={-1}`. */
export const takeFocus = (element: HTMLElement | null): void => {
  if (document.activeElement === document.body) element?.focus();
};
