import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { DatabaseService } from '../../../common/database/database.service';
import { Logger } from '../../../common/logger/logger.service';
import { RawMaterialsService } from '../raw-materials.service';
import { MaterialStockPricesService } from './material-stock-prices.service';
import { SaveRawMaterialEditorDto } from '../dto/raw-material-editor.dto';

@Injectable()
export class RawMaterialEditorService {
  constructor(
    private readonly database: DatabaseService,
    private readonly logger: Logger,
    private readonly rawMaterials: RawMaterialsService,
    private readonly stockPrices: MaterialStockPricesService,
  ) {}

  async load(id: string, userId: string, accessToken: string) {
    const [material, properties, stockPrices] = await Promise.all([
      this.rawMaterials.findOne(id, userId, accessToken),
      this.rawMaterials.getProperties(id, accessToken),
      this.stockPrices.listForMaterial(id, accessToken),
    ]);
    return {
      material,
      properties,
      stockPrices,
      stockForms: this.stockPrices.stockForms(),
    };
  }

  async save(
    id: string,
    dto: SaveRawMaterialEditorDto,
    userId: string,
    accessToken: string,
    organizationId: string | undefined,
  ) {
    await this.rawMaterials.findOne(id, userId, accessToken);

    const { data: owner, error: ownerError } = await this.database
      .getClient(accessToken)
      .from('raw_materials')
      .select('organization_id')
      .eq('id', id)
      .single();
    if (ownerError || !owner)
      throw new NotFoundException(`Raw material with ID ${id} not found`);
    assertCanEditMaterial(owner.organization_id, organizationId);

    const changedPrices = changedStockPrices(
      await this.stockPrices.listForMaterial(id, accessToken),
      dto.stockPrices,
    );
    if (changedPrices.length > 0) {
      throw new ForbiddenException(
        `Stock prices are shared across organizations and cannot be changed here (${changedPrices.join(', ')}).`,
      );
    }

    const known = new Set(
      (await this.rawMaterials.getProperties(id, accessToken)).map((p) => p.propertyKey),
    );
    const unknown = dto.properties.map((p) => p.propertyKey).filter((k) => !known.has(k));
    if (unknown.length > 0)
      throw new BadRequestException(`Material has no property: ${unknown.join(', ')}`);

    const db = this.database.getPrivilegedClient(
      'raw-material-editor: transactional save after organization ownership check',
    );
    const { error } = await db.rpc('save_raw_material_editor', {
      p_material_id: id,
      p_core: dto.core,
      p_properties: dto.properties,
      p_stock_prices: [],
    });
    if (error) {
      if (error.code === 'P0002') throw new NotFoundException(error.message);
      throw new InternalServerErrorException(`Failed to save material: ${error.message}`);
    }
    this.logger.log(
      `Raw material ${id} saved: ${dto.properties.length} property value(s), ${dto.stockPrices.length} stock price(s)`,
      'RawMaterialEditorService',
    );
    return this.load(id, userId, accessToken);
  }
}

export function assertCanEditMaterial(
  materialOrganizationId: string | null,
  callerOrganizationId: string | undefined,
): void {
  if (materialOrganizationId === null || materialOrganizationId === undefined) {
    throw new ForbiddenException(
      'Shared catalog materials cannot be edited. Create your own material from it instead.',
    );
  }
  if (!callerOrganizationId || materialOrganizationId !== callerOrganizationId) {
    throw new ForbiddenException('This material belongs to another organization.');
  }
}

export function changedStockPrices(
  current: readonly { stockForm: string; location: string; pricePerKg: number }[],
  submitted: readonly { stockForm: string; location: string; pricePerKg: number }[],
): string[] {
  const stored = new Map(
    current.map((c) => [`${c.stockForm}|${c.location}`, c.pricePerKg]),
  );
  return submitted
    .filter((p) => {
      const was = stored.get(`${p.stockForm}|${p.location}`);
      return (
        was === undefined ||
        Math.abs(was - p.pricePerKg) > 1e-9 * Math.max(1, Math.abs(was))
      );
    })
    .map((p) => `${p.stockForm} @ ${p.location}`);
}
