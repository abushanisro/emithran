import { Module } from '@nestjs/common';

import { DatabaseModule } from '../database/database.module';
import { QuoteRatesController } from './quote-rates.controller';
import { QuoteRatesService } from './quote-rates.service';

@Module({
  imports: [DatabaseModule],
  controllers: [QuoteRatesController],
  providers: [QuoteRatesService],
  exports: [QuoteRatesService],
})
export class QuoteRatesModule {}
