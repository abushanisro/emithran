export const ROUTE_TOOLING_NOTE_PREFIX = 'auto_fill_from_scenario:';

export const isRouteToolingNote = (notes: unknown): boolean =>
  typeof notes === 'string' && notes.startsWith(ROUTE_TOOLING_NOTE_PREFIX);
