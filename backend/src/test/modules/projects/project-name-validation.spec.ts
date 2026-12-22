import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import {
  CreateProjectDto,
  UpdateProjectDto,
} from '../../../modules/projects/dto/projects.dto';

async function check<T extends object>(
  cls: new () => T,
  body: object,
): Promise<{ dto: T; errors: string[] }> {
  const dto = plainToInstance(cls, body);
  const errors = await validate(dto);
  return {
    dto,
    errors: errors
      .filter((e) => e.property === 'name')
      .flatMap((e) => Object.values(e.constraints ?? {})),
  };
}

describe('project name validation', () => {
  it.each([['   '], ['\t\n '], [' a ']])(
    'refuses a name with fewer than 2 real characters (%j)',
    async (name) => {
      const { errors } = await check(CreateProjectDto, { name });
      expect(errors.length).toBeGreaterThan(0);
    },
  );

  it('stores the name without its surrounding spaces', async () => {
    const { dto, errors } = await check(CreateProjectDto, { name: '  Pump housing  ' });
    expect(errors).toEqual([]);
    expect(dto.name).toBe('Pump housing');
  });

  it('applies the same rule when a project is renamed', async () => {
    expect(
      (await check(UpdateProjectDto, { name: '   ' })).errors.length,
    ).toBeGreaterThan(0);
    expect((await check(UpdateProjectDto, { name: ' Valve ' })).dto.name).toBe('Valve');
  });

  it('still lets an update leave the name out', async () => {
    expect((await check(UpdateProjectDto, { description: 'x' })).errors).toEqual([]);
  });
});
