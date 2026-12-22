import {
  ValidationOptions,
  IsString,
  IsEnum,
  IsOptional,
  MinLength,
  MaxLength,
  IsBoolean,
  IsNotEmpty,
  Matches,
} from 'class-validator';
import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';

export function IsOptionalString(message?: string, options?: ValidationOptions) {
  return applyDecorators(
    IsOptional(),
    IsString({ message: message || 'This field must be text' }),
  );
}

export function IsOptionalEnum(
  enumObject: any,
  message?: string,
  options?: ValidationOptions,
) {
  const enumValues = Object.values(enumObject).join(', ');
  return applyDecorators(
    IsOptional(),
    IsEnum(enumObject, {
      message: message || `This field must be one of: ${enumValues}`,
    }),
  );
}

export function IsOptionalBoolean(message?: string, options?: ValidationOptions) {
  return applyDecorators(
    IsOptional(),
    Transform(({ value }) => {
      if (typeof value !== 'string') return value;
      if (value.toLowerCase() === 'true') return true;
      if (value.toLowerCase() === 'false') return false;
      return value;
    }),
    IsBoolean({ message: message || 'This field must be true or false' }),
  );
}

export function IsProjectName(message?: string, options?: ValidationOptions) {
  return applyDecorators(
    Transform(({ value }: { value: unknown }) =>
      typeof value === 'string' ? value.trim() : value,
    ),
    IsString({ message: 'Project name must be text' }),
    MinLength(2, { message: 'Project name must be at least 2 characters long' }),
    MaxLength(100, { message: 'Project name must be no more than 100 characters long' }),
    Matches(/^[a-zA-Z0-9\s\-_\.–— ’“”\(\)\[\]\/\&\,\:\;]+$/, {
      message:
        'Project name can only contain letters, numbers, spaces, hyphens, dashes, underscores, periods, and common punctuation',
    }),
    IsNotEmpty({ message: 'Project name is required' }),
  );
}
