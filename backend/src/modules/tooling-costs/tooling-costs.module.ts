import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../common/database/database.module';
import { ExchangeRateModule } from '../../common/exchange-rate/exchange-rate.module';
import { ToolingCostController } from './controllers/tooling-cost.controller';
import { ToolingCostService } from './services/tooling-cost.service';
import { ToolingCatalogController } from './controllers/tooling-catalog.controller';
import { ToolingCatalogService } from './services/tooling-catalog.service';

@Module({
  imports: [DatabaseModule, ExchangeRateModule],
  controllers: [ToolingCostController, ToolingCatalogController],
  providers: [ToolingCostService, ToolingCatalogService],
  exports: [ToolingCostService],
})
export class ToolingCostsModule {}
