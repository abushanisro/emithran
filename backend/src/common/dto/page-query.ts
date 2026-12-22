import { ApiPropertyOptional } from '@nestjs/swagger';
import { BadRequestException } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export const PAGE_LIMIT_DEFAULT = 50;
export const PAGE_LIMIT_MAX = 200;
export const PAGE_LIMIT_PICKER_MAX = 1000;

export class PageQueryDto {
  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: PAGE_LIMIT_MAX,
    default: PAGE_LIMIT_DEFAULT,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PAGE_LIMIT_MAX)
  limit: number = PAGE_LIMIT_DEFAULT;

  @ApiPropertyOptional({
    description:
      'Fields to sort by, `+` ascending and `-` descending, e.g. +name,-createdAt',
    example: '+name,-createdAt',
  })
  @IsOptional()
  @IsString()
  sort?: string;
}

export interface SortTerm {
  field: string;
  ascending: boolean;
}

export function parseSort(
  sort: string | undefined,
  allowed: readonly string[],
  map: Readonly<Record<string, string>> = {},
): SortTerm[] {
  if (!sort) return [];
  const terms: SortTerm[] = [];
  for (const raw of sort
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)) {
    const ascending = !raw.startsWith('-');
    const field = raw.replace(/^[+-]/, '').trim();
    if (!allowed.includes(field))
      throw new BadRequestException(
        `Cannot sort by "${field}". Allowed: ${allowed.join(', ')}.`,
      );
    terms.push({ field: map[field] ?? field, ascending });
  }
  return terms;
}

export function pageRange(page: number, limit: number): [number, number] {
  const from = (page - 1) * limit;
  return [from, from + limit - 1];
}
