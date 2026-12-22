import { IsArray, IsString, IsOptional, IsNumber } from 'class-validator';
import { Type } from 'class-transformer';

export class MatchVendorsDto {
  @IsArray()
  @IsString({ each: true })
  processes: string[];

  @IsOptional()
  @IsString()
  material?: string;

  @IsOptional()
  @IsString()
  toleranceClass?: string;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  batchSize?: number;
}

interface VendorScoreBreakdown {
  capability: number;
  quality: number;
  delivery: number;
  cost: number;
  certifications: number;
  proximity: number;
  bonusPoints: number;
}

export interface RankedVendor {
  id: string;
  name: string;
  supplierCode: string;
  city: string;
  country: string;
  overallScore: number;
  scoreBreakdown: VendorScoreBreakdown;
  confidenceScore: number;
  whyBest: string[];
  qualityRating: number | null;
  deliveryRating: number | null;
  costRating: number | null;
  certifications: string[];
  email: string | null;
  classification: string;
  processTermsMatched: string[];
  materialMatch: boolean;
  coveredCategoriesCount: number;
}

export interface RankedProcessGroup {
  processName: string;
  categoryLabel: string;
  mergedProcessNames: string[];
  vendors: RankedVendor[];
  totalFound: number;
}
