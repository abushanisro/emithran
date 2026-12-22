import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { HttpModule } from '@nestjs/axios';
import { HealthController } from './health.controller';
import { DatabaseHealthIndicator } from './indicators/database.health';
import { EngineHealthIndicator } from './indicators/engine.health';
import { FileStoreHealthIndicator } from './indicators/file-store.health';
import { DatabaseModule } from '../../common/database/database.module';

@Module({
  imports: [TerminusModule, HttpModule, DatabaseModule],
  controllers: [HealthController],
  providers: [DatabaseHealthIndicator, EngineHealthIndicator, FileStoreHealthIndicator],
})
export class HealthModule {}
