import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { CreateRfqDto } from '../../rfq/dto/create-rfq.dto';
import {
  CreateCommentDto,
  CreateRemarkDto,
} from '../../production-planning/dto/remark.dto';

const errorsOf = (cls: new () => object, body: object) =>
  validate(plainToInstance(cls, body));
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('request bodies are bounded', () => {
  it('an RFQ names a bounded number of parts and vendors', async () => {
    const base = { name: 'n', bomItemIds: [uuid(1)], vendorIds: [uuid(2)] };
    expect(
      (
        await errorsOf(CreateRfqDto, {
          ...base,
          bomItemIds: Array.from({ length: 201 }, (_, i) => uuid(i)),
        })
      ).some((e) => e.property === 'bomItemIds'),
    ).toBe(true);
    expect(
      (
        await errorsOf(CreateRfqDto, {
          ...base,
          vendorIds: Array.from({ length: 101 }, (_, i) => uuid(i)),
        })
      ).some((e) => e.property === 'vendorIds'),
    ).toBe(true);
    expect(
      (await errorsOf(CreateRfqDto, base)).some(
        (e) => e.property === 'bomItemIds' || e.property === 'vendorIds',
      ),
    ).toBe(false);
  });

  it('remark text, comments and tags have limits', async () => {
    const remark = {
      lotId: uuid(1),
      title: 't',
      remarkType: 'quality',
      priority: 'low',
      appliesTo: 'lot',
    };
    expect(
      (
        await errorsOf(CreateRemarkDto, { ...remark, description: 'x'.repeat(5001) })
      ).some((e) => e.property === 'description'),
    ).toBe(true);
    expect(
      (await errorsOf(CreateRemarkDto, { ...remark, tags: Array(51).fill('a') })).some(
        (e) => e.property === 'tags',
      ),
    ).toBe(true);
    expect(
      (await errorsOf(CreateRemarkDto, { ...remark, tags: ['a'.repeat(101)] })).some(
        (e) => e.property === 'tags',
      ),
    ).toBe(true);
    expect(
      (
        await errorsOf(CreateCommentDto, {
          remarkId: uuid(1),
          commentText: 'x'.repeat(5001),
        })
      ).some((e) => e.property === 'commentText'),
    ).toBe(true);
    expect(
      (await errorsOf(CreateCommentDto, { remarkId: uuid(1), commentText: 'fine' }))
        .length,
    ).toBe(0);
  });
});
