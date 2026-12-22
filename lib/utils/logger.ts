export enum LogLevel {
  DEBUG = 0,
  INFO = 1,
  WARN = 2,
  ERROR = 3,
  NONE = 4,
}

export interface LogEntry {
  timestamp: string;
  level: LogLevel;
  message: string;
  context?: string;
  data?: Record<string, any>;
  stack?: string;
}

type LogHandler = (entry: LogEntry) => void;

class Logger {
  private static instance: Logger;
  private handlers: LogHandler[] = [];
  private minLevel: LogLevel;

  private constructor() {
    if (process.env.NODE_ENV === 'production') {
      this.minLevel = LogLevel.INFO;
    } else if (process.env.NODE_ENV === 'test') {
      this.minLevel = LogLevel.NONE;
    } else {
      this.minLevel = LogLevel.DEBUG;
    }

    this.addHandler(this.consoleHandler);
  }

  static getInstance(): Logger {
    if (!Logger.instance) {
      Logger.instance = new Logger();
    }
    return Logger.instance;
  }

  setLevel(level: LogLevel): void {
    this.minLevel = level;
  }

  addHandler(handler: LogHandler): void {
    this.handlers.push(handler);
  }

  removeHandler(handler: LogHandler): void {
    this.handlers = this.handlers.filter((h) => h !== handler);
  }

  debug(message: string, data?: Record<string, any>, context?: string): void {
    this.log(LogLevel.DEBUG, message, data, context);
  }

  info(message: string, data?: Record<string, any>, context?: string): void {
    this.log(LogLevel.INFO, message, data, context);
  }

  warn(message: string, data?: Record<string, any>, context?: string): void {
    this.log(LogLevel.WARN, message, data, context);
  }

  error(message: string, error?: Error | Record<string, any>, context?: string): void {
    const data =
      error instanceof Error ? { error: error.message, name: error.name } : error;

    const stack = error instanceof Error ? error.stack : undefined;

    this.log(LogLevel.ERROR, message, data, context, stack);
  }

  private log(
    level: LogLevel,
    message: string,
    data?: Record<string, any>,
    context?: string,
    stack?: string,
  ): void {
    if (level < this.minLevel) {
      return;
    }

    const entry: LogEntry = {
      timestamp: new Date().toISOString(),
      level,
      message,
      ...(context !== undefined ? { context } : {}),
      ...(data !== undefined ? { data } : {}),
      ...(stack !== undefined ? { stack } : {}),
    };

    this.handlers.forEach((handler) => {
      try {
        handler(entry);
      } catch (error) {
        // Prevent logging errors from breaking the application
        // Handler error silently ignored to prevent cascade failures
      }
    });
  }

  private consoleHandler(entry: LogEntry): void {
    const levelName = LogLevel[entry.level];
    const prefix = `[${entry.timestamp}] [${levelName}]${entry.context ? ` [${entry.context}]` : ''}`;

    switch (entry.level) {
      case LogLevel.DEBUG:
        break;
      case LogLevel.INFO:
        break;
      case LogLevel.WARN:
        break;
      case LogLevel.ERROR:
        console.error(prefix, entry.message, entry.data || '');
        if (entry.stack) {
          console.error(entry.stack);
        }
        break;
    }
  }

  static createMonitoringEvent(
    _eventName: string,
    _properties?: Record<string, any>,
  ): void {
    // This can be extended to send to external monitoring services
    // like Sentry, DataDog, New Relic, etc.

    // Example: Send to external monitoring
    // if (typeof window !== 'undefined' && window.analytics) {
    //   window.analytics.track(eventName, properties);
    // }
  }
}

export const logger = Logger.getInstance();

export class PerformanceTracker {
  private startTime: number;
  private name: string;

  constructor(name: string) {
    this.name = name;
    this.startTime = performance.now();
  }

  end(): number {
    const duration = performance.now() - this.startTime;
    logger.debug(
      `${this.name} completed`,
      { duration: `${duration.toFixed(2)}ms` },
      'Performance',
    );
    return duration;
  }
}

export async function trackPerformance<T>(
  name: string,
  operation: () => Promise<T>,
): Promise<T> {
  const tracker = new PerformanceTracker(name);
  try {
    const result = await operation();
    tracker.end();
    return result;
  } catch (error) {
    tracker.end();
    throw error;
  }
}
