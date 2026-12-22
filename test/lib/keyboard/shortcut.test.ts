import { describe, expect, it } from 'vitest';

import { isCommandShortcut } from '@/lib/keyboard/shortcut';

describe('a Command or Control shortcut', () => {
  it('is the letter with Command or Control held, in either case', () => {
    expect(isCommandShortcut({ key: 'k', metaKey: true }, 'k')).toBe(true);
    expect(isCommandShortcut({ key: 'K', ctrlKey: true }, 'k')).toBe(true);
    expect(isCommandShortcut({ key: 'k' }, 'k')).toBe(false);
    expect(isCommandShortcut({ key: 'j', metaKey: true }, 'k')).toBe(false);
  });

  it('is not read from a keydown that names no key: the browser sends one when it fills a field in by itself', () => {
    expect(isCommandShortcut({ metaKey: true }, 'k')).toBe(false);
    expect(isCommandShortcut(new Event('keydown') as KeyboardEvent, 'k')).toBe(false);
    expect(isCommandShortcut({ key: undefined, ctrlKey: true }, 'k')).toBe(false);
  });
});
