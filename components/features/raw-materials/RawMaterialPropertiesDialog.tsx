'use client';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  useRawMaterialProperties,
  useRawMaterialStockPrices,
  useStockForms,
} from '@/lib/api/hooks/useRawMaterials';
import {
  COST_REGION_LABELS,
  dayOf,
  monthOf,
  shownPrice,
  stockLocationOf,
  type CostRegion,
} from '@/lib/raw-materials/price-display';

function labelOf(key: string): string {
  const words = key.split('_').filter(Boolean);
  return words
    .map((w, i) => (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(' ');
}

export interface OwnRegionPrice {
  primary: string;
  secondary: string | null;
}

function StockPricesSection({
  materialId,
  region,
  inrPerUsd,
  ownPrice,
}: {
  materialId: string;
  region: CostRegion;
  inrPerUsd: number | null;
  ownPrice: OwnRegionPrice | null;
}) {
  const { data: forms } = useStockForms();
  const { data: prices, isLoading } = useRawMaterialStockPrices(materialId);
  const location = stockLocationOf(region);
  const regionLabel = COST_REGION_LABELS[region];
  const rows = (prices ?? []).filter((p) => p.location === location);
  const byForm = new Map(rows.map((p) => [p.stockForm, p]));
  const unit = region === 'india' && inrPerUsd ? '₹/kg, with USD/kg' : 'USD/kg';
  const first = rows[0];
  const asOf = monthOf(first?.priceAsOf);
  const stale = dayOf(rows.find((p) => p.staleSince)?.staleSince);
  const own = ownPrice
    ? `${ownPrice.primary}/kg${ownPrice.secondary ? ` (${ownPrice.secondary})` : ''}`
    : null;

  if (!location) {
    return (
      <div className="mt-5 space-y-1">
        <div className="text-sm font-semibold">Stock prices ({regionLabel})</div>
        <p className="text-xs text-muted-foreground">
          Stock-form prices are kept for India and the USA only. In {regionLabel} a part
          is costed on the material&apos;s own price{own ? `: ${own}` : ''}.
        </p>
      </div>
    );
  }

  return (
    <div className="mt-5 space-y-3">
      <div className="text-sm font-semibold">
        Stock prices ({regionLabel}, {unit})
      </div>
      {isLoading && <p className="text-xs text-muted-foreground">Loading…</p>}
      {!isLoading && rows.length === 0 && (
        <p className="text-xs text-muted-foreground">
          No stock-form price is on file for this material in {regionLabel}.
          {own
            ? ` A part made of it is costed on the material's own ${regionLabel} price: ${own}.`
            : ''}
        </p>
      )}
      {!isLoading && rows.length > 0 && (
        <>
          {(first?.source ?? asOf) && (
            <p className="text-xs text-muted-foreground">
              {asOf ? `As of ${asOf}. ` : ''}
              {first?.source ?? ''}
              {stale && (
                <span className="ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-900">
                  Stale since {stale}
                </span>
              )}
            </p>
          )}
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b text-left text-muted-foreground">
                <th className="py-1 pr-2 font-medium">Stock form</th>
                <th className="py-1 pr-2 font-medium text-right">Price per kg</th>
              </tr>
            </thead>
            <tbody>
              {(forms?.forms ?? []).map((f) => {
                const shown = shownPrice(byForm.get(f)?.pricePerKg, region, inrPerUsd, 3);
                return (
                  <tr key={f} className="border-b border-border/40">
                    <td className="py-1 pr-2">{labelOf(f)}</td>
                    <td className="py-1 pr-2 text-right font-mono">
                      {shown ? shown.primary : '—'}
                      {shown?.secondary && (
                        <span className="ml-2 text-muted-foreground">
                          {shown.secondary}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

export function RawMaterialPropertiesDialog({
  materialId,
  materialName,
  region = 'usa',
  inrPerUsd = null,
  ownPrice = null,
  onClose,
}: {
  materialId: string | null;
  materialName: string | null;
  region?: CostRegion;
  inrPerUsd?: number | null;
  ownPrice?: OwnRegionPrice | null;
  onClose: () => void;
}) {
  const { data, isLoading, error } = useRawMaterialProperties(materialId);
  return (
    <Dialog
      open={!!materialId}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{materialName ?? 'Material'} — properties</DialogTitle>
          <DialogDescription>
            Every property on file for this material, with its unit and source.
          </DialogDescription>
        </DialogHeader>
        {isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
        {error && <p className="text-sm text-red-500">Could not load properties.</p>}
        {data && data.length === 0 && (
          <p className="text-sm text-muted-foreground">No properties on file.</p>
        )}
        {data && data.length > 0 && (
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b text-left text-muted-foreground">
                <th className="py-1 pr-2 font-medium">Property</th>
                <th className="py-1 pr-2 font-medium">Value</th>
                <th className="py-1 pr-2 font-medium">Unit</th>
                <th className="py-1 font-medium">Source</th>
              </tr>
            </thead>
            <tbody>
              {data.map((p) => (
                <tr key={p.propertyKey} className="border-b border-border/40">
                  <td className="py-1 pr-2">{labelOf(p.propertyKey)}</td>
                  <td className="py-1 pr-2 font-mono">
                    {p.valueNum ?? p.valueText ?? '—'}
                  </td>
                  <td className="py-1 pr-2">{p.unit ?? '—'}</td>
                  <td className="py-1 text-muted-foreground">{p.sourceVersion}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {materialId && (
          <StockPricesSection
            materialId={materialId}
            region={region}
            inrPerUsd={inrPerUsd}
            ownPrice={ownPrice}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
