import {
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { DatabaseService } from '../../../common/database/database.service';
import { STOCK_FORMS } from '../dto/material-stock-price.dto';

export interface MaterialStockPrice {
  stockForm: string;
  location: string;
  pricePerKg: number;
  currencyCode: string;
  source: string;
  priceAsOf: string | null;
  staleSince: string | null;
}

@Injectable()
export class MaterialStockPricesService {
  constructor(private readonly database: DatabaseService) {}

  stockForms(): readonly string[] {
    return STOCK_FORMS;
  }

  private async referenceOf(materialId: string, accessToken: string): Promise<string> {
    const { data, error } = await this.database
      .getUserClient(accessToken)
      .from('raw_materials')
      .select('grade, name')
      .eq('id', materialId)
      .maybeSingle();
    if (error)
      throw new InternalServerErrorException(`Failed to read material: ${error.message}`);
    if (!data) throw new NotFoundException(`Raw material ${materialId} not found`);
    return (data.name || data.grade) as string;
  }

  async listForMaterial(
    materialId: string,
    accessToken: string,
  ): Promise<MaterialStockPrice[]> {
    const reference = await this.referenceOf(materialId, accessToken);
    const { data, error } = await this.database
      .getUserClient(accessToken)
      .from('material_stock_prices')
      .select(
        'stock_form, location, price_per_kg, currency_code, source, price_as_of, stale_since',
      )
      .eq('reference_material', reference)
      .order('location', { ascending: true })
      .order('stock_form', { ascending: true });
    if (error)
      throw new InternalServerErrorException(
        `Failed to read stock prices: ${error.message}`,
      );
    return (data ?? []).map((r: any) => ({
      stockForm: r.stock_form,
      location: r.location,
      pricePerKg: Number(r.price_per_kg),
      currencyCode: r.currency_code,
      source: r.source,
      priceAsOf: r.price_as_of ?? null,
      staleSince: r.stale_since ?? null,
    }));
  }
}
