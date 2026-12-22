import { Module } from '@nestjs/common';

import { ModelPreviewRunner } from './model-preview.runner';
import { ModelPreviewStore } from './model-preview.store';
import {
  ModelPreviewsController,
  ModelViewsController,
} from './model-previews.controller';
import { ModelPreviewsService } from './model-previews.service';
import { DatabaseModule } from '../../common/database/database.module';
import { BOMItemsModule } from '../bom-items/bom-items.module';

@Module({
  imports: [DatabaseModule, BOMItemsModule],
  controllers: [ModelPreviewsController, ModelViewsController],
  providers: [ModelPreviewStore, ModelPreviewRunner, ModelPreviewsService],
  exports: [ModelPreviewsService],
})
export class ModelPreviewsModule {}
