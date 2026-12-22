import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { BomItemStarsController } from './bom-item-stars.controller';
import { BOMItemsController } from './bom-items.controller';
import { BOMItemsService } from './bom-items.service';
import { BomItemCostService } from './services/bom-item-cost.service';
import { BomItemStarsService } from './services/bom-item-stars.service';
import { FileStorageService } from './services/file-storage.service';
import { PartModelFileService } from './services/part-model-file.service';
import { StepConverterService } from './services/step-converter.service';
import { DatabaseModule } from '../../common/database/database.module';
import { ExchangeRateModule } from '../../common/exchange-rate/exchange-rate.module';
import { LoggerModule } from '../../common/logger/logger.module';

@Module({
  imports: [DatabaseModule, LoggerModule, ConfigModule, ExchangeRateModule],
  controllers: [BOMItemsController, BomItemStarsController],
  providers: [
    BOMItemsService,
    BomItemCostService,
    BomItemStarsService,
    FileStorageService,
    PartModelFileService,
    StepConverterService,
  ],
  exports: [
    BOMItemsService,
    BomItemCostService,
    FileStorageService,
    PartModelFileService,
    StepConverterService,
  ],
})
export class BOMItemsModule {}
