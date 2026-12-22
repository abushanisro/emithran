import { BelongsToModule } from '../../../common/modules/optional-module';
import {
  Controller,
  Get,
  Param,
  Delete,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import {
  createResponse,
  ApiResponse as StandardApiResponse,
} from '@/common/dto/api-response.dto';
import { ProductionEntryService } from '../services/production-entry.service';
import { WeeklySummaryDto } from '../dto/production-entry.dto';
import { RequestAuthGuard } from '@/common/guards/request-auth.guard';
import { OrgRole } from '../../../common/authz/authz-policy';

@ApiTags('production-entries')
@ApiBearerAuth()
@UseGuards(RequestAuthGuard)
@OrgRole('member')
@BelongsToModule('production-planning')
@Controller('production-entries')
export class ProductionEntryController {
  constructor(private readonly productionEntryService: ProductionEntryService) {}

  @OrgRole('viewer')
  @Get('weekly-summary/:lotId')
  @ApiOperation({ summary: 'Get weekly production summary for a lot' })
  @ApiResponse({
    status: 200,
    description: 'Weekly summary retrieved successfully',
    type: [WeeklySummaryDto],
  })
  async getWeeklySummary(
    @Param('lotId') lotId: string,
  ): Promise<StandardApiResponse<WeeklySummaryDto[]>> {
    const result = await this.productionEntryService.getWeeklySummary(lotId);
    return createResponse(result);
  }

  @HttpCode(HttpStatus.NO_CONTENT)
  @Delete(':id')
  @ApiOperation({ summary: 'Delete a production entry' })
  @ApiResponse({
    status: 200,
    description: 'Production entry deleted successfully',
  })
  @ApiResponse({
    status: 404,
    description: 'Production entry not found',
  })
  async remove(
    @Param('id') id: string,
  ): Promise<StandardApiResponse<{ message: string }>> {
    await this.productionEntryService.deleteProductionEntry(id);
    return createResponse({ message: 'Production entry deleted successfully' });
  }
}
