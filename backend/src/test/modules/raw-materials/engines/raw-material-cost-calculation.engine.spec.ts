import { RawMaterialCostCalculationEngine } from '../../../../modules/raw-materials/engines/raw-material-cost-calculation.engine';

describe('RawMaterialCostCalculationEngine', () => {
  const engine = new RawMaterialCostCalculationEngine();

  describe('scrap adjustment (no double-counting)', () => {
    it('always returns scrapAdjustment = 0, independent of the scrap % input', () => {
      const lowScrap = engine.calculate({
        unitCost: 1.2,
        grossUsage: 2.066,
        netUsage: 1.234,
        scrap: 5,
        overhead: 5,
      });
      const highScrap = engine.calculate({
        unitCost: 1.2,
        grossUsage: 2.066,
        netUsage: 1.234,
        scrap: 40.27,
        overhead: 5,
      });

      expect(lowScrap.scrapAdjustment).toBe(0);
      expect(highScrap.scrapAdjustment).toBe(0);
      expect(highScrap.totalCost).toBe(lowScrap.totalCost);
    });

    it('subtotal before overhead equals net material cost (scrap step is a no-op)', () => {
      const result = engine.calculate({
        unitCost: 1.2,
        grossUsage: 2.066,
        netUsage: 1.234,
        scrap: 40.27,
        overhead: 5,
      });
      expect(result.subtotalBeforeOverhead).toBe(result.netMaterialCost);
    });
  });

  describe('RTP2 MAG2 FRONTFRAME live regression (SECC, 1.6mm)', () => {
    const GROSS_KG = 2.066;
    const NET_KG = 1.234;
    const SCRAP_PCT = ((GROSS_KG - NET_KG) / GROSS_KG) * 100;
    const UNIT_COST = 1.2;
    const OVERHEAD_PCT = 5;

    it('computes utilization and scrap% from mass, matching the nesting result', () => {
      const result = engine.calculate({
        unitCost: UNIT_COST,
        grossUsage: GROSS_KG,
        netUsage: NET_KG,
        scrap: SCRAP_PCT,
        overhead: OVERHEAD_PCT,
      });
      expect(result.materialUtilizationRate).toBeCloseTo(59.73, 1);
      expect(result.scrapRate).toBeCloseTo(40.27, 1);
    });

    it('preserves the 5% overhead and never applies a second, independent cost formula', () => {
      const result = engine.calculate({
        unitCost: UNIT_COST,
        grossUsage: GROSS_KG,
        netUsage: NET_KG,
        scrap: SCRAP_PCT,
        overhead: OVERHEAD_PCT,
      });
      expect(result.overheadPercentage).toBe(5);
      expect(result.overheadCost).toBeCloseTo(result.netMaterialCost * 0.05, 3);
      expect(result.totalCost).toBeCloseTo(result.netMaterialCost * 1.05, 3);
    });

    it('the displayed step breakdown reconciles exactly to the displayed total (no phantom terms)', () => {
      const result = engine.calculate({
        unitCost: UNIT_COST,
        grossUsage: GROSS_KG,
        netUsage: NET_KG,
        scrap: SCRAP_PCT,
        overhead: OVERHEAD_PCT,
      });
      const reconciledTotal =
        result.grossMaterialCost -
        result.reclaimValue +
        result.scrapAdjustment +
        result.overheadCost;
      expect(reconciledTotal).toBeCloseTo(result.totalCost, 3);
    });
  });
});
