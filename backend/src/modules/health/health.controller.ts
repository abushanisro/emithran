import { Controller, Get, VERSION_NEUTRAL } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';
import { HealthCheckService, HealthCheck, HealthCheckResult } from '@nestjs/terminus';
import { DatabaseHealthIndicator } from './indicators/database.health';
import { EngineHealthIndicator } from './indicators/engine.health';
import { FileStoreHealthIndicator } from './indicators/file-store.health';
import { PlatformAdmin } from '../../common/authz/authz-policy';
import { Public } from '../../common/decorators/public.decorator';

@ApiTags('Health')
@Controller({ path: 'health', version: VERSION_NEUTRAL })
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly databaseIndicator: DatabaseHealthIndicator,
    private readonly engineIndicator: EngineHealthIndicator,
    private readonly fileStoreIndicator: FileStoreHealthIndicator,
    private readonly config: ConfigService,
  ) {}

  @Public()
  @Get('live')
  @ApiOperation({ summary: 'Liveness (process only, no dependencies)' })
  @ApiResponse({ status: 200, description: 'Process is alive' })
  live(): { status: 'ok'; env: string } {
    return { status: 'ok', env: this.config.get<string>('APP_ENV', 'local') };
  }

  @Public()
  @Get('ready')
  @ApiOperation({ summary: 'Readiness (database, file store and engines)' })
  @ApiResponse({ status: 200, description: 'Dependencies are reachable' })
  @ApiResponse({ status: 503, description: 'A dependency is not ready' })
  @HealthCheck()
  ready(): Promise<HealthCheckResult> {
    return this.health.check([
      () => this.databaseIndicator.isReachable('database'),
      () => this.fileStoreIndicator.check('file_store'),
      () => this.engineIndicator.check('cad_engine', 'CAD_ENGINE_URL', '/ready'),
    ]);
  }

  @Public()
  @Get()
  @ApiOperation({ summary: 'Overall health check' })
  @ApiResponse({ status: 200, description: 'Service is healthy' })
  @ApiResponse({ status: 503, description: 'Service is unhealthy' })
  @HealthCheck()
  check(): Promise<HealthCheckResult> {
    return this.health.check([() => this.databaseIndicator.isHealthy('database')]);
  }

  @PlatformAdmin()
  @Get('db')
  @ApiOperation({ summary: 'Database health check with table verification' })
  @ApiResponse({ status: 200, description: 'Database is healthy' })
  @ApiResponse({ status: 503, description: 'Database is unhealthy' })
  @HealthCheck()
  checkDatabase(): Promise<HealthCheckResult> {
    return this.health.check([() => this.databaseIndicator.checkDatabase('database')]);
  }
}
