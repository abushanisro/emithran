import { apiClient } from './client';
import { createApiLogger } from '../utils/component-logger';

const apiLogger = createApiLogger('VendorRatingMatrix');

export interface VendorRatingMatrix {
  id: string;
  nominationEvaluationId: string;
  vendorId: string;
  sNo: number;
  category: string;
  assessmentAspects: string;
  sectionWiseCapabilityPercent: number;
  riskMitigationPercent: number;
  minorNC: number;
  majorNC: number;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface UpdateVendorRatingData {
  id: string;
  sectionWiseCapabilityPercent?: number;
  riskMitigationPercent?: number;
  minorNC?: number;
  majorNC?: number;
  assessmentAspects?: string;
}

export interface BatchVendorRatingUpdateItemDto {
  id: string;
  assessmentAspects?: string;
  sectionWiseCapabilityPercent?: number;
  riskMitigationPercent?: number;
  minorNC?: number;
  majorNC?: number;
}

export interface BatchVendorRatingUpdateDto {
  updates: BatchVendorRatingUpdateItemDto[];
}

export interface VendorRatingOverallScores {
  sectionWiseCapability: number;
  riskMitigation: number;
  totalMinorNC: number;
  totalMajorNC: number;
  totalRecords: number;
}

export async function getVendorRatingMatrix(
  nominationId: string,
  vendorId: string,
): Promise<VendorRatingMatrix[]> {
  if (!nominationId || !vendorId) {
    throw new Error('Missing required parameters: nominationId or vendorId');
  }

  try {
    const response = await apiClient.get(
      `/supplier-nominations/${nominationId}/vendor-ratings/${vendorId}`,
    );

    const data = Array.isArray(response) ? response : [];

    const transformed = data.map((item: any) => {
      return {
        id: item.id,
        nominationEvaluationId: item.nominationEvaluationId,
        vendorId: item.vendorId,
        sNo: item.sNo,
        category: item.category,
        assessmentAspects: item.assessmentAspects,
        sectionWiseCapabilityPercent:
          item.sectionWiseCapabilityPercent !== undefined
            ? item.sectionWiseCapabilityPercent
            : 0,
        riskMitigationPercent:
          item.riskMitigationPercent !== undefined ? item.riskMitigationPercent : 0,
        minorNC: item.minorNc !== undefined ? item.minorNc : 0,
        majorNC: item.majorNc !== undefined ? item.majorNc : 0,
        sortOrder: item.sortOrder,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
      };
    });

    return transformed;
  } catch (error) {
    const err = error as any;
    const status = err?.response?.status;
    const statusText = err?.response?.statusText;

    apiLogger.logApiError(
      'GET',
      `/supplier-nominations/${nominationId}/vendor-ratings/${vendorId}`,
      error,
      {
        status,
        statusText,
        nominationId,
        vendorId,
        errorType: err?.constructor?.name || 'Unknown',
      },
    );

    if (status === 404) {
      return [];
    }

    throw error;
  }
}

export async function initializeVendorRatingMatrix(
  nominationId: string,
  vendorId: string,
): Promise<VendorRatingMatrix[]> {
  if (!nominationId || !vendorId) {
    throw new Error('Missing required parameters for initialization');
  }

  try {
    const response = await apiClient.post(
      `/supplier-nominations/${nominationId}/vendor-ratings/${vendorId}`,
    );

    const dataArray = Array.isArray(response) ? response : [];

    if (Array.isArray(dataArray) && dataArray.length > 0) {
      const transformed = dataArray.map((item: any) => ({
        id: item.id,
        nominationEvaluationId: item.nominationEvaluationId,
        vendorId: item.vendorId,
        sNo: item.sNo,
        category: item.category,
        assessmentAspects: item.assessmentAspects,
        sectionWiseCapabilityPercent:
          item.sectionWiseCapabilityPercent !== undefined
            ? item.sectionWiseCapabilityPercent
            : 0,
        riskMitigationPercent:
          item.riskMitigationPercent !== undefined ? item.riskMitigationPercent : 0,
        minorNC: item.minorNc !== undefined ? item.minorNc : 0,
        majorNC: item.majorNc !== undefined ? item.majorNc : 0,
        sortOrder: item.sortOrder,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
      }));

      return transformed;
    }

    const fallbackData = await getVendorRatingMatrix(nominationId, vendorId);
    return fallbackData;
  } catch (error) {
    const err = error as any;
    const status = err?.response?.status;

    apiLogger.logApiError(
      'POST',
      `/supplier-nominations/${nominationId}/vendor-ratings/${vendorId}`,
      error,
      {
        status,
        nominationId,
        vendorId,
      },
    );

    throw error;
  }
}

class VendorRatingDataTransformer {
  static transformToDto(updates: UpdateVendorRatingData[]): BatchVendorRatingUpdateDto {
    const transformedUpdates: BatchVendorRatingUpdateItemDto[] = [];

    for (const update of updates) {
      if (!update.id) {
        continue;
      }

      const transformed: any = { id: update.id };
      let hasChanges = false;

      if (
        update.sectionWiseCapabilityPercent !== undefined &&
        update.sectionWiseCapabilityPercent !== null &&
        !isNaN(Number(update.sectionWiseCapabilityPercent))
      ) {
        const value = Number(update.sectionWiseCapabilityPercent);
        transformed.sectionWiseCapabilityPercent = value;
        transformed.section_wise_capability_percent = value;
        hasChanges = true;
      }

      if (
        update.riskMitigationPercent !== undefined &&
        update.riskMitigationPercent !== null &&
        !isNaN(Number(update.riskMitigationPercent))
      ) {
        const value = Number(update.riskMitigationPercent);
        transformed.riskMitigationPercent = value;
        transformed.risk_mitigation_percent = value;
        hasChanges = true;
      }

      if (
        update.minorNC !== undefined &&
        update.minorNC !== null &&
        Number.isInteger(Number(update.minorNC))
      ) {
        const value = Number(update.minorNC);
        transformed.minorNC = value;
        transformed.minor_nc = value;
        hasChanges = true;
      }

      if (
        update.majorNC !== undefined &&
        update.majorNC !== null &&
        Number.isInteger(Number(update.majorNC))
      ) {
        const value = Number(update.majorNC);
        transformed.majorNC = value;
        transformed.major_nc = value;
        hasChanges = true;
      }

      if (
        update.assessmentAspects !== undefined &&
        update.assessmentAspects !== null &&
        typeof update.assessmentAspects === 'string' &&
        update.assessmentAspects.trim().length > 0
      ) {
        transformed.assessmentAspects = update.assessmentAspects.trim();
        hasChanges = true;
      }

      if (hasChanges) {
        transformedUpdates.push(transformed as BatchVendorRatingUpdateItemDto);
      }
    }

    return { updates: transformedUpdates };
  }

