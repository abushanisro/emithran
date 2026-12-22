import { Global, Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { SessionActivityService } from './session-activity.service';
import { SessionController } from './session.controller';

@Global()
@Module({
  imports: [DatabaseModule],
  controllers: [SessionController],
  providers: [SessionActivityService],
  exports: [SessionActivityService],
})
export class SessionModule {}
