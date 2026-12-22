import { Global, Module } from '@nestjs/common';

import { AiAccountService } from './ai-account.service';
import { AiBudgetService } from './ai-budget.service';

@Global()
@Module({
  providers: [AiAccountService, AiBudgetService],
  exports: [AiAccountService, AiBudgetService],
})
export class AiModule {}
