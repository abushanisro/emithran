import { Controller, Get, VERSION_NEUTRAL } from '@nestjs/common';
import { Public } from './common/decorators/public.decorator';

@Controller({ version: VERSION_NEUTRAL })
export class AppController {
  @Public()
  @Get()
  healthCheck() {
    return { success: true, data: { status: 'ok' } };
  }

  @Public()
  @Get('ping')
  ping() {
    return {
      success: true,
      data: {
        pong: true,
        timestamp: new Date().toISOString(),
      },
    };
  }
}
