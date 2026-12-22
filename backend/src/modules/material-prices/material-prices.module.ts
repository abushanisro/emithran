import { Module } from '@nestjs/common';

import { MaterialPriceRunner } from './material-price.runner';
import { MaterialPriceStore } from './material-price.store';
import { PriceIndexReader } from './price-index-reader';
import { DatabaseModule } from '../../common/database/database.module';

@Module({
  imports: [DatabaseModule],
  providers: [MaterialPriceStore, PriceIndexReader, MaterialPriceRunner],
})
export class MaterialPricesModule {}