  static validateDto(dto: BatchVendorRatingUpdateDto): void {
    if (!dto.updates || !Array.isArray(dto.updates)) {
      throw new Error('Invalid DTO structure: updates must be an array');
    }

    if (dto.updates.length === 0) {
      throw new Error('No updates provided');
    }

    dto.updates.forEach((update, index) => {
      if (!update.id) {
        throw new Error(`Update at index ${index} missing required id field`);
      }

      const numericFields = [
        { name: 'sectionWiseCapabilityPercent', min: 0, max: 100 },
        { name: 'riskMitigationPercent', min: 0, max: 100 },
        { name: 'minorNC', min: 0, max: 999 },
        { name: 'majorNC', min: 0, max: 999 },
      ];

      numericFields.forEach(({ name, min, max }) => {
        const value = (update as any)[name];
        if (value !== undefined) {
          const numValue = Number(value);
          if (isNaN(numValue) || numValue < min || numValue > max) {
            throw new Error(
              `Update at index ${index} has invalid ${name}: must be a number between ${min} and ${max}, received ${value}`,
            );
          }
        }
      });
    });
  }
}

export async function batchUpdateVendorRatingMatrix(
  nominationId: string,
  vendorId: string,
  updates: UpdateVendorRatingData[],
): Promise<VendorRatingMatrix[]> {
  let payload: BatchVendorRatingUpdateDto | undefined;

  try {
    if (!nominationId || !vendorId) {
      throw new Error('Missing required parameters: nominationId or vendorId');
    }

    if (!updates || updates.length === 0) {
      throw new Error('No updates provided');
    }

    if (!nominationId || !vendorId) {
      throw new Error('Missing required IDs for rating matrix update');
    }

    let existingData: VendorRatingMatrix[];
    try {
      existingData = await getVendorRatingMatrix(nominationId, vendorId);
    } catch (fetchError) {
      const fe = fetchError as any;
      if (fe?.response?.status !== 404) {
        console.error('Failed to fetch existing data before update:', fetchError);
        throw new Error(`Cannot update rating matrix: ${fe?.message ?? 'Unknown error'}`);
      }

      existingData = [];
    }

    if (!existingData || existingData.length === 0) {
      try {
        existingData = await initializeVendorRatingMatrix(nominationId, vendorId);

        if (!existingData || existingData.length === 0) {
          await new Promise((resolve) => setTimeout(resolve, 500));
          try {
            existingData = await getVendorRatingMatrix(nominationId, vendorId);
          } catch (refetchError) {
            existingData = [];
          }
        }
      } catch (initError) {
        console.error('Failed to auto-initialize rating matrix:', initError);

        existingData = [];
      }
    }

    payload = VendorRatingDataTransformer.transformToDto(updates);

    if (!payload.updates || payload.updates.length === 0) {
      return await getVendorRatingMatrix(nominationId, vendorId);
    }

    VendorRatingDataTransformer.validateDto(payload);

    const response = await apiClient.put(
      `/supplier-nominations/${nominationId}/vendor-ratings/${vendorId}`,
      payload,
    );

    apiLogger.logApiResponse(
      'PUT',
      `/supplier-nominations/${nominationId}/vendor-ratings/${vendorId}`,
      response,
      { updateCount: payload.updates.length },
    );

    const responseData = Array.isArray(response) ? response : [];

    if (responseData.length > 0) {
      const transformedData = responseData.map((item: any) => ({
        id: item.id,
        nominationEvaluationId: item.nominationEvaluationId,
        vendorId: item.vendorId,
        sNo: item.sNo,
        category: item.category,
        assessmentAspects: item.assessmentAspects,
        sectionWiseCapabilityPercent:
          item.sectionWiseCapabilityPercent !== undefined
            ? item.sectionWiseCapabilityPercent
            : 0,
        riskMitigationPercent:
          item.riskMitigationPercent !== undefined ? item.riskMitigationPercent : 0,
        minorNC: item.minorNc !== undefined ? item.minorNc : 0,
        majorNC: item.majorNc !== undefined ? item.majorNc : 0,
        sortOrder: item.sortOrder,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
      }));

      apiLogger.info('Batch update completed successfully', {
        updateCount: payload.updates.length,
        returnedRecords: transformedData.length,
      });

      return transformedData;
    }

    return getVendorRatingMatrix(nominationId, vendorId);
  } catch (error) {
    const err = error as any;
    const status = err?.response?.status;
    const statusText = err?.response?.statusText;
    const message = err?.response?.data?.message || err?.message || 'Unknown error';
    const responseData = err?.response?.data;

    console.error('Batch update failed:', {
      status,
      statusText,
      message,
      responseData,
      error: error,
      nominationId,
      vendorId,
      updateCount: updates.length,
      payloadUpdates: payload?.updates?.length || 0,
    });

    apiLogger.logApiError(
      'PUT',
      `/supplier-nominations/${nominationId}/vendor-ratings/${vendorId}`,
      error,
      {
        status,
        statusText,
        errorMessage: message,
        responseData,
        updateCount: updates.length,
        nominationId,
        vendorId,
      },
    );

    throw error;
  }
}

export async function getVendorRatingOverallScores(
  nominationId: string,
  vendorId: string,
): Promise<VendorRatingOverallScores> {
  if (!nominationId || !vendorId) {
    return {
      sectionWiseCapability: 0,
      riskMitigation: 0,
      totalMinorNC: 0,
      totalMajorNC: 0,
      totalRecords: 0,
    };
  }

  try {
    const response = await apiClient.get(
      `/supplier-nominations/${nominationId}/vendor-overall-scores/${vendorId}`,
    );

    const data = response;
    if (data) {
      const d = data as any;
      return {
        sectionWiseCapability: d.sectionWiseCapability || 0,
        riskMitigation: d.riskMitigation || 0,
        totalMinorNC: d.totalMinorNC || 0,
        totalMajorNC: d.totalMajorNC || 0,
        totalRecords: d.totalRecords || 0,
      };
    }

    return {
      sectionWiseCapability: 0,
      riskMitigation: 0,
      totalMinorNC: 0,
      totalMajorNC: 0,
      totalRecords: 0,
    };
  } catch (error) {
    const err = error as any;
    const status = err?.response?.status;

    apiLogger.logApiError(
      'GET',
      `/supplier-nominations/${nominationId}/vendor-overall-scores/${vendorId}`,
      error,
      {
        status,
        nominationId,
        vendorId,
      },
    );

    return {
      sectionWiseCapability: 0,
      riskMitigation: 0,
      totalMinorNC: 0,
      totalMajorNC: 0,
      totalRecords: 0,
    };
  }
}
