export type ManufacturingFamily =
  | 'sheet_metal'
  | 'milled'
  | 'turned'
  | 'plastic_molded'
  | 'casting'
  | 'die_cast'
  | 'sand_cast'
  | 'investment_cast'
  | 'forging'
  | 'extrusion'
  | 'weldment'
  | 'additive';

export type CostDriverType =
  | 'laser_time'
  | 'press_brake_hits'
  | 'pierce_count'
  | 'material_usage'
  | 'drill_time'
  | 'mill_time'
  | 'turn_time'
  | 'setup_time'
  | 'inspection_time';

export interface CostDriver {
  name: string;
  unit: string;
  value: number;
  driverType?: CostDriverType;
  quantity?: number;
  group?: string;
  use?: 'priced' | 'not_priced' | 'dfm';
  feeds?: string;
}

export type FeatureCategory =
  | 'SimpleHole'
  | 'ComplexHole'
  | 'StraightBend'
  | 'Form'
  | 'Lance'
  | 'Blank'
  | 'MultiStepHole'
  | 'Edge'
  | 'Ring'
  | 'Slot'
  | 'Keyway'
  | 'PocketV2'
  | 'Cutout'
  | 'PlanarFace'
  | 'CurvedWall'
  | 'CurvedSurface'
  | 'RingedHole'
  | 'ComboVoid'
  | 'Void'
  | 'SlideBundle'
  | 'SharpEdge'
  | 'NotSupported'
  | 'im_undercut'
  | 'im_undrafted';

export interface FamilyClassification {
  family: ManufacturingFamily;
  geometricFamily?: string;
  confidence: number;
  signals: string[];
  classificationSignals?: Record<string, number | string>;
  classificationReasons?: string[];
}

export interface ProcessRecommendation {
  sequence: number;
  process: string;
  machine?: string;
  estimated_time_sec?: number;
  status: 'recommended' | 'optional' | 'not_applicable';
}

export type DFMSeverity = 'critical' | 'warning' | 'info';

export interface DFMWarning {
  id: string;
  severity: DFMSeverity;
  category:
    | 'draft_angle'
    | 'fillet'
    | 'thin_wall'
    | 'deep_pocket'
    | 'undercut'
    | 'sharp_corner'
    | 'general';
  message: string;
  featureRef?: string;
  recommendation: string;
}

export interface ValidationResult {
  id: string;
  check: string;
  passed: boolean;
  severity: DFMSeverity;
  actualValue?: string;
  threshold?: string;
  recommendation?: string;
}

export interface HoleGroupLocation {
  manufacturing_region: 'Primary blank' | 'Flange' | 'Side wall';
  face_type: 'flat' | 'flange' | 'sidewall';
  bbox: { x_min: number; x_max: number; y_min: number; y_max: number };
  bbox_centered?: { x_min: number; x_max: number; y_min: number; y_max: number };
}

export interface HoleGroup {
  id?: string;
  diameter_mm: number;
  count: number;
  geometry_refs?: { faces: number[]; edges: number[] };
  location?: HoleGroupLocation;
}

export interface FeatureGraphSummary {
  bendCount: number;
  cutLengthMm: number;
  holeCount: number;
  sheetThicknessMm: number;
  slotCount: number;
  pierceCount: number;
  flatPatternAreaMm2: number;
  costDrivers?: CostDriver[];
  holeDiameters?: number[];
  holeGroups?: HoleGroup[];
  counterboreGroups?: HoleGroup[];
  countersinkGroups?: HoleGroup[];
  bendRadii?: number[];
  sharpCornerCount?: number;
  acuteCornerCount?: number;
  smallHoleCount?: number;
  cutLengthBreakdownMm?: {
    outerProfile: number;
    circularHoles: number;
    internalProfiles: number;
  };
  longestContinuousCutMm?: number;
  rapidTraverseSec?: number;
  flatPatternBoundingRectMm2?: number;
  materialUtilizationPct?: number;
  scrapAreaMm2?: number;
  extrudedFlangeCount?: number;
  thinWebCount?: number;
  internalProfileCount?: number;
  wallThicknessNominalMm?: number;
  wallThicknessMinMm?: number;
  wallThicknessMaxMm?: number;
  holeOrBossCount?: number;
  filletCount?: number;
  ribCountProxy?: number;
  ribCount?: number;
  wallUniformityRatio?: number | null;
  blindFeatureCount?: number;
  undraftedFaceCount?: number;
  undercutFaceCount?: number;
  partingComplexity?: number | null;
  avgDraftAngleDeg?: number | null;
  castingSetupAxis?: number[] | null;
  castingPartingPlaneOffsetMm?: number | null;
  castingSetupAxes?: number[][];
  flatPatternOutlinePointsMm?: number[][];
  flatPatternHolesMm?: { cx_mm: number; cy_mm: number; diameter_mm: number }[];
  flatPatternOutlineSource?: 'wire_walk' | 'unavailable';
  flatPatternBoundingLengthMm?: number;
  flatPatternBoundingWidthMm?: number;
  flatPatternBlanks?: FlatPatternBlank[];
  drawingMeasure?: DrawingMeasure;
}

