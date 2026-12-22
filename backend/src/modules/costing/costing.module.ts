import { Module } from '@nestjs/common';
import { CostAggregationService } from './cost-aggregation.service';
import { LocationComparisonService } from './location-comparison.service';
import { ExcelReportService } from './excel-report.service';
import { CostAnalysisController } from './cost-analysis.controller';
import { DatabaseModule } from '../../common/database/database.module';
import { LoggerModule } from '../../common/logger/logger.module';
import { ExchangeRateModule } from '../../common/exchange-rate/exchange-rate.module';
import { BOMItemsModule } from '../bom-items/bom-items.module';
import { QuoteRatesModule } from '../../common/quote-rates/quote-rates.module';

@Module({
  imports: [
    DatabaseModule,
    LoggerModule,
    ExchangeRateModule,
    BOMItemsModule,
    QuoteRatesModule,
  ],
  controllers: [CostAnalysisController],
  providers: [CostAggregationService, LocationComparisonService, ExcelReportService],
  exports: [CostAggregationService, LocationComparisonService, ExcelReportService],
})
export class CostingModule {}
