// Run once when the editor opens, after the dialog has moved focus.
export function focusNoteEnd(field: HTMLTextAreaElement | null) {
  if (!field) return;
  const frame = requestAnimationFrame(() => {
    field.focus();
    const end = field.value.length;
    field.setSelectionRange(end, end);
    field.scrollTop = field.scrollHeight;
  });
  return () => cancelAnimationFrame(frame);
}
