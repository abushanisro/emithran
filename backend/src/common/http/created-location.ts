/* eslint-disable @typescript-eslint/no-unsafe-function-type -- Nest's ExecutionContext.getHandler() is typed Function */
import { RequestMethod } from '@nestjs/common';
import { HTTP_CODE_METADATA, METHOD_METADATA } from '@nestjs/common/constants';

const ACTIONS = new Set([
  'send',
  'close',
  'approve',
  'reject',
  'submit',
  'activate',
  'archive',
  'apply',
  'discard',
  'refresh',
  'execute',
]);

export function createdLocation(
  handler: Function,
  requestUrl: string,
  result: unknown,
): string | null {
  if (Reflect.getMetadata(METHOD_METADATA, handler) !== RequestMethod.POST) return null;
  if ((Reflect.getMetadata(HTTP_CODE_METADATA, handler) ?? 201) !== 201) return null;
  const id =
    result !== null && typeof result === 'object'
      ? (result as { id?: unknown }).id
      : undefined;
  if (typeof id !== 'string' || id === '') return null;
  const path = requestUrl.split('?')[0].replace(/\/+$/, '');
  const last = path.split('/').pop() ?? '';
  if (ACTIONS.has(last)) return null;
  return `${path}/${encodeURIComponent(id)}`;
}
