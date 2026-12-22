'use client';

import { useMemo, useState } from 'react';

import { Card } from '@/components/ui/card';
import { ChevronDown, ChevronRight } from '@/components/ui/icons';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useMaterialStockPrices } from '@/lib/api/hooks/useRawMaterials';
import {
  shownPrice,
  stockLocationOf,
  type CostRegion,
} from '@/lib/raw-materials/price-display';

const labelOf = (form: string) =>
  form.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

export function StockPricesCard({
  region = 'usa',
  inrPerUsd = null,
}: {
  region?: CostRegion;
  inrPerUsd?: number | null;
}) {
  const { data, isLoading, error } = useMaterialStockPrices();
  const [open, setOpen] = useState(false);
  const locations = useMemo(
    () => [...new Set((data ?? []).map((r) => r.location))].sort(),
    [data],
  );
  const [picked, setPicked] = useState<{ region: CostRegion; location: string } | null>(
    null,
  );
  const regionLocation = stockLocationOf(region);
  const loc =
    (picked?.region === region ? picked.location : null) ??
    (regionLocation && locations.includes(regionLocation)
      ? regionLocation
      : locations.includes('USA')
        ? 'USA'
        : locations[0]) ??
    null;
  const shownAs: CostRegion = loc === 'India' ? 'india' : 'usa';

  const { forms, byMaterial, unmatched } = useMemo(() => {
    const rows = (data ?? []).filter((r) => r.location === loc);
    const forms = [...new Set(rows.map((r) => r.stockForm))].sort();
    const byMaterial = new Map<
      string,
      { linked: boolean; currency: string; prices: Record<string, number> }
    >();
    for (const r of rows) {
      const m = byMaterial.get(r.referenceMaterial) ?? {
        linked: r.rawMaterialName != null,
        currency: r.currencyCode,
        prices: {},
      };
      m.prices[r.stockForm] = r.pricePerKg;
      byMaterial.set(r.referenceMaterial, m);
    }
    return {
      forms,
      byMaterial,
      unmatched: [...byMaterial.values()].filter((m) => !m.linked).length,
    };
  }, [data, loc]);

  if (isLoading) return null;
  if (error || !data || data.length === 0) return null;

  return (
    <Card className="p-3">
      <button
        type="button"
        className="flex w-full items-center gap-2 text-left"
        onClick={() => setOpen((o) => !o)}
      >
        {open ? (
          <ChevronDown className="h-4 w-4" />
        ) : (
          <ChevronRight className="h-4 w-4" />
        )}
        <span className="text-sm font-semibold">Stock prices by form</span>
        <span className="text-xs text-muted-foreground">
          {byMaterial.size} materials · {loc}
          {unmatched > 0
            ? ` · ${unmatched} not linked to a raw material (not used in costing)`
            : ''}
        </span>
      </button>
      {open && (
        <div className="mt-3 space-y-2">
          {locations.length > 1 && (
            <div className="flex gap-1">
              {locations.map((l) => (
                <button
                  key={l}
                  type="button"
                  onClick={() => setPicked({ region, location: l })}
                  className={`rounded px-2 py-0.5 text-xs border ${l === loc ? 'bg-primary text-primary-foreground' : 'bg-background'}`}
                >
                  {l}
                </button>
              ))}
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            Machining prices a milled billet on plate and a turned part on round bar at
            the quote location, converted at the day&apos;s FX rate.
          </p>
          <div className="max-h-[420px] overflow-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Material</TableHead>
                  {forms.map((f) => (
                    <TableHead key={f} className="text-right">
                      {labelOf(f)}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {[...byMaterial.entries()].map(([name, m]) => (
                  <TableRow
                    key={name}
                    className={m.linked ? '' : 'text-muted-foreground'}
                  >
                    <TableCell className="text-xs">
                      {name}
                      {m.linked ? '' : ' (not linked)'}
                    </TableCell>
                    {forms.map((f) => {
                      const shown =
                        m.currency === 'USD'
                          ? shownPrice(m.prices[f], shownAs, inrPerUsd, 3)
                          : null;
                      return (
                        <TableCell
                          key={f}
                          className="text-right text-xs tabular-nums"
                          title={shown?.secondary ? `${shown.secondary}/kg` : undefined}
                        >
                          {shown
                            ? `${shown.primary}/kg`
                            : m.prices[f] != null
                              ? `${m.prices[f]} ${m.currency}/kg`
                              : '–'}
                        </TableCell>
                      );
                    })}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      )}
    </Card>
  );
}
