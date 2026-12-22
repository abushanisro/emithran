export interface EMithranTermsArgs {
  mhrPerHr: number;
  dlrPerHr: number;
  qairPerHr: number;
  setupNDL: number;
  cycleNDL: number;
  cycleTimeMin: number;
  setupTimeMin: number;
  inspTimeMin: number;
  samplingRate: number;
  yieldPct: number;
  netMatCost: number;
  netWeightKg: number;
  scrapPricePerKg: number;
}

export interface EMithranTermsResult {
  machineCost: number;
  setupCost: number;
  laborCost: number;
  inspCost: number;
  yieldCost: number;
  total: number;
}

export function eMithranTerms(args: EMithranTermsArgs): EMithranTermsResult {
  const {
    mhrPerHr,
    dlrPerHr,
    qairPerHr,
    setupNDL,
    cycleNDL,
    cycleTimeMin,
    setupTimeMin,
    inspTimeMin,
    samplingRate,
    yieldPct,
    netMatCost,
    netWeightKg,
    scrapPricePerKg,
  } = args;

  const mhrMin = mhrPerHr / 60;
  const dlrMin = dlrPerHr / 60;
  const qairMin = qairPerHr / 60;

  const machineCost = mhrMin * cycleTimeMin;
  const setupCost = (mhrMin + dlrMin * setupNDL) * setupTimeMin;
  const laborCost = dlrMin * cycleNDL * cycleTimeMin;
  const inspCost = qairMin * inspTimeMin * samplingRate;

  const scrapValue = netWeightKg * scrapPricePerKg;
  const yieldBase = Math.max(
    0,
    netMatCost - scrapValue + machineCost + setupCost + laborCost + inspCost,
  );
  const yieldCost = (1 - yieldPct) * yieldBase;

  const total = machineCost + setupCost + laborCost + inspCost + yieldCost;
  return { machineCost, setupCost, laborCost, inspCost, yieldCost, total };
}
