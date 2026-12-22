import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

import { clientIp } from '../client-ip';

@Injectable()
export class ClientIpThrottlerGuard extends ThrottlerGuard {
  protected override getTracker(req: Record<string, any>): Promise<string> {
    const userId: unknown = req.user?.id;
    if (typeof userId === 'string' && userId) return Promise.resolve(`user:${userId}`);
    return Promise.resolve(clientIp(req));
  }
}
