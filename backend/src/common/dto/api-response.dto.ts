import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class ApiResponse<T> {
  @ApiProperty({ description: 'Response data' })
  data: T;

  @ApiPropertyOptional({ description: 'Error message if request failed' })
  error?: string | null;

  @ApiProperty({ description: 'Request timestamp' })
  timestamp: string;

  @ApiProperty({ description: 'Request correlation ID for tracing' })
  correlationId?: string;

  constructor(data: T, correlationId?: string) {
    this.data = data;
    this.error = null;
    this.timestamp = new Date().toISOString();
    this.correlationId = correlationId;
  }
}

export function createResponse<T>(data: T, correlationId?: string): ApiResponse<T> {
  return new ApiResponse(data, correlationId);
}
