interface User {
  id: string;
  email: string;
  [key: string]: any;
}
import { BelongsToModule } from '../../../common/modules/optional-module';
import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';
import { RequestAuthGuard } from '@/common/guards/request-auth.guard';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { ProductionProcessService } from '../services/production-process.service';
import { ProductionProcessResponseDto } from '../dto/production-lot.dto';
import { OrgRole } from '../../../common/authz/authz-policy';

@ApiTags('Production Processes')
@OrgRole('member')
@BelongsToModule('production-planning')
@Controller('production-processes')
@UseGuards(RequestAuthGuard)
export class ProductionProcessController {
  constructor(private readonly productionProcessService: ProductionProcessService) {}

  @OrgRole('viewer')
  @Get('/lot/:lotId')
  @ApiOperation({ summary: 'Get all processes for a production lot' })
  @ApiResponse({ type: [ProductionProcessResponseDto] })
  async getProcessesByLot(
    @Param('lotId') lotId: string,
    @CurrentUser() user: User,
  ): Promise<ProductionProcessResponseDto[]> {
    return this.productionProcessService.getProcessesByLot(lotId, user.id);
  }
}
