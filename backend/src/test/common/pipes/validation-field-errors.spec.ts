import {
  type ArgumentMetadata,
  type ArgumentsHost,
  type BadRequestException,
} from '@nestjs/common';
import { IsInt } from 'class-validator';

import { GlobalExceptionFilter } from '../../../common/filters/global-exception.filter';
import { CustomValidationPipe } from '../../../common/pipes/validation.pipe';
import { CreateProjectDto } from '../../../modules/projects/dto/projects.dto';

const pipe = new CustomValidationPipe({
  transform: true,
  whitelist: true,
  forbidNonWhitelisted: false,
});
const metadata: ArgumentMetadata = { type: 'body', metatype: CreateProjectDto, data: '' };

async function refusal(
  body: Record<string, unknown>,
  metatype: ArgumentMetadata['metatype'] = metadata.metatype,
): Promise<BadRequestException> {
  try {
    await pipe.transform(body, { ...metadata, metatype });
  } catch (error) {
    return error as BadRequestException;
  }
  throw new Error('the pipe accepted the body');
}

function problemFor(exception: unknown): Record<string, unknown> {
  const json = jest.fn();
  const response = {
    status: jest.fn().mockReturnValue({ type: jest.fn().mockReturnValue({ json }) }),
    setHeader: jest.fn(),
  };
  const request = {
    url: '/api/v1/projects',
    originalUrl: '/api/v1/projects',
    method: 'POST',
    headers: {},
    ip: '127.0.0.1',
    get: () => 'jest',
    connection: {},
  };
  const host = {
    switchToHttp: () => ({ getResponse: () => response, getRequest: () => request }),
  } as unknown as ArgumentsHost;
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  new GlobalExceptionFilter().catch(exception, host);
  return (json.mock.calls as unknown[][])[0][0] as Record<string, unknown>;
}

describe('validation refusals name the rule and the field', () => {
  it("keeps the DTO's own message and keys it by the field", async () => {
    const problem = problemFor(await refusal({ name: 'Pump <housing>' }));

    const rule =
      'Project name can only contain letters, numbers, spaces, hyphens, dashes, underscores, periods, and common punctuation';
    expect(problem.status).toBe(400);
    expect(problem.detail).toBe(rule);
    expect(problem.errors).toEqual({ name: [rule] });
  });

  it('lists every broken rule, each under its own field', async () => {
    const problem = problemFor(await refusal({ name: 'A', estimatedAnnualVolume: 'x' }));

    expect(Object.keys(problem.errors as object).sort()).toEqual([
      'estimatedAnnualVolume',
      'name',
    ]);
    expect((problem.errors as Record<string, string[]>).name).toEqual([
      'Project name must be at least 2 characters long',
    ]);
    expect(problem.detail).toContain('Project name must be at least 2 characters long');
  });

  it("still humanizes class-validator's own default messages", async () => {
    class Order {
      @IsInt()
      lineCount!: number;
    }
    const error = await refusal({ lineCount: 'two' }, Order);
    expect((error.getResponse() as { fieldErrors: unknown }).fieldErrors).toEqual({
      lineCount: ['Line Count must be a whole number'],
    });
  });
});