export interface DrawingWorking {
  label: string;
  formula: string;
  value: number;
  unit: 'mm³' | 'mm²' | 'mm';
  source?: string;
}

export interface DrawingMeasure {
  extractionVersion: string;
  shape: { kind: 'block' | 'turned' | 'sheet' };
  volumeMm3: number;
  surfaceAreaMm2: number;
  sharpEdgeLengthMm: number;
  box: { lengthMm: number; widthMm: number; heightMm: number };
  holes: {
    diameterMm: number;
    count: number;
    depthMm: number;
    through: boolean;
    thread: string | null;
  }[];
  working: DrawingWorking[];
  assumptions: string[];
  unmeasured?: { feature: string; upToMm3: number | null }[];
  volumeBasis?: {
    from: 'weight' | 'features';
    known: {
      weightG: number;
      source: 'person' | 'drawing';
      materialGrade: string | null;
    } | null;
    formAndFeaturesMm3: number;
  };
  status?: 'complete' | 'incomplete' | 'weight';
  volumeRangeMm3?: { minMm3: number | null; maxMm3: number };
  checks?: string[];
}

export const FINISHED_WEIGHT_KEY = 'finishedWeightKg';

export function drawingVolumeBasisText(
  measure: Pick<DrawingMeasure, 'volumeBasis'>,
): string | null {
  const basis = measure.volumeBasis;
  if (!basis?.known) return null;
  const kg = (basis.known.weightG / 1000).toLocaleString('en-IN', {
    maximumFractionDigits: 3,
  });
  const whose =
    basis.known.source === 'person'
      ? 'the finished weight entered for the part'
      : 'the weight the drawing states';
  return basis.from === 'weight'
    ? `From ${whose} (${kg} kg) over the material's density.`
    : `A weight is known (${kg} kg, ${whose}) but is not used: see how it is worked out.`;
}

export function drawingVolumeLeftOut(
  measure: Pick<DrawingMeasure, 'volumeMm3' | 'unmeasured'>,
): { upToMm3: number; share: number; features: number; bounded: number } | null {
  const all = measure.unmeasured ?? [];
  const sized = all.filter(
    (u): u is { feature: string; upToMm3: number } =>
      typeof u.upToMm3 === 'number' && u.upToMm3 > 0,
  );
  if (all.length === 0 || !(measure.volumeMm3 > 0)) return null;
  const upToMm3 = Math.min(
    measure.volumeMm3,
    sized.reduce((sum, u) => sum + u.upToMm3, 0),
  );
  return {
    upToMm3,
    share: upToMm3 / measure.volumeMm3,
    features: all.length,
    bounded: sized.length,
  };
}

export function drawingMeasureStatusText(
  measure: Pick<DrawingMeasure, 'status' | 'unmeasured'>,
): string {
  const left = (measure.unmeasured ?? []).length;
  if (measure.status === 'weight')
    return 'Estimated from the drawing · volume from the known weight';
  if (measure.status === 'incomplete' || left > 0)
    return `Estimated from the drawing · incomplete: ${left === 1 ? 'one feature is' : `${left.toString()} features are`} not measured`;
  return 'Estimated from the drawing · every feature read is measured';
}

export interface FlatPatternBlank {
  areaMm2: number;
  boundingLengthMm: number | null;
  boundingWidthMm: number | null;
  outlinePointsMm: number[][] | null;
  holesMm: { cx_mm: number; cy_mm: number; diameter_mm: number }[];
  outlineSource: 'wire_walk' | 'unavailable';
}

export interface FeatureGraph {
  extractedAt: string;
  classification: FamilyClassification;
  processRecommendations: ProcessRecommendation[];
  summary?: FeatureGraphSummary;
  dfmWarnings?: DFMWarning[];
  validationResults?: ValidationResult[];
  manufacturabilityScore?: number;
  difficultyLevel?: 'easy' | 'medium' | 'hard' | 'very_hard';
  feature_graph_version?: number;
  cad_engine_version?: string;
  analyzed_at?: string;
  feature_graph_v2?: FeatureGraphV2;
  face_graph?: FaceGraph;
  machining_features?: MachiningFeaturesResult | null;
  bounding_box?: { x?: number; y?: number; z?: number };
  bboxX?: number;
  bboxY?: number;
  bboxZ?: number;
}

