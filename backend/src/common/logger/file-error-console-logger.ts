import { ConsoleLogger } from '@nestjs/common';

import { writeErrorToFile } from './error-log-file';

export class FileErrorConsoleLogger extends ConsoleLogger {
  override error(message: unknown, ...optionalParams: unknown[]): void {
    super.error(message, ...optionalParams);
    const params = [...optionalParams];
    const context =
      params.length >= 1 && typeof params[params.length - 1] === 'string'
        ? (params.pop() as string)
        : this.context;
    const detail = params[0];
    const stack =
      typeof detail === 'string'
        ? detail
        : detail instanceof Error
          ? detail.stack
          : undefined;
    writeErrorToFile(message, context, stack);
  }
}
