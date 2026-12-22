import { ApiError } from './client';

export function serverFieldError(error: unknown, field: string): string | undefined {
  if (!(error instanceof ApiError) || error.statusCode !== 400) {
    return undefined;
  }
  const details: unknown = error.details;
  if (typeof details !== 'object' || details === null || Array.isArray(details)) {
    return undefined;
  }
  const messages = (details as Record<string, unknown>)[field];
  if (Array.isArray(messages) && typeof messages[0] === 'string') {
    return messages[0];
  }
  return typeof messages === 'string' ? messages : undefined;
}
