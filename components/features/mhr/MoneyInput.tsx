'use client';

import { useState } from 'react';

import { Input } from '@/components/ui/input';
import { shownAmount, usdFromAmount } from '@/lib/mhr/hr-rates-display';

interface MoneyInputProps {
  id: string;
  usd: number | null | undefined;
  perUsd: number;
  decimals: number;
  onUsdChange: (usd: number | undefined) => void;
  placeholder?: string;
}

export function MoneyInput({
  id,
  usd,
  perUsd,
  decimals,
  onUsdChange,
  placeholder,
}: MoneyInputProps) {
  const [typing, setTyping] = useState<string | null>(null);
  return (
    <Input
      id={id}
      type="number"
      step="any"
      min="0"
      inputMode="decimal"
      value={typing ?? shownAmount(usd, perUsd, decimals)}
      onChange={(e) => {
        setTyping(e.target.value);
        onUsdChange(usdFromAmount(e.target.value, perUsd));
      }}
      onBlur={() => {
        setTyping(null);
      }}
      placeholder={placeholder}
    />
  );
}
