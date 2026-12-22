export interface KeyPress {
  key?: string | undefined;
  metaKey?: boolean | undefined;
  ctrlKey?: boolean | undefined;
}

export function isCommandShortcut(event: KeyPress, letter: string): boolean {
  if (typeof event.key !== 'string') return false;
  return (
    event.key.toLowerCase() === letter.toLowerCase() &&
    (event.metaKey === true || event.ctrlKey === true)
  );
}
