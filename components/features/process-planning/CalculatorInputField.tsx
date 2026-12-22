'use client';

import React from 'react';

import { Button } from '@/components/ui/button';
import { Eye } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { CalculatorField } from '@/lib/api/calculators';

export interface TonnageCheck {
  required: number;
  theoretical: number;
  selected: number;
}

interface CalculatorInputFieldProps {
  field: CalculatorField;
  value: unknown;
  provenance: string | undefined;
  gap: string | undefined;
  selectOptions: readonly string[] | undefined;
  hasLookupEye: boolean;
  tonnageCheck: TonnageCheck | null;
  onChange: (fieldName: string, value: string | number) => void;
  onBlur: (fieldName: string) => void;
  onViewLookup: (field: CalculatorField) => void;
}

const REAL_VALUE_CLASS =
  'border-primary/40 bg-primary/10 text-primary dark:border-primary/40 dark:bg-primary/30 dark:text-primary';

export const CalculatorInputField = React.memo(function CalculatorInputField({
  field,
  value,
  provenance,
  gap,
  selectOptions,
  hasLookupEye,
  tonnageCheck,
  onChange,
  onBlur,
  onViewLookup,
}: CalculatorInputFieldProps) {
  const label = field.displayLabel || field.fieldName;
  const isRealSourcedValue =
    !!provenance && provenance !== "Calculator's own default value";
  const inputValue = (value ?? '') as string | number;
  const numberInput = (
    <Input
      id={field.fieldName}
      type="number"
      step="0.01"
      value={inputValue}
      onChange={(e) => {
        const typed = e.target.value;
        const n = parseFloat(typed);
        onChange(
          field.fieldName,
          typed.trim() === '' ? '' : Number.isFinite(n) ? n : typed,
        );
      }}
      onBlur={() => {
        onBlur(field.fieldName);
      }}
      placeholder={`Enter ${label}`}
      className={`flex-1 ${isRealSourcedValue ? REAL_VALUE_CLASS : ''}`}
    />
  );

  return (
    <div className="space-y-2">
      <Label htmlFor={field.fieldName}>
        {label}
        {field.unit && !label.toLowerCase().includes(`(${field.unit.toLowerCase()})`) && (
          <span className="text-muted-foreground ml-1">({field.unit})</span>
        )}
      </Label>

      {field.fieldType === 'select' && selectOptions ? (
        <Select
          value={String(inputValue)}
          onValueChange={(v) => {
            onChange(field.fieldName, v);
          }}
        >
          <SelectTrigger>
            <SelectValue placeholder={`Choose ${label}`} />
          </SelectTrigger>
          <SelectContent>
            {selectOptions.map((opt) => (
              <SelectItem key={opt} value={opt}>
                {opt}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : field.fieldType === 'select' || field.fieldType === 'text' ? (
        <Input
          id={field.fieldName}
          type="text"
          value={inputValue}
          onChange={(e) => {
            onChange(field.fieldName, e.target.value);
          }}
          placeholder={`Enter ${label}`}
        />
      ) : hasLookupEye ? (
        <div className="flex gap-2">
          {numberInput}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              onViewLookup(field);
            }}
            className="px-3"
            title="View reference table"
          >
            <Eye className="h-4 w-4" />
          </Button>
        </div>
      ) : (
        <div className="flex gap-2">{numberInput}</div>
      )}

      {provenance && (
        <div className="text-xs text-muted-foreground">Why: {provenance}</div>
      )}
      {gap && (value ?? '') === '' && (
        <div className="text-xs text-warning">Missing: {gap}</div>
      )}
      {tonnageCheck && <TonnageCheckNote check={tonnageCheck} />}
    </div>
  );
});

function TonnageCheckNote({
  check: { required, theoretical, selected },
}: {
  check: TonnageCheck;
}) {
  const ok = selected > 0 ? required <= selected : null;
  return (
    <div className="space-y-0.5 text-xs">
      <div className="text-muted-foreground">
        Calculated tonnage:{' '}
        {theoretical > 0 && <>Theoretical {theoretical.toFixed(2)} T → </>}
        <span className="font-semibold text-foreground">
          Recommended {required.toFixed(2)} T
        </span>
      </div>
      {ok !== null && (
        <div className={`font-medium ${ok ? 'text-success' : 'text-destructive'}`}>
          Required {required.toFixed(2)} T (Recommended Force) {ok ? '≤' : '>'} selected{' '}
          {selected.toFixed(1)} T
          {ok
            ? ' — machine has enough capacity'
            : ' — machine is undersized for this bend'}
        </div>
      )}
    </div>
  );
}
