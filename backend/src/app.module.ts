import { type BeforeApplicationShutdown, Logger, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { HttpModule } from '@nestjs/axios';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ClientIpThrottlerGuard } from './common/guards/client-ip-throttler.guard';
import { throttlerOptions } from './common/throttling/throttlers';
import { OrgThrottleInterceptor } from './common/throttling/org-throttle.interceptor';

import { ProjectsModule } from './modules/projects/projects.module';
import { VendorsModule } from './modules/vendors/vendors.module';
import { BOMsModule } from './modules/boms/boms.module';
import { BOMItemsModule } from './modules/bom-items/bom-items.module';
import { CadUploadsModule } from './modules/cad-uploads/cad-uploads.module';
import { AuditModule } from './common/audit/audit.module';
import { AiModule } from './common/ai/ai.module';
import { ProcessesModule } from './modules/processes/processes.module';
import { RawMaterialsModule } from './modules/raw-materials/raw-materials.module';
import { ToolingCostsModule } from './modules/tooling-costs/tooling-costs.module';
import { ChildPartsModule } from './modules/child-parts/child-parts.module';
import { PackagingLogisticsModule } from './modules/packaging-logistics/packaging-logistics.module';
import { ProcuredPartsModule } from './modules/procured-parts/procured-parts.module';
import { MHRModule } from './modules/mhr/mhr.module';
import { LHRModule } from './modules/lhr/lhr.module';
import { CalculatorsModule } from './modules/calculators/calculators.module';
import { HealthModule } from './modules/health/health.module';
import { SupplierEvaluationModule } from './modules/supplier-evaluation/supplier-evaluation.module';
import { SupplierEvaluationGroupsModule } from './modules/supplier-evaluation-groups/supplier-evaluation-groups.module';
import { RfqModule } from './modules/rfq/rfq.module';
import { SupplierNominationsModule } from './modules/supplier-nominations/supplier-nominations.module';
import { ProductionPlanningModule } from './modules/production-planning/production-planning.module';
import { ProcessPlanningModule } from './modules/process-planning/process-planning.module';
import { QualityControlModule } from './modules/quality-control/quality-control.module';
import { ProjectReportsModule } from './modules/project-reports/project-reports.module';
import { VaveModule } from './modules/vave/vave.module';
import { BenchmarkSessionsModule } from './modules/benchmark-sessions/benchmark-sessions.module';
import { ProfileModule } from './modules/profile/profile.module';
import { OrganizationsModule } from './modules/organizations/organizations.module';
import { AiUsageModule } from './modules/ai-usage/ai-usage.module';
import { CostingModule } from './modules/costing/costing.module';
import { MaterialPricesModule } from './modules/material-prices/material-prices.module';
import { ModelPreviewsModule } from './modules/model-previews/model-previews.module';
import { FxModule } from './common/fx/fx.module';
import { QuoteRatesModule } from './common/quote-rates/quote-rates.module';
import { LoggerModule } from './common/logger/logger.module';
import { DatabaseService } from './common/database/database.service';
import { RequestAuthGuard } from './common/guards/request-auth.guard';
import { AuthzGuard } from './common/guards/authz.guard';
import { AuthzModule } from './common/authz/authz.module';
import { SessionModule } from './common/session/session.module';
import { AuthModule } from './modules/auth/auth.module';
import { StorageModule } from './common/storage/storage.module';
import { DatabaseModule } from './common/database/database.module';
import { validate } from './config/env.validation';
import { AppController } from './app.controller';
import { OptionalModuleGuard } from './common/modules/optional-module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['../.env', '.env'],
      validate,
    }),

    ThrottlerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        throttlerOptions((name, fallback) => config.get<number>(name, fallback)),
    }),

    HttpModule.register({
      timeout: 5000,
      maxRedirects: 5,
    }),

    LoggerModule,
    ProjectsModule,
    VendorsModule,
    BOMsModule,
    BOMItemsModule,
    CadUploadsModule,
    AuditModule,
    AiModule,
    ProcessesModule,
    RawMaterialsModule,
    ToolingCostsModule,
    ChildPartsModule,
    PackagingLogisticsModule,
    ProcuredPartsModule,
    MHRModule,
    LHRModule,
    CalculatorsModule,
    HealthModule,
    SupplierEvaluationModule,
    SupplierEvaluationGroupsModule,
    RfqModule,
    SupplierNominationsModule,
    ProductionPlanningModule,
    ProcessPlanningModule,
    QualityControlModule,
    ProjectReportsModule,
    VaveModule,
    BenchmarkSessionsModule,
    CostingModule,
    ProfileModule,
    OrganizationsModule,
    AiUsageModule,
    ModelPreviewsModule,
    MaterialPricesModule,
    FxModule,
    QuoteRatesModule,
    SessionModule,
    AuthModule,
    AuthzModule,
    DatabaseModule,
    StorageModule,
  ],
  controllers: [AppController],
  providers: [
    DatabaseService,
    {
      provide: APP_GUARD,
      useClass: OptionalModuleGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RequestAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: AuthzGuard,
    },
    {
      provide: APP_GUARD,
      useClass: ClientIpThrottlerGuard,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: OrgThrottleInterceptor,
    },
  ],
})
export class AppModule implements BeforeApplicationShutdown {
  beforeApplicationShutdown(signal?: string): void {
    new Logger('Shutdown').log(
      `${signal ?? 'Stop'} received: finishing requests in flight, then stopping`,
    );
  }
}
