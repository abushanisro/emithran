import type { NestExpressApplication } from '@nestjs/platform-express';

export const MAX_JSON_BODY = '1mb';

export function configureBodyParsers(app: NestExpressApplication): void {
  app.useBodyParser('json', { limit: MAX_JSON_BODY });
  app.useBodyParser('urlencoded', { limit: MAX_JSON_BODY, extended: true });
}
