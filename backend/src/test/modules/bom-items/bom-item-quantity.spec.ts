import { type ArgumentMetadata, type BadRequestException } from '@nestjs/common';

import { CustomValidationPipe } from '../../../common/pipes/validation.pipe';
import {
  BOMItemType,
  CreateBOMItemDto,
  UpdateBOMItemDto,
} from '../../../modules/bom-items/dto/bom-items.dto';

const pipe = new CustomValidationPipe({
  transform: true,
  whitelist: true,
  forbidNonWhitelisted: false,
});
const valid = {
  bomId: '7d2c1f0e-5b7a-4c1d-9e3f-2a6b8c4d0e11',
  name: 'Bracket',
  partNumber: 'BR-1',
  itemType: BOMItemType.CHILD_PART,
  quantity: 2,
};

async function fieldErrors(
  metatype: ArgumentMetadata['metatype'],
  body: Record<string, unknown>,
): Promise<Record<string, string[]> | null> {
  try {
    await pipe.transform(body, { type: 'body', metatype, data: '' });
    return null;
  } catch (error) {
    return (
      (error as BadRequestException).getResponse() as {
        fieldErrors: Record<string, string[]>;
      }
    ).fieldErrors;
  }
}

describe('BOM item quantity: greater than 0, as the form says', () => {
  it.each([0, -5])('refuses %p on create, under the quantity field', async (quantity) => {
    expect(await fieldErrors(CreateBOMItemDto, { ...valid, quantity })).toEqual({
      quantity: ['Quantity must be greater than 0'],
    });
  });

  it('refuses 0 on update', async () => {
    expect(await fieldErrors(UpdateBOMItemDto, { quantity: 0 })).toEqual({
      quantity: ['Quantity must be greater than 0'],
    });
  });

  it.each([1, 2, 0.5])('accepts %p', async (quantity) => {
    expect(await fieldErrors(CreateBOMItemDto, { ...valid, quantity })).toBeNull();
  });

  it('an update that leaves quantity out is still fine', async () => {
    expect(await fieldErrors(UpdateBOMItemDto, { name: 'Bracket v2' })).toBeNull();
  });
});
