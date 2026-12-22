import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class AiUsageChatDto {
  @ApiProperty({ format: 'uuid', description: 'The BOM the chat made.' })
  @IsUUID()
  bomId!: string;
}
