import { type LogLevel } from '@nestjs/common';

import { FileErrorConsoleLogger } from '../common/logger/file-error-console-logger';

import { currentTraceFields } from './trace-context';

export class CorrelatedConsoleLogger extends FileErrorConsoleLogger {
  protected override formatMessage(
    logLevel: LogLevel,
    message: unknown,
    pidMessage: string,
    formattedLogLevel: string,
    contextMessage: string,
    timestampDiff: string,
  ): string {
    const line = super.formatMessage(
      logLevel,
      message,
      pidMessage,
      formattedLogLevel,
      contextMessage,
      timestampDiff,
    );
    const fields = currentTraceFields();
    if (!fields) return line;
    return `${line.slice(0, -1)} trace_id=${fields.trace_id} span_id=${fields.span_id}\n`;
  }
}
