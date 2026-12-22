import { Injectable } from '@nestjs/common';
import { Logger } from '../../../common/logger/logger.service';

@Injectable()
export class FieldMappingService {
  constructor(private readonly logger: Logger) {}

  private static readonly VENDOR_RATING_FIELD_MAP = {
    assessmentAspects: 'assessment_aspects',
    sectionWiseCapabilityPercent: 'section_wise_capability_percent',
    riskMitigationPercent: 'risk_mitigation_percent',
    minorNC: 'minor_nc',
    majorNC: 'major_nc',
  } as const;

  private static readonly COST_COMPETENCY_FIELD_MAP = {
    netPriceUnit: 'net_price_unit',
    developmentCost: 'development_cost',
    leadTimeDays: 'lead_time_days',
    costRank: 'cost_rank',
    developmentCostRank: 'development_cost_rank',
    leadTimeRank: 'lead_time_rank',
    totalScore: 'total_score',
    overallRank: 'overall_rank',
  } as const;

  private static readonly VENDOR_ASSESSMENT_FIELD_MAP = {
    actualScore: 'actual_score',
    totalScore: 'total_score',
    riskSectionTotal: 'risk_section_total',
    riskActualScore: 'risk_actual_score',
    minorNC: 'minor_nc',
    majorNC: 'major_nc',
  } as const;

  mapVendorRatingFields(update: any): {
    dbFields: Record<string, any>;
    originalFields: Record<string, any>;
  } {
    const dbFields: Record<string, any> = {
      updated_at: new Date().toISOString(),
    };
    const originalFields: Record<string, any> = {};
    const processedFields = new Set<string>();

    Object.entries(update).forEach(([key, value]) => {
      if (key === 'id') return;

      originalFields[key] = value;

      let dbFieldName: string | undefined =
        FieldMappingService.VENDOR_RATING_FIELD_MAP[
          key as keyof typeof FieldMappingService.VENDOR_RATING_FIELD_MAP
        ];

      if (!dbFieldName) {
        const snakeCaseFields = Object.values(
          FieldMappingService.VENDOR_RATING_FIELD_MAP,
        ) as string[];
        if (snakeCaseFields.includes(key)) {
          dbFieldName = key;
        }
      }

      if (dbFieldName && value !== undefined && !processedFields.has(dbFieldName)) {
        processedFields.add(dbFieldName);

        if (key.includes('Percent') || dbFieldName.includes('percent')) {
          dbFields[dbFieldName] = Number(value);
        } else if (key.includes('NC') || dbFieldName.includes('_nc')) {
          dbFields[dbFieldName] = parseInt(String(value), 10);
        } else {
          dbFields[dbFieldName] = value;
        }
      }
    });

    return { dbFields, originalFields };
  }

  mapCostCompetencyFields(update: any): {
    dbFields: Record<string, any>;
    originalFields: Record<string, any>;
  } {
    const dbFields: Record<string, any> = {
      updated_at: new Date().toISOString(),
    };
    const originalFields: Record<string, any> = {};

    Object.entries(update).forEach(([key, value]) => {
      if (key === 'id') return;

      originalFields[key] = value;

      const dbFieldName =
        FieldMappingService.COST_COMPETENCY_FIELD_MAP[
          key as keyof typeof FieldMappingService.COST_COMPETENCY_FIELD_MAP
        ];

      if (dbFieldName && value !== undefined) {
        dbFields[dbFieldName] = Number(value);
        this.logger.log(
          `[FIELD_MAPPING] ${key}: ${value} -> ${dbFieldName}: ${dbFields[dbFieldName]}`,
        );
      }
    });

    return { dbFields, originalFields };
  }

  mapVendorAssessmentFields(update: any): {
    dbFields: Record<string, any>;
    originalFields: Record<string, any>;
  } {
    const dbFields: Record<string, any> = {
      updated_at: new Date().toISOString(),
    };
    const originalFields: Record<string, any> = {};

    Object.entries(update).forEach(([key, value]) => {
      if (key === 'id') return;

      originalFields[key] = value;

      const dbFieldName =
        FieldMappingService.VENDOR_ASSESSMENT_FIELD_MAP[
          key as keyof typeof FieldMappingService.VENDOR_ASSESSMENT_FIELD_MAP
        ];

      if (dbFieldName && value !== undefined) {
        if (key.includes('Score') || key.includes('Total')) {
          dbFields[dbFieldName] = Number(value);
        } else if (key.includes('NC')) {
          dbFields[dbFieldName] = parseInt(String(value), 10);
        } else {
          dbFields[dbFieldName] = value;
        }

        this.logger.log(
          `[FIELD_MAPPING] ${key}: ${value} -> ${dbFieldName}: ${dbFields[dbFieldName]}`,
        );
      }
    });

    return { dbFields, originalFields };
  }

  validateVendorRatingFields(update: any): { valid: boolean; invalidFields: string[] } {
    const invalidFields: string[] = [];
    const camelCaseFields = Object.keys(FieldMappingService.VENDOR_RATING_FIELD_MAP);
    const snakeCaseFields = Object.values(FieldMappingService.VENDOR_RATING_FIELD_MAP);

    Object.keys(update).forEach((key) => {
      if (key === 'id') return;

      const isValidCamelCase = camelCaseFields.includes(key);
      const isValidSnakeCase = (snakeCaseFields as string[]).includes(key);

      if (!isValidCamelCase && !isValidSnakeCase) {
        invalidFields.push(key);
      }
    });

    return {
      valid: invalidFields.length === 0,
      invalidFields,
    };
  }

  getSupportedVendorRatingFields(): string[] {
    return Object.keys(FieldMappingService.VENDOR_RATING_FIELD_MAP);
  }

  getDbFieldName(
    frontendField: string,
    category: 'rating' | 'cost' | 'assessment',
  ): string | undefined {
    switch (category) {
      case 'rating':
        return FieldMappingService.VENDOR_RATING_FIELD_MAP[
          frontendField as keyof typeof FieldMappingService.VENDOR_RATING_FIELD_MAP
        ];
      case 'cost':
        return FieldMappingService.COST_COMPETENCY_FIELD_MAP[
          frontendField as keyof typeof FieldMappingService.COST_COMPETENCY_FIELD_MAP
        ];
      case 'assessment':
        return FieldMappingService.VENDOR_ASSESSMENT_FIELD_MAP[
          frontendField as keyof typeof FieldMappingService.VENDOR_ASSESSMENT_FIELD_MAP
        ];
      default:
        return undefined;
    }
  }
}
