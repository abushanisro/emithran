import { Module } from '@nestjs/common';

import {
  AiAccountController,
  AiUsageCallsController,
  AiUsageChatsController,
  AiUsageController,
  AiUsageProjectsController,
} from './ai-usage.controller';
import { AiUsageService } from './ai-usage.service';
import { DatabaseModule } from '../../common/database/database.module';

@Module({
  imports: [DatabaseModule],
  controllers: [
    AiUsageController,
    AiUsageProjectsController,
    AiUsageCallsController,
    AiUsageChatsController,
    AiAccountController,
  ],
  providers: [AiUsageService],
})
export class AiUsageModule {}
