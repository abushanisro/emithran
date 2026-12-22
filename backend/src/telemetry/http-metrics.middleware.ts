import type { NextFunction, Request, Response } from 'express';

import {
  addActiveHttpRequests,
  recordHttpRejection,
  recordHttpServerDuration,
  statusClassOf,
} from './metrics';

export function routeTemplate(request: { route?: { path?: unknown } }): string {
  const path = request.route?.path;
  return typeof path === 'string' ? path : 'unmatched';
}

const safely = (fn: () => void): void => {
  try {
    fn();
  } catch {
    // ignored by design
  }
};

export function httpMetricsMiddleware(
  request: Request,
  response: Response,
  next: NextFunction,
): void {
  const started = process.hrtime.bigint();
  safely(() => addActiveHttpRequests(1));
  response.once('close', () => {
    safely(() => addActiveHttpRequests(-1));
    try {
      const route = routeTemplate(request);
      recordHttpServerDuration(
        Number(process.hrtime.bigint() - started) / 1e9,
        request.method,
        route,
        response.writableFinished ? statusClassOf(response.statusCode) : 'aborted',
      );
      const status = response.statusCode;
      if (status === 413 || status === 429)
        recordHttpRejection(request.method, route, status);
    } catch {
      // Recording a metric must never throw into the response lifecycle.
    }
  });
  next();
}
