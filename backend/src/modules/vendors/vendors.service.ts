import {
  Injectable,
  NotFoundException,
  InternalServerErrorException,
  BadRequestException,
  HttpException,
} from '@nestjs/common';
import { Logger } from '../../common/logger/logger.service';
import { DatabaseService } from '../../common/database/database.service';
import { readWorkbook } from '../../common/heavy-work/heavy-work';
import {
  CreateVendorDto,
  UpdateVendorDto,
  QueryVendorsDto,
  CreateVendorEquipmentDto,
  UpdateVendorEquipmentDto,
} from './dto/vendor.dto';
import {
  MatchVendorsDto,
  RankedVendor,
  RankedProcessGroup,
} from './dto/match-vendors.dto';
import { validate as isValidUUID } from 'uuid';
import { orIlikeContains } from '../../common/db/postgrest-filter';

export const VENDOR_IMPORT_MAX_BYTES = 10 * 1024 * 1024;
export const VENDOR_IMPORT_MAX_ROWS = 20000;
export const VENDOR_CSV_MAX_LINE_LENGTH = 20000;

@Injectable()
export class VendorsService {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly logger: Logger,
  ) {}

  async findAll(query: QueryVendorsDto, userId: string, accessToken: string) {
    this.logger.log("Fetching vendors for the caller's organization", 'VendorsService');

    const page = query.page || 1;
    const limit = Math.min(query.limit || 20, 100);
    const from = (page - 1) * limit;
    const to = from + limit - 1;

    let queryBuilder = this.databaseService
      .getClient(accessToken)
      .from('vendor_summary')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false });

    if (query.search) {
      queryBuilder = queryBuilder.or(
        orIlikeContains(['name', 'city', 'state', 'supplier_code'], query.search),
      );
    }

    if (query.status) {
      queryBuilder = queryBuilder.eq('status', query.status);
    }

    if (query.vendorType) {
      queryBuilder = queryBuilder.eq('vendor_type', query.vendorType);
    }

    if (query.city) {
      queryBuilder = queryBuilder.eq('city', query.city);
    }
    if (query.state) {
      queryBuilder = queryBuilder.eq('state', query.state);
    }
    if (query.country) {
      queryBuilder = queryBuilder.eq('country', query.country);
    }

    if (query.process && query.process.length > 0) {
      queryBuilder = queryBuilder.overlaps('process', query.process);
    }

    if (query.industries && query.industries.length > 0) {
      queryBuilder = queryBuilder.contains('industries', query.industries);
    }

    if (query.certifications && query.certifications.length > 0) {
      queryBuilder = queryBuilder.contains('certifications', query.certifications);
    }

    queryBuilder = queryBuilder.range(from, to);

    const { data, error, count } = await queryBuilder;

    if (error) {
      this.logger.error(`Error fetching vendors: ${error.message}`, 'VendorsService');
      throw new InternalServerErrorException(
        'Unable to retrieve vendors. Please try again later.',
      );
    }

    let filteredData = data || [];
    if (
      query.equipmentType ||
      query.minTonnage ||
      query.maxTonnage ||
      query.minBedLength ||
      query.minBedWidth ||
      query.minBedHeight
    ) {
      const vendorIds = filteredData.map((v) => v.id);
      if (vendorIds.length > 0) {
        const matchingVendorIds = await this.findVendorsWithMatchingEquipment(
          vendorIds,
          {
            equipmentType: query.equipmentType,
            minTonnage: query.minTonnage,
            maxTonnage: query.maxTonnage,
            minBedLength: query.minBedLength,
            minBedWidth: query.minBedWidth,
            minBedHeight: query.minBedHeight,
          },
          accessToken,
        );
        filteredData = filteredData.filter((v) => matchingVendorIds.includes(v.id));
      }
    }

    return {
      vendors: filteredData,
      total: count || 0,
      page,
      limit,
    };
  }

  private async findVendorsWithMatchingEquipment(
    vendorIds: string[],
    filters: {
      equipmentType?: string;
      minTonnage?: number;
      maxTonnage?: number;
      minBedLength?: number;
      minBedWidth?: number;
      minBedHeight?: number;
    },
    accessToken: string,
  ): Promise<string[]> {
    let equipmentQuery = this.databaseService
      .getClient(accessToken)
      .from('vendor_equipment')
      .select('vendor_id')
      .in('vendor_id', vendorIds);

    if (filters.equipmentType) {
      equipmentQuery = equipmentQuery.eq('equipment_type', filters.equipmentType);
    }

    if (filters.minTonnage !== undefined) {
      equipmentQuery = equipmentQuery.gte('tonnage', filters.minTonnage);
    }

    if (filters.maxTonnage !== undefined) {
      equipmentQuery = equipmentQuery.lte('tonnage', filters.maxTonnage);
    }

    if (filters.minBedLength !== undefined) {
      equipmentQuery = equipmentQuery.gte('bed_size_length_mm', filters.minBedLength);
    }

    if (filters.minBedWidth !== undefined) {
      equipmentQuery = equipmentQuery.gte('bed_size_width_mm', filters.minBedWidth);
    }

    if (filters.minBedHeight !== undefined) {
      equipmentQuery = equipmentQuery.gte('bed_size_height_mm', filters.minBedHeight);
    }

    const { data, error } = await equipmentQuery;

    if (error) {
      this.logger.error(
        `Error filtering by equipment: ${error.message}`,
        'VendorsService',
      );
      return vendorIds;
    }

    return [...new Set(data?.map((e) => e.vendor_id) || [])];
  }

  async findOne(id: string, userId: string, accessToken: string) {
    this.logger.log(`Fetching vendor: ${id}`, 'VendorsService');

    if (!this.isValidUUID(id)) {
      this.logger.warn(`Invalid UUID format provided: ${id}`, 'VendorsService');
      throw new BadRequestException('Please provide a valid vendor ID.');
    }

    const { data, error } = await this.databaseService
      .getClient(accessToken)
      .from('vendors')
      .select('*')
      .eq('id', id)
      .single();

    if (error || !data) {
      this.logger.error(`Vendor not found: ${id}`, 'VendorsService');
      throw new NotFoundException('The requested vendor could not be found.');
    }

    return this.convertToCamelCase(data);
  }

  private isValidUUID(id: string): boolean {
    try {
      return isValidUUID(id);
    } catch {
      return false;
    }
  }

  async create(
    createVendorDto: CreateVendorDto,
    userId: string,
    accessToken: string,
    organizationId: string,
  ) {
    this.logger.log('Creating vendor', 'VendorsService');

    const vendorData = this.convertToSnakeCase(createVendorDto);

    const { data, error } = await this.databaseService
      .getClient(accessToken)
      .from('vendors')
      .insert({
        ...vendorData,
        user_id: userId,
        organization_id: organizationId,
      })
      .select()
      .single();

    if (error) {
      this.logger.error(`Error creating vendor: ${error.message}`, 'VendorsService');
      if (
        error.message.includes('duplicate key') &&
        error.message.includes('vendors_supplier_code')
      ) {
        throw new BadRequestException(
          'This supplier code is already in use. Please use a different code.',
        );
      }
      if (
        error.message.includes('duplicate key') &&
        error.message.includes('vendors_name')
      ) {
        throw new BadRequestException(
          'A vendor with this name already exists. Please choose a different name.',
        );
      }
      throw new InternalServerErrorException(
        'Unable to create the vendor. Please try again later.',
      );
    }

    return data;
  }

  async update(
    id: string,
    updateVendorDto: UpdateVendorDto,
    userId: string,
    accessToken: string,
  ) {
    this.logger.log(`Updating vendor: ${id}`, 'VendorsService');

    await this.findOne(id, userId, accessToken);

    const vendorData = this.convertToSnakeCase(updateVendorDto);

    const { data, error } = await this.databaseService
      .getClient(accessToken)
      .from('vendors')
      .update(vendorData)
      .eq('id', id)
      .select()
      .single();

    if (error) {
      this.logger.error(`Error updating vendor: ${error.message}`, 'VendorsService');
      if (
        error.message.includes('duplicate key') &&
        error.message.includes('vendors_supplier_code')
      ) {
        throw new BadRequestException(
          'This supplier code is already in use. Please use a different code.',
        );
      }
      if (
        error.message.includes('duplicate key') &&
        error.message.includes('vendors_name')
      ) {
        throw new BadRequestException(
          'A vendor with this name already exists. Please choose a different name.',
        );
      }
      throw new InternalServerErrorException(
        'Unable to update the vendor. Please try again later.',
      );
    }

    return data;
  }

  async remove(id: string, userId: string, accessToken: string) {
    this.logger.log(`Deleting vendor: ${id}`, 'VendorsService');

    await this.findOne(id, userId, accessToken);

    const { error } = await this.databaseService
      .getClient(accessToken)
      .from('vendors')
      .delete()
      .eq('id', id);

    if (error) {
      this.logger.error(`Error deleting vendor: ${error.message}`, 'VendorsService');
      if (error.message.includes('foreign key') || error.message.includes('violates')) {
        throw new BadRequestException(
          'Cannot delete this vendor because it is referenced by other data (equipment, services, contacts, etc.). Please remove all related data first.',
        );
      }
      throw new InternalServerErrorException(
        'Unable to delete the vendor. Please try again later.',
      );
    }

    return { message: 'Vendor deleted successfully' };
  }

  async removeAll(userId: string, accessToken: string, organizationId: string) {
    this.logger.log(
      `Deleting all vendors in organization ${organizationId}`,
      'VendorsService',
    );

    const { count } = await this.databaseService
      .getClient(accessToken)
      .from('vendors')
      .select('*', { count: 'exact', head: true })
      .eq('organization_id', organizationId);

    const { error } = await this.databaseService
      .getClient(accessToken)
      .from('vendors')
      .delete()
      .eq('organization_id', organizationId);

    if (error) {
      this.logger.error(`Error deleting vendors: ${error.message}`, 'VendorsService');
      throw new InternalServerErrorException(
        `Failed to delete vendors: ${error.message}`,
      );
    }

    return {
      message: 'Vendors deleted successfully',
      deleted: count || 0,
    };
  }

  async findEquipment(vendorId: string, userId: string, accessToken: string) {
    this.logger.log(`Fetching equipment for vendor: ${vendorId}`, 'VendorsService');

    await this.findOne(vendorId, userId, accessToken);

    const { data, error } = await this.databaseService
      .getClient(accessToken)
      .from('vendor_equipment')
      .select('*')
      .eq('vendor_id', vendorId)
      .order('created_at', { ascending: false });

    if (error) {
      this.logger.error(`Error fetching equipment: ${error.message}`, 'VendorsService');
      throw new InternalServerErrorException(
        `Failed to fetch equipment: ${error.message}`,
      );
    }

    return this.convertToCamelCase(data || []);
  }

  async createEquipment(
    createEquipmentDto: CreateVendorEquipmentDto,
    userId: string,
    accessToken: string,
  ) {
    this.logger.log(
      `Creating equipment for vendor: ${createEquipmentDto.vendorId}`,
      'VendorsService',
    );

    const vendor = await this.findOne(createEquipmentDto.vendorId, userId, accessToken);

    const equipmentData = this.convertToSnakeCase(createEquipmentDto);

    const { data, error } = await this.databaseService
      .getClient(accessToken)
      .from('vendor_equipment')
      .insert({ ...equipmentData, organization_id: vendor.organizationId })
      .select()
      .single();

    if (error) {
      this.logger.error(`Error creating equipment: ${error.message}`, 'VendorsService');
      throw new InternalServerErrorException(
        `Failed to create equipment: ${error.message}`,
      );
    }

    return this.convertToCamelCase(data);
  }

  async updateEquipment(
    id: string,
    updateEquipmentDto: UpdateVendorEquipmentDto,
    userId: string,
    accessToken: string,
  ) {
    this.logger.log(`Updating equipment: ${id}`, 'VendorsService');

    const { data: equipment, error: getError } = await this.databaseService
      .getClient(accessToken)
      .from('vendor_equipment')
      .select('id, vendor_id')
      .eq('id', id)
      .single();

    if (getError || !equipment) {
      throw new NotFoundException(`Equipment with ID ${id} not found`);
    }

    const equipmentData = this.convertToSnakeCase(updateEquipmentDto);

    const { data, error } = await this.databaseService
      .getClient(accessToken)
      .from('vendor_equipment')
      .update(equipmentData)
      .eq('id', id)
      .select()
      .single();

    if (error) {
      this.logger.error(`Error updating equipment: ${error.message}`, 'VendorsService');
      throw new InternalServerErrorException(
        `Failed to update equipment: ${error.message}`,
      );
    }

    return this.convertToCamelCase(data);
  }

  async removeEquipment(id: string, userId: string, accessToken: string) {
    this.logger.log(`Deleting equipment: ${id}`, 'VendorsService');

    const { data: equipment, error: getError } = await this.databaseService
      .getClient(accessToken)
      .from('vendor_equipment')
      .select('id')
      .eq('id', id)
      .single();

    if (getError || !equipment) {
      throw new NotFoundException(`Equipment with ID ${id} not found`);
    }

    const { error } = await this.databaseService
      .getClient(accessToken)
      .from('vendor_equipment')
      .delete()
      .eq('id', id);

    if (error) {
      this.logger.error(`Error deleting equipment: ${error.message}`, 'VendorsService');
      throw new InternalServerErrorException(
        `Failed to delete equipment: ${error.message}`,
      );
    }

    return { message: 'Equipment deleted successfully' };
  }

  async findContacts(vendorId: string, userId: string, accessToken: string) {
    this.logger.log(`Fetching contacts for vendor: ${vendorId}`, 'VendorsService');

    await this.findOne(vendorId, userId, accessToken);

    const { data, error } = await this.databaseService
      .getClient(accessToken)
      .from('vendor_contacts')
      .select('*')
      .eq('vendor_id', vendorId)
      .order('is_primary', { ascending: false })
      .order('created_at', { ascending: false });

    if (error) {
      this.logger.error(`Error fetching contacts: ${error.message}`, 'VendorsService');
      throw new InternalServerErrorException(
        `Failed to fetch contacts: ${error.message}`,
      );
    }

    return data || [];
  }

  async importFromCsv(
    file: Express.Multer.File,
    userId: string,
    accessToken: string,
    organizationId: string,
  ) {
    this.logger.log('Importing vendors from file', 'VendorsService');

    if (!file) {
      throw new InternalServerErrorException('No file provided');
    }
    if (!Buffer.isBuffer(file.buffer) || file.buffer.length > VENDOR_IMPORT_MAX_BYTES) {
      throw new BadRequestException(
        `The vendor file must be at most ${VENDOR_IMPORT_MAX_BYTES / (1024 * 1024)} MB`,
      );
    }

    try {
      let rows: string[][];
      const fileName = (file.originalname || '').toLowerCase();
      const isExcel =
        fileName.endsWith('.xlsx') ||
        fileName.endsWith('.xls') ||
        (file.mimetype || '').includes('spreadsheet') ||
        (file.mimetype || '').includes('excel');

      if (isExcel) {
        rows = await this.parseExcelBuffer(file.buffer);
      } else {
        rows = this.parseCsvRows(file.buffer.toString('utf-8'));
      }

      const dataRows = rows.slice(1).filter((row) => row[1]?.trim());

      const results = {
        total: dataRows.length,
        created: 0,
        updated: 0,
        skipped: 0,
        failed: 0,
        errors: [] as any[],
      };

      for (let i = 0; i < dataRows.length; i++) {
        const row = dataRows[i];
        try {
          const name = row[1]?.trim();
          if (!name) continue;

          const { data: existingVendor, error: checkError } = await this.databaseService
            .getClient(accessToken)
            .from('vendors')
            .select('id, name')
            .ilike('name', name)
            .maybeSingle();

          if (checkError && checkError.code !== 'PGRST116') {
            results.failed++;
            this.logger.warn(
              `Vendor import row ${i + 2}: duplicate check failed: ${checkError.message}`,
              'VendorsService',
            );
            results.errors.push({
              row: i + 2,
              name,
              error: 'Could not check for an existing vendor just now.',
            });
            continue;
          }

          if (existingVendor) {
            results.skipped++;
            continue;
          }

          const codeBase = name
            .replace(/[^a-zA-Z0-9]/g, '')
            .substring(0, 8)
            .toUpperCase();
          const supplierCode = `VND-${codeBase}-${Date.now().toString(36).slice(-4).toUpperCase()}`;

          const address = row[2]?.trim() || null;

          const vendorPayload = {
            supplier_code: supplierCode,
            name,
            addresses: address,
            website: row[3]?.trim() || null,
            company_phone: row[4]?.trim() || null,
            industries: this.parseArrayField(row[5]),
            process: this.parseArrayField(row[6]),
            materials: this.parseArrayField(row[7]),
            countries_served: row[8]?.trim() || null,
            company_turnover: row[9]?.trim() || null,
            certifications: this.parseArrayField(row[10]),
            inspection_options: row[11]?.trim() || null,
            qms_metrics: row[12]?.trim() || null,
            qms_procedures: row[13]?.trim() || null,
            manufacturing_workshop: row[14]?.trim() || null,
            warehouse: this.parseBoolean(row[15]),
            packing: this.parseBoolean(row[16]),
            logistics_transportation: this.parseBoolean(row[17]),
            maximum_production_capacity: row[18]?.trim() || null,
            average_capacity_utilization: this.parseNumber(row[19]),
            num_hours_in_shift: this.parseInteger(row[20]),
            num_shifts_in_day: this.parseInteger(row[21]),
            num_working_days_per_week: this.parseInteger(row[22]),
            in_house_material_testing: this.parseBoolean(row[23]),
            num_operators: this.parseInteger(row[24]),
            num_engineers: this.parseInteger(row[25]),
            num_production_managers: this.parseInteger(row[26]),
            company_profile_url: row[35]?.trim() || null,
            machine_list_url: row[36]?.trim() || null,
            city: this.extractCity(address || ''),
            state: this.extractState(address || ''),
            country: this.extractCountry(address || ''),
            user_id: userId,
            organization_id: organizationId,
            status: 'active',
            vendor_type: 'supplier',
          };

          const { data: vendor, error: vendorError } = await this.databaseService
            .getClient(accessToken)
            .from('vendors')
            .insert(vendorPayload)
            .select()
            .single();

          if (vendorError) {
            results.failed++;
            let errorMsg = `Could not save "${name}" just now.`;
            if (vendorError.message.includes('duplicate key'))
              errorMsg = `Vendor "${name}" already exists.`;
            else if (vendorError.message.includes('violates row-level security'))
              errorMsg = `Access denied for "${name}".`;
            else
              this.logger.warn(
                `Vendor import row ${i + 2}: insert failed: ${vendorError.message}`,
                'VendorsService',
              );
            results.errors.push({ row: i + 2, name, error: errorMsg });
            continue;
          }

          const contacts = [
            {
              name: row[27],
              designation: row[28],
              email: row[29],
              phone: row[30],
              is_primary: true,
            },
            {
              name: row[31],
              designation: row[32],
              email: row[33],
              phone: row[34],
              is_primary: false,
            },
          ]
            .filter((c) => c.name?.trim())
            .map((c) => ({
              vendor_id: vendor.id,
              organization_id: organizationId,
              name: c.name.trim(),
              designation: c.designation?.trim() || null,
              email: c.email?.trim() || null,
              phone: c.phone?.trim() || null,
              is_primary: c.is_primary,
            }));
          if (contacts.length > 0) {
            const client = this.databaseService.getClient(accessToken);
            const { error: contactError } = await client
              .from('vendor_contacts')
              .insert(contacts);
            if (contactError) {
              this.logger.warn(
                `Vendor import row ${i + 2}: contacts not saved: ${contactError.message}`,
                'VendorsService',
              );
              const { error: undoError } = await client
                .from('vendors')
                .delete()
                .eq('id', vendor.id);
              if (undoError) {
                this.logger.warn(
                  `Vendor import row ${i + 2}: vendor ${vendor.id} not taken out again: ${undoError.message}`,
                  'VendorsService',
                );
                results.created++;
                results.errors.push({
                  row: i + 2,
                  name,
                  error: `"${name}" was added, but its contacts could not be saved: add them on the vendor's page.`,
                });
                continue;
              }
              results.failed++;
              results.errors.push({
                row: i + 2,
                name,
                error: `The contacts of "${name}" could not be saved just now, so the vendor was not added.`,
              });
              continue;
            }
          }

          results.created++;
        } catch (error: any) {
          results.failed++;
          this.logger.warn(
            `Vendor import row ${i + 2} failed: ${error?.message ?? String(error)}`,
            'VendorsService',
          );
          results.errors.push({
            row: i + 2,
            name: dataRows[i]?.[1] || 'Unknown',
            error: 'This row could not be imported just now.',
          });
        }
      }

      this.logger.log(
        `File import completed: ${results.created} created, ${results.skipped} skipped, ${results.failed} failed`,
        'VendorsService',
      );

      return {
        message: `Import completed: ${results.created} created, ${results.skipped} skipped (duplicates), ${results.failed} failed.`,
        ...results,
      };
    } catch (error: any) {
      if (error instanceof HttpException) throw error;
      this.logger.error(`File import failed: ${error.message}`, 'VendorsService');
      throw new InternalServerErrorException(`Failed to import file: ${error.message}`);
    }
  }

  private async parseExcelBuffer(buffer: Buffer): Promise<string[][]> {
    const workbook = await readWorkbook(buffer);
    const worksheet = workbook.worksheets.at(0);
    if (!worksheet) throw new BadRequestException('The workbook has no worksheets.');

    const rows: string[][] = [];
    worksheet.eachRow({ includeEmpty: false }, (row: any) => {
      const values: string[] = [];
      row.eachCell({ includeEmpty: true }, (cell: any) => {
        const val = cell.value;
        if (val === null || val === undefined) {
          values.push('');
        } else if (typeof val === 'object') {
          if (val.text !== undefined) values.push(String(val.text).trim());
          else if (val.result !== undefined) values.push(String(val.result).trim());
          else if (val.hyperlink !== undefined) values.push(String(val.hyperlink).trim());
          else values.push(String(val).trim());
        } else {
          values.push(String(val).trim());
        }
      });
      rows.push(values);
    });

    return rows;
  }

  private parseCsvRows(csvContent: string): string[][] {
    const lines = csvContent.split('\n').filter((line) => line.trim());
    if (lines.length > VENDOR_IMPORT_MAX_ROWS) {
      throw new BadRequestException(
        `The vendor file has ${lines.length} rows; at most ${VENDOR_IMPORT_MAX_ROWS} are accepted`,
      );
    }
    return lines.map((line) => this.parseCSVLine(line));
  }

  private parseCSVLine(line: string): string[] {
    if (typeof line !== 'string' || line.length > VENDOR_CSV_MAX_LINE_LENGTH) {
      throw new BadRequestException(
        `A vendor file line exceeds ${VENDOR_CSV_MAX_LINE_LENGTH} characters`,
      );
    }
    const result: string[] = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
      const char = line[i];

      if (char === '"') {
        inQuotes = !inQuotes;
      } else if (char === ',' && !inQuotes) {
        result.push(current.trim());
        current = '';
      } else {
        current += char;
      }
    }

    result.push(current.trim());
    return result;
  }

  private parseBoolean(value: string): boolean {
    if (!value || value === 'NA') return false;
    const lower = value.toLowerCase().trim();
    return lower === 'yes' || lower === 'true' || lower === '1';
  }

  private parseNumber(value: string): number | null {
    if (!value || value === 'NA') return null;
    const cleaned = value.toString().trim().replace(/[%,]/g, '');
    const num = parseFloat(cleaned);
    return isNaN(num) ? null : num;
  }

  private parseInteger(value: string): number | null {
    if (!value || value === 'NA') return null;
    const cleaned = value.toString().trim().replace(/[%,]/g, '');
    const num = parseFloat(cleaned);
    if (isNaN(num)) return null;
    return Math.round(num);
  }

  private parseArrayField(value: string): string[] {
    if (!value || value.trim() === '' || value.trim() === 'NA') {
      return [];
    }
    return value
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s && s !== 'NA' && s !== '');
  }

  private extractCity(address: string): string | null {
    if (!address) return null;
    const parts = address.split(',');
    if (parts.length >= 3) {
      return parts[parts.length - 3].trim();
    }
    return null;
  }

  private extractState(address: string): string | null {
    if (!address) return null;
    const parts = address.split(',');
    if (parts.length >= 2) {
      const stateAndZip = parts[parts.length - 2].trim();
      return stateAndZip.replace(/\d+/g, '').trim();
    }
    return null;
  }

  private extractCountry(address: string): string {
    if (!address) return 'India';
    const parts = address.split(',');
    if (parts.length > 0) {
      const country = parts[parts.length - 1].trim();
      if (country.toLowerCase().includes('india')) return 'India';
      if (country.toLowerCase().includes('china')) return 'China';
      if (country.toLowerCase().includes('usa')) return 'USA';
      return country;
    }
    return 'India';
  }

  private convertToSnakeCase(obj: any): any {
    const snakeObj: any = {};
    for (const [key, value] of Object.entries(obj)) {
      const snakeKey = key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
      snakeObj[snakeKey] = value;
    }
    return snakeObj;
  }

  private convertToCamelCase(obj: any): any {
    if (!obj || typeof obj !== 'object') return obj;
    if (Array.isArray(obj)) return obj.map((item) => this.convertToCamelCase(item));

    const camelObj: any = {};
    for (const [key, value] of Object.entries(obj)) {
      const camelKey = key.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());
      camelObj[camelKey] = value;
    }
    return camelObj;
  }

  private static readonly PROCESS_VENDOR_MAP: Record<
    string,
    { terms: string[]; category: string }
  > = {
    'Fiber Laser Cutting': {
      terms: ['Fiber Laser', 'Laser Cutting', 'Sheet Metal Fabrication', 'Sheet Metal'],
      category: 'Sheet Metal Fabrication',
    },
    'CO2 Laser Cutting': {
      terms: ['Laser Cutting', 'CO2 Laser', 'Sheet Metal Fabrication', 'Sheet Metal'],
      category: 'Sheet Metal Fabrication',
    },
    'CNC Press Brake': {
      terms: ['Press Brake', 'CNC Bending', 'Bending', 'Sheet Metal Fabrication'],
      category: 'Sheet Metal Fabrication',
    },
    'Bend Brake': {
      terms: ['Bending', 'Press Brake', 'Sheet Metal Fabrication'],
      category: 'Sheet Metal Fabrication',
    },
    'Plasma Cutting': {
      terms: ['Plasma Cutting', 'Sheet Metal Fabrication'],
      category: 'Sheet Metal Fabrication',
    },
    'Water Jet Cutting': {
      terms: ['Water Jet Cutting', 'Water Jet', 'Sheet Metal Fabrication'],
      category: 'Sheet Metal Fabrication',
    },
    Punching: {
      terms: ['Punching', 'Turret Punch', 'Sheet Metal Fabrication'],
      category: 'Sheet Metal Fabrication',
    },
    Riveting: {
      terms: ['Riveting', 'Sheet Metal Fabrication', 'Assembly'],
      category: 'Sheet Metal Fabrication',
    },
    Countersinking: {
      terms: ['Countersinking', 'Sheet Metal Fabrication', 'CNC Machining'],
      category: 'Sheet Metal Fabrication',
    },
    Deburring: {
      terms: ['Deburring', 'CNC Machining', 'Sheet Metal Fabrication'],
      category: 'CNC Machining',
    },
    Cleaning: {
      terms: ['Cleaning', 'Passivation', 'Surface Treatment'],
      category: 'Surface Treatment',
    },
    'CNC Machining': {
      terms: ['CNC Machining', 'Machining', 'CNC'],
      category: 'CNC Machining',
    },
    'CNC Milling': {
      terms: ['CNC Milling', 'Milling', 'CNC Machining', 'Machining'],
      category: 'CNC Machining',
    },
    'CNC Turning': {
      terms: ['CNC Turning', 'Turning', 'CNC Machining', 'Machining'],
      category: 'CNC Machining',
    },
    Boring: {
      terms: ['Boring', 'CNC Machining', 'Machining'],
      category: 'CNC Machining',
    },
    Tapping: {
      terms: ['Tapping', 'Threading', 'CNC Machining', 'Machining'],
      category: 'CNC Machining',
    },
    Drilling: {
      terms: ['Drilling', 'CNC Machining', 'Machining', 'Sheet Metal Fabrication'],
      category: 'CNC Machining',
    },
    Grinding: {
      terms: ['Grinding', 'Surface Grinding', 'CNC Machining', 'Machining'],
      category: 'CNC Machining',
    },
    EDM: {
      terms: ['EDM', 'Electrical Discharge Machining', 'CNC Machining'],
      category: 'CNC Machining',
    },
    'Powder Coating': {
      terms: ['Powder Coating', 'Surface Treatment', 'Finishing'],
      category: 'Surface Treatment',
    },
    Anodizing: {
      terms: ['Anodizing', 'Anodising', 'Surface Treatment'],
      category: 'Surface Treatment',
    },
    'Zinc Plating': {
      terms: ['Zinc Plating', 'Zinc Nickel', 'Plating', 'Surface Treatment'],
      category: 'Surface Treatment',
    },
    'Chrome Plating': {
      terms: ['Hard Chrome', 'Chrome Plating', 'Plating', 'Surface Treatment'],
      category: 'Surface Treatment',
    },
    Painting: {
      terms: [
        'Painting',
        'Liquid Painting',
        'Wet Paint',
        'Surface Treatment',
        'Finishing',
      ],
      category: 'Surface Treatment',
    },
    'MIG Welding': {
      terms: ['MIG Welding', 'GMAW', 'Welding', 'Assembly'],
      category: 'Welding & Assembly',
    },
    'TIG Welding': {
      terms: ['TIG Welding', 'GTAW', 'Welding', 'Assembly'],
      category: 'Welding & Assembly',
    },
    'Spot Welding': {
      terms: ['Spot Welding', 'Resistance Welding', 'Welding', 'Assembly'],
      category: 'Welding & Assembly',
    },
    Welding: {
      terms: ['Welding', 'MIG Welding', 'TIG Welding', 'Assembly'],
      category: 'Welding & Assembly',
    },
    'Manual Assembly': {
      terms: ['Manual Assembly', 'Assembly', 'Sub Assembly'],
      category: 'Assembly',
    },
    Assembly: {
      terms: ['Assembly', 'Manual Assembly', 'Sub Assembly'],
      category: 'Assembly',
    },
    'CMM Inspection': {
      terms: ['CMM', 'CMM Inspection', 'Quality Inspection', 'Inspection'],
      category: 'Quality',
    },
    Inspection: {
      terms: ['Quality Inspection', 'Inspection', 'CMM', 'QC Inspection'],
      category: 'Quality',
    },
    'Quality Inspection': {
      terms: ['Quality Inspection', 'CMM', 'Inspection'],
      category: 'Quality',
    },
    'Heat Treatment': {
      terms: ['Heat Treatment', 'Hardening', 'Annealing', 'Stress Relieving'],
      category: 'Heat Treatment',
    },
    Hardening: {
      terms: ['Hardening', 'Case Hardening', 'Heat Treatment'],
      category: 'Heat Treatment',
    },
    'Injection Molding': {
      terms: ['Injection Molding', 'Injection Moulding', 'Plastic Moulding', 'Plastic'],
      category: 'Injection Moulding',
    },
    'Injection Moulding': {
      terms: ['Injection Moulding', 'Injection Molding', 'Plastic Moulding', 'Plastic'],
      category: 'Injection Moulding',
    },
    'Sand Casting': { terms: ['Sand Casting', 'Casting'], category: 'Casting' },
    'Investment Casting': {
      terms: ['Investment Casting', 'Casting'],
      category: 'Casting',
    },
    'Die Casting': {
      terms: ['Die Casting', 'Pressure Die Casting', 'Casting'],
      category: 'Casting',
    },
    Forging: {
      terms: ['Forging', 'Drop Forging', 'Open Die Forging'],
      category: 'Forging',
    },
  };

  private static readonly SECONDARY_OPS = new Set([
    'Deburring',
    'Cleaning',
    'Passivation',
    'Degreasing',
    'As Machined',
    'As Finished',
    'Visual Inspection',
    'In-Process Inspection',
    'Milling',
    'Boring',
    'Finishing',
  ]);

  private static readonly SHEET_METAL_PRIMARY_OPS = new Set([
    'Fiber Laser Cutting',
    'CO2 Laser Cutting',
    'Plasma Cutting',
    'Water Jet Cutting',
    'Punching',
    'CNC Press Brake',
    'Bend Brake',
  ]);

  private static readonly SHEET_METAL_SECONDARY_OPS = new Set([
    'Tapping',
    'Deburring',
    'Riveting',
    'Countersinking',
    'Drilling',
  ]);

  private static readonly SHEET_METAL_SECONDARY_TERMS: Record<string, string[]> = {
    Tapping: ['Tapping', 'Threading', 'Sheet Metal Fabrication', 'Sheet Metal'],
    Deburring: ['Deburring', 'Sheet Metal Fabrication', 'Sheet Metal'],
    Drilling: ['Drilling', 'Sheet Metal Fabrication', 'Sheet Metal'],
    Riveting: ['Riveting', 'Sheet Metal Fabrication', 'Sheet Metal'],
    Countersinking: ['Countersinking', 'Sheet Metal Fabrication', 'Sheet Metal'],
  };

  async matchForPart(
    dto: MatchVendorsDto,
    userId: string,
    accessToken: string,
  ): Promise<RankedProcessGroup[]> {
    this.logger.log(
      `Matching vendors for processes: [${dto.processes.join(', ')}]`,
      'VendorsService',
    );

    const groupMap = new Map<
      string,
      {
        processName: string;
        mergedProcessNames: string[];
        terms: string[];
        perOpTerms: Array<{ opName: string; terms: string[] }>;
        category: string;
      }
    >();

    const isPrimarilySheetMetal = dto.processes.some((p) =>
      VendorsService.SHEET_METAL_PRIMARY_OPS.has(p),
    );

    for (const proc of dto.processes) {
      const mapping = VendorsService.PROCESS_VENDOR_MAP[proc];
      if (!mapping) {
        this.logger.warn(
          `No vendor map entry for process "${proc}" — using raw name`,
          'VendorsService',
        );
      }

      const isSheetMetalContext =
        isPrimarilySheetMetal && VendorsService.SHEET_METAL_SECONDARY_OPS.has(proc);

      const terms = isSheetMetalContext
        ? (VendorsService.SHEET_METAL_SECONDARY_TERMS[proc] ?? [
            'Sheet Metal Fabrication',
            'Sheet Metal',
          ])
        : (mapping?.terms ?? [proc]);
      const category = isSheetMetalContext
        ? 'Sheet Metal Fabrication'
        : (mapping?.category ?? proc);
      const isSecondary = VendorsService.SECONDARY_OPS.has(proc) || isSheetMetalContext;

      if (groupMap.has(category)) {
        const existing = groupMap.get(category)!;
        existing.mergedProcessNames.push(proc);
        existing.perOpTerms.push({ opName: proc, terms });
        for (const t of terms) {
          if (!existing.terms.includes(t)) existing.terms.push(t);
        }
      } else if (isSecondary) {
        const existingGroup = [...groupMap.values()].find(
          (g) => terms.some((t) => g.terms.includes(t)) || g.category === category,
        );
        if (existingGroup) {
          existingGroup.mergedProcessNames.push(proc);
          existingGroup.perOpTerms.push({ opName: proc, terms });
          for (const t of terms) {
            if (!existingGroup.terms.includes(t)) existingGroup.terms.push(t);
          }
        }
      } else {
        groupMap.set(category, {
          processName: proc,
          mergedProcessNames: [proc],
          terms: [...terms],
          perOpTerms: [{ opName: proc, terms }],
          category,
        });
      }
    }

    const categoryTermsMap = new Map<string, string[]>();
    for (const g of groupMap.values()) categoryTermsMap.set(g.category, g.terms);
    const allPartCategories = [...categoryTermsMap.keys()];

    const results: RankedProcessGroup[] = [];

    for (const group of groupMap.values()) {
      const { data: vendorRows, error } = await this.databaseService
        .getClient(accessToken)
        .from('vendor_summary')
        .select(
          'id, name, supplier_code, city, state, country, certifications, process, materials, company_email, status',
        )
        .overlaps('process', group.terms)
        .eq('status', 'active')
        .limit(50);

      if (error) {
        this.logger.warn(
          `Vendor query error for "${group.category}": ${error.message}`,
          'VendorsService',
        );
        continue;
      }

      if (!vendorRows || vendorRows.length === 0) {
        results.push({
          processName: group.processName,
          mergedProcessNames: group.mergedProcessNames,
          categoryLabel: group.category,
          vendors: [],
          totalFound: 0,
        });
        continue;
      }

      const vendorIds = vendorRows.map((v: any) => v.id);
      const { data: ratingRows } = await this.databaseService
        .getClient(accessToken)
        .from('vendor_rating_aggregates')
        .select(
          'vendor_id, quality_rating, delivery_rating, cost_rating, overall_rating, vendor_classification',
        )
        .in('vendor_id', vendorIds);

      const ratingMap = new Map<string, any>();
      for (const r of ratingRows ?? []) ratingMap.set(r.vendor_id, r);

      const scored: RankedVendor[] = vendorRows.map((v: any) => {
        const r = ratingMap.get(v.id) ?? null;
        const certs: string[] = v.certifications ?? [];
        const vendorProcs: string[] = v.process ?? [];
        const vendorMats: string[] = v.materials ?? [];
        const vendorProcsLower = vendorProcs.map((p: string) => p.toLowerCase());

        const hasCert = (prefix: string) =>
          certs.some((c) => c.toLowerCase().includes(prefix.toLowerCase()));

        let bestTier = 0;
        const matchedTermLabels: string[] = [];

        for (const { terms: opTerms } of group.perOpTerms) {
          for (let i = 0; i < opTerms.length; i++) {
            if (vendorProcsLower.includes(opTerms[i].toLowerCase())) {
              const tier = i === 0 ? 3 : i === 1 ? 2 : 1;
              if (tier > bestTier) bestTier = tier;
              if (!matchedTermLabels.includes(opTerms[i]))
                matchedTermLabels.push(opTerms[i]);
            }
          }
        }
        const capabilityScore =
          bestTier === 3 ? 35 : bestTier === 2 ? 27 : bestTier === 1 ? 18 : 0;

        const qualityScore = r ? (r.quality_rating / 5) * 20 : 0;
        const deliveryScore = r ? (r.delivery_rating / 5) * 15 : 0;
        const costScore = r ? (r.cost_rating / 5) * 15 : 0;

        const certScore =
          (hasCert('ISO 9001') || hasCert('ISO9001') ? 3 : 0) +
          (hasCert('IATF') ? 3 : 0) +
          (hasCert('ISO 14001') || hasCert('ISO14001') ? 2 : 0) +
          (certs.length > 0 ? 2 : 0);

        const city = (v.city ?? '').toLowerCase();
        const country = (v.country ?? 'India').toLowerCase();
        const proximityScore = [
          'chennai',
          'pune',
          'bangalore',
          'bengaluru',
          'mumbai',
          'delhi',
          'coimbatore',
          'hyderabad',
        ].includes(city)
          ? 5
          : country === 'india'
            ? 3
            : 2;

        const base =
          capabilityScore +
          qualityScore +
          deliveryScore +
          costScore +
          certScore +
          proximityScore;

        const exactTermMatch = bestTier === 3;
        const materialMatch = dto.material
          ? vendorMats.some(
              (m) =>
                m.toLowerCase().includes(dto.material!.toLowerCase()) ||
                dto.material!.toLowerCase().includes(m.toLowerCase()),
            )
          : false;
        const isPreferred = r?.vendor_classification === 'preferred';
        const hasRatings = r != null;

        const coveredCategoriesCount = allPartCategories.filter((cat) => {
          const catTerms = categoryTermsMap.get(cat) ?? [];
          return catTerms.some((t) => vendorProcsLower.includes(t.toLowerCase()));
        }).length;
        const coverageBonus = Math.min((coveredCategoriesCount - 1) * 2, 10);

        const bonus = Math.min(
          (exactTermMatch ? 10 : 0) +
            (materialMatch ? 8 : 0) +
            (isPreferred ? 5 : 0) +
            (hasRatings ? 5 : 0) +
            coverageBonus,
          28,
        );

        const overallScore = Math.min(Math.round(base + bonus), 100);

        const processTermsMatched = group.terms.filter((t) =>
          vendorProcsLower.includes(t.toLowerCase()),
        );
        const confidenceScore = Math.min(
          (hasRatings ? 40 : 0) +
            (processTermsMatched.length >= 2
              ? 30
              : processTermsMatched.length >= 1
                ? 15
                : 0) +
            (materialMatch ? 20 : 0) +
            (certs.length > 0 ? 10 : 0),
          100,
        );

        const whyBest: string[] = [];
        if (matchedTermLabels.length > 0) {
          whyBest.push(`Handles ${matchedTermLabels.slice(0, 2).join(' & ')}`);
        }
        if (coveredCategoriesCount > 1) {
          whyBest.push(
            `Covers ${coveredCategoriesCount} of ${allPartCategories.length} required operation types`,
          );
        }
        if (
          materialMatch &&
          dto.material &&
          dto.material.toLowerCase() !== 'not specified'
        ) {
          whyBest.push(`Works with ${dto.material}`);
        }
        if (r?.quality_rating >= 4.5)
          whyBest.push(`Outstanding quality (${Number(r.quality_rating).toFixed(1)}/5)`);
        else if (r?.quality_rating >= 4.0)
          whyBest.push(
            `Strong quality record (${Number(r.quality_rating).toFixed(1)}/5)`,
          );
        if (r?.delivery_rating >= 4.0)
          whyBest.push(`Reliable delivery (${Number(r.delivery_rating).toFixed(1)}/5)`);
        if (hasCert('ISO 9001') || hasCert('ISO9001')) whyBest.push('ISO 9001 certified');
        if (hasCert('IATF')) whyBest.push('IATF 16949 certified');
        if (isPreferred) whyBest.push('Preferred supplier');
        if (proximityScore === 5) whyBest.push(`Local — ${v.city}`);
        if (whyBest.length === 0) whyBest.push('Active in your vendor network');

        return {
          id: v.id,
          name: v.name,
          supplierCode: v.supplier_code ?? '',
          city: v.city ?? '',
          country: v.country ?? 'India',
          overallScore,
          scoreBreakdown: {
            capability: capabilityScore,
            quality: Math.round(qualityScore),
            delivery: Math.round(deliveryScore),
            cost: Math.round(costScore),
            certifications: certScore,
            proximity: proximityScore,
            bonusPoints: bonus,
          },
          confidenceScore,
          whyBest: whyBest.slice(0, 5),
          qualityRating: r?.quality_rating ?? null,
          deliveryRating: r?.delivery_rating ?? null,
          costRating: r?.cost_rating ?? null,
          certifications: certs,
          email: v.company_email ?? null,
          classification: r?.vendor_classification ?? 'unrated',
          processTermsMatched,
          materialMatch,
          coveredCategoriesCount,
        };
      });

      scored.sort((a, b) => b.overallScore - a.overallScore);

      results.push({
        processName: group.processName,
        mergedProcessNames: group.mergedProcessNames,
        categoryLabel: group.category,
        vendors: scored.slice(0, 10),
        totalFound: scored.length,
      });
    }

    return results;
  }
}
