// Some WebView2 IMEs report the final composition keystroke only as VK_PROCESSKEY.
export function composing(e: KeyboardEvent) {
  return e.isComposing || e.keyCode === 229;
}

export function typing(e: KeyboardEvent) {
  return (
    e.target instanceof HTMLElement &&
    (e.target.isContentEditable || !!e.target.closest("input,textarea,select"))
  );
}
