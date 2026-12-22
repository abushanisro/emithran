import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { runWithRequestCache } from '../../modules/bom-items/costing/shared/core/request-cache';

@Injectable()
export class RequestCacheInterceptor implements NestInterceptor {
  intercept(_context: ExecutionContext, next: CallHandler): Observable<unknown> {
    return new Observable((subscriber) =>
      runWithRequestCache(() => next.handle().subscribe(subscriber)),
    );
  }
}