export interface MachiningFeaturesResult {
  family?: string;
  features?: {
    id: string;
    type: string;
    variant?: string | null;
    params?: Record<string, unknown>;
    confidence?: number;
    children?: string[];
    face_ids?: number[];
  }[];
  feature_summary?: Record<string, number>;
  variant_summary?: Record<string, number>;
  extraction_version?: string;
  warnings?: string[];
  unclaimed_face_ids?: number[];
  face_map?: FaceMapEntry[];
}

export interface FaceMapEntry {
  face_id: number;
  tri_start: number;
  tri_count: number;
}

export interface FeatureOccurrence {
  centroid: [number, number, number];
  face_ids: number[];
  cut_category?: 'outer_profile' | 'circular_holes' | 'internal_profiles';
  length_mm?: number;
  edge_clearance_mm?: number | null;
  nearest_hole_distance_mm?: number | null;
  nearest_bend_distance_mm?: number | null;
  local_feature_density?: number | null;
  bend_length_mm?: number | null;
  bend_angle_deg?: number | null;
  edge_to_bend_distance_mm?: number | null;
  hole_cluster_bbox_mm?: {
    x_min: number;
    x_max: number;
    y_min: number;
    y_max: number;
    extent_x: number;
    extent_y: number;
    diagonal: number;
    count: number;
  } | null;
  risk_score?: number;
  risk_level?: 'low' | 'medium' | 'high' | 'critical';
  risk_factors?: Array<{ code: string; label: string }>;
  ld_ratio?: number | null;
  depth_mm?: number | null;
  tapped?: boolean | null;
  spec?: string | null;
  material_removed_mm3?: number | null;
}

export interface FeatureNodeV2 {
  id: string;
  feature_type: FeatureCategory;
  occurrences: FeatureOccurrence[];
  normal?: [number, number, number];
  bbox_centered?: { x_min: number; x_max: number; y_min: number; y_max: number };
  diameter_mm?: number;
  radius_mm?: number;
  length_mm?: number;
  width_mm?: number;
  depth_mm?: number;
  angle_deg?: number;
  canonical_operation?: string;
  catalog_operations?: string[];
  variant?: string;
  centroidFromFaces?: boolean;
}

export interface FeatureGraphV2 {
  metadata: {
    face_map: FaceMapEntry[];
    stl_tri_total?: number;
  };
  features: FeatureNodeV2[];
  measurements?: Partial<Record<MeasurementKey, FeatureMeasurement>>;
}

export interface FaceGraph {
  face_attributes: {
    surface_type: string;
    area_mm2: number;
    centroid: [number, number, number];
    reversed: boolean;
    normal?: [number, number, number];
    axis?: [number, number, number];
    radius_mm?: number;
  }[];
  edge_graph: {
    a: number;
    b: number;
    convexity: 'convex' | 'concave' | 'smooth';
    dihedral_deg: number;
  }[];
}

export type MeasurementKey =
  | 'pierce_count'
  | 'bend_line_length'
  | 'flat_pattern_area'
  | 'wall_thickness'
  | 'part_volume'
  | 'projected_area'
  | 'parting_perimeter'
  | 'die_depth'
  | 'plan_length'
  | 'plan_width'
  | 'tool_area'
  | 'trim_length'
  | 'skin_area'
  | 'layup_height'
  | 'footprint_length'
  | 'footprint_width'
  | 'build_height'
  | 'overhang_area'
  | 'support_volume'
  | 'plate_contact_area'
  | 'developed_length'
  | 'section_area'
  | 'inside_volume'
  | 'parting_line';

export interface FeatureMeasurement {
  value: number;
  unit: string;
  method?: string;
  occurrences: { kind?: string; face_ids: number[]; length_mm?: number }[];
  reconciles: boolean;
}

export type DFMRiskLevel = 'low' | 'medium' | 'high' | 'critical';

export const RISK_COLORS: Record<DFMRiskLevel, string> = {
  low: '#22c55e',
  medium: '#eab308',
  high: '#f97316',
  critical: '#ef4444',
};

export interface OccurrenceScore {
  occurrenceIndex: number;
  riskScore: number;
  riskLevel: DFMRiskLevel;
  riskFactors: Array<{ code: string; label: string }>;
}

export interface FeatureDFMScores {
  featureId: string;
  featureType: string;
  occurrences: OccurrenceScore[];
}

export interface DFMScoresResponse {
  bomItemId: string;
  sheetThicknessMm: number;
  features: FeatureDFMScores[];
  scoredAt: string;
}
