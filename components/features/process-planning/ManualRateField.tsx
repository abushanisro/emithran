'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Pencil, RotateCcw } from '@/components/ui/icons';

export function typedRateUsd(text: string, conversionRate: number): number | null {
  const shown = Number(text.replace(/,/g, '').trim());
  return Number.isFinite(shown) && shown > 0 && conversionRate > 0
    ? shown / conversionRate
    : null;
}

export function isOwnRate(savedUsd: number | null | undefined, hrUsd: number): boolean {
  const saved = Number(savedUsd);
  return saved > 0 && hrUsd > 0 && Math.abs(saved - hrUsd) > hrUsd * 0.0005;
}

export function ManualRateField({
  name,
  hrRateUsd,
  ownRateUsd,
  onChange,
  currencySymbol,
  conversionRate,
}: {
  name: string;
  hrRateUsd: number;
  ownRateUsd: number | null;
  onChange: (rateUsd: number | null) => void;
  currencySymbol: string;
  conversionRate: number;
}) {
  const shown = (usd: number) =>
    `${currencySymbol}${(usd * conversionRate).toFixed(2)}/hr`;
  const [typing, setTyping] = useState<string | null>(null);
  const typed = typing === null ? null : typedRateUsd(typing, conversionRate);
  const keep = () => {
    if (typed !== null) onChange(typed);
    setTyping(null);
  };
  if (typing !== null) {
    return (
      <span className="inline-flex items-center gap-1.5">
        <span className="text-muted-foreground">{currencySymbol}</span>
        <input
          type="number"
          min={0}
          step="any"
          autoFocus
          value={typing}
          aria-label={`Your ${name} an hour`}
          onFocus={(e) => {
            e.target.select();
          }}
          onChange={(e) => {
            setTyping(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              keep();
            }
            if (e.key === 'Escape') setTyping(null);
          }}
          className="h-7 w-24 rounded border border-border bg-background px-1.5 text-right text-sm"
        />
        <span className="text-muted-foreground">/hr</span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 px-2 text-xs"
          disabled={typed === null}
          onClick={keep}
        >
          Use
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-xs"
          onClick={() => {
            setTyping(null);
          }}
        >
          Cancel
        </Button>
      </span>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className="font-semibold tabular-nums">{shown(ownRateUsd ?? hrRateUsd)}</span>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="h-6 w-6 p-0"
        aria-label={`Edit the ${name}`}
        title={`Edit the ${name}`}
        onClick={() => {
          setTyping(((ownRateUsd ?? hrRateUsd) * conversionRate).toFixed(2));
        }}
      >
        <Pencil className="h-3.5 w-3.5" aria-hidden />
      </Button>
      {ownRateUsd !== null && (
        <>
          <span className="text-xs text-muted-foreground">
            yours · HR Rates {shown(hrRateUsd)}
          </span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-6 gap-1 px-1.5 text-xs"
            onClick={() => {
              onChange(null);
            }}
          >
            <RotateCcw className="h-3 w-3" aria-hidden />
            Use the HR rate
          </Button>
        </>
      )}
    </span>
  );
}
