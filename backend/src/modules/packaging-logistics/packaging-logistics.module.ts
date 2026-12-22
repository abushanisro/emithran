import { Module } from '@nestjs/common';
import { PackagingLogisticsCostController } from './packaging-logistics-cost.controller';
import { PackagingLogisticsCostService } from './packaging-logistics-cost.service';
import { DatabaseModule } from '../../common/database/database.module';
import { LoggerModule } from '../../common/logger/logger.module';

@Module({
  imports: [DatabaseModule, LoggerModule],
  controllers: [PackagingLogisticsCostController],
  providers: [PackagingLogisticsCostService],
  exports: [PackagingLogisticsCostService],
})
export class PackagingLogisticsModule {}
