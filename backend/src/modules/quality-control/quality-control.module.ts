import { Module } from '@nestjs/common';
import { QualityControlController } from './quality-control.controller';
import { QualityInspectionService } from './services/quality-inspection.service';
import { DatabaseModule } from '@/common/database/database.module';

@Module({
  imports: [DatabaseModule],
  controllers: [QualityControlController],
  providers: [QualityInspectionService],
  exports: [QualityInspectionService],
})
export class QualityControlModule {}
