import { Module } from '@nestjs/common';
import { ProcuredPartsCostController } from './procured-parts-cost.controller';
import { ProcuredPartsCostService } from './procured-parts-cost.service';
import { DatabaseModule } from '../../common/database/database.module';
import { LoggerModule } from '../../common/logger/logger.module';

@Module({
  imports: [DatabaseModule, LoggerModule],
  controllers: [ProcuredPartsCostController],
  providers: [ProcuredPartsCostService],
  exports: [ProcuredPartsCostService],
})
export class ProcuredPartsModule {}
