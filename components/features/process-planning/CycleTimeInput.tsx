'use client';

import { useState } from 'react';

import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  CYCLE_UNIT_SECONDS,
  cycleUnitFor,
  secondsIn,
  storableCycleSec,
  type CycleUnit,
} from '@/lib/costing/format-cycle';

const UNIT_LABEL: Readonly<Record<CycleUnit, string>> = { s: 'sec', min: 'min', h: 'hr' };

export function CycleTimeInput({
  value,
  onChange,
  placeholder,
  required,
  className,
}: {
  value: number | string;
  onChange: (seconds: string) => void;
  placeholder?: string;
  required?: boolean;
  className?: string;
}) {
  const seconds = value === '' ? Number.NaN : Number(value);
  const [unit, setUnit] = useState<CycleUnit>(() => cycleUnitFor(seconds));
  const [text, setText] = useState(() =>
    Number.isFinite(seconds) ? secondsIn(seconds, cycleUnitFor(seconds)) : '',
  );
  const [seen, setSeen] = useState(String(value));
  if (seen !== String(value)) {
    setSeen(String(value));
    const next = cycleUnitFor(seconds);
    setUnit(next);
    setText(Number.isFinite(seconds) ? secondsIn(seconds, next) : '');
  }

  const typed = (t: string) => {
    setText(t);
    const n = Number(t);
    const out =
      t.trim() === '' || !Number.isFinite(n)
        ? ''
        : String(storableCycleSec(n * CYCLE_UNIT_SECONDS[unit]));
    setSeen(out);
    onChange(out);
  };

  return (
    <div className={`flex gap-2 ${className ?? ''}`}>
      <Input
        type="number"
        step="any"
        value={text}
        onChange={(e) => {
          typed(e.target.value);
        }}
        placeholder={placeholder}
        required={required}
        className="flex-1"
        aria-label={`Cycle time in ${UNIT_LABEL[unit]}`}
      />
      <Select
        value={unit}
        onValueChange={(u) => {
          const next = u as CycleUnit;
          setUnit(next);
          if (Number.isFinite(seconds)) setText(secondsIn(seconds, next));
        }}
      >
        <SelectTrigger className="w-[76px]" aria-label="Cycle time unit">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {(['s', 'min', 'h'] as const).map((u) => (
            <SelectItem key={u} value={u}>
              {UNIT_LABEL[u]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
