'use client';

import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { ChevronsUpDown, Check } from '@/components/ui/icons';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

export function ComboboxWithPresets({
  value,
  onChange,
  presets,
  placeholder,
  typePlaceholder,
  heading,
}: {
  value: string;
  onChange: (v: string) => void;
  presets: string[];
  placeholder: string;
  typePlaceholder: string;
  heading: string;
}) {
  const [open, setOpen] = useState(false);
  const [inputValue, setInputValue] = useState(value);
  useEffect(() => {
    setInputValue(value);
  }, [value]);
  const filtered = presets.filter((p) =>
    p.toLowerCase().includes(inputValue.toLowerCase()),
  );
  const commit = (val: string) => {
    const trimmed = val.trim();
    if (trimmed) {
      onChange(trimmed);
    }
    setOpen(false);
  };
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setInputValue('');
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="w-full justify-between font-normal h-10 px-3 text-sm"
        >
          <span className={cn('truncate', !value && 'text-muted-foreground')}>
            {value || placeholder}
          </span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput
            placeholder={typePlaceholder}
            value={inputValue}
            onValueChange={(v) => {
              setInputValue(v);
              onChange(v);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commit(inputValue);
              }
            }}
          />
          <CommandList
            onWheel={(e) => {
              e.currentTarget.scrollTop += e.deltaY;
            }}
          >
            {filtered.length === 0 && inputValue.trim() ? (
              <CommandEmpty>
                <button
                  type="button"
                  className="w-full text-left px-4 py-2 text-sm hover:bg-accent"
                  onClick={() => commit(inputValue)}
                >
                  Use &ldquo;<strong>{inputValue.trim()}</strong>&rdquo;
                </button>
              </CommandEmpty>
            ) : null}
            {filtered.length > 0 && (
              <CommandGroup heading={heading}>
                {filtered.map((p) => (
                  <CommandItem
                    key={p}
                    value={p}
                    onSelect={() => {
                      setInputValue(p);
                      commit(p);
                    }}
                  >
                    <Check
                      className={cn(
                        'mr-2 h-4 w-4',
                        value === p ? 'opacity-100' : 'opacity-0',
                      )}
                    />
                    {p}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
