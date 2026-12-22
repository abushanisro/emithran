'use client';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useMHRRateBasis } from '@/lib/api/hooks/useMHR';
import { dayLabel, formatPrice, formatRate } from '@/lib/mhr/hr-rates-display';
import {
  basisSources,
  labourLine,
  machineRateLines,
  marketCheck,
  priceWorking,
} from '@/lib/mhr/rate-basis';

interface MachineRateBasisDialogProps {
  machineId: string | null;
  machineName: string | null;
  region: string | null;
  onClose: () => void;
}

const VERDICT = {
  within: 'inside what job shops ask',
  above: 'above what job shops ask: an input is likely too high',
  below: 'below what job shops ask: an input is likely too low',
} as const;

export function MachineRateBasisDialog({
  machineId,
  machineName,
  region,
  onClose,
}: MachineRateBasisDialogProps) {
  const { data: basis, isLoading, isError } = useMHRRateBasis(machineId, region);
  const rate = basis?.rate ?? null;
  const code = rate?.currency ?? 'INR';
  const lines = basis ? machineRateLines(basis) : [];
  const labour = basis ? labourLine(basis) : null;
  const check = basis ? marketCheck(basis) : null;
  const sources = basis ? basisSources(basis) : [];
  const operators =
    basis?.machine.operators != null && basis.machine.operators > 0
      ? basis.machine.operators
      : 1;
  const total =
    rate?.labourRate != null ? rate.machineRate + rate.labourRate * operators : null;
  const ratedOn = dayLabel(rate?.computedAt);

  return (
    <Dialog
      open={machineId != null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        className="max-w-3xl max-h-[90vh] overflow-y-auto"
        data-testid="rate-basis"
      >
        <DialogHeader>
          <DialogTitle>How this rate is worked out</DialogTitle>
          <DialogDescription>
            {basis?.machine.name ?? machineName ?? 'Machine'}
            {basis?.region ? (
              <>
                {' '}
                · <span className="font-medium text-foreground">
                  {basis.region.name}
                </span>{' '}
                · {basis.region.cluster}
              </>
            ) : null}
          </DialogDescription>
        </DialogHeader>

        {isLoading && (
          <p className="text-sm text-muted-foreground">Loading the figures…</p>
        )}
        {isError && (
          <p className="text-sm text-destructive">
            The figures behind this rate could not be loaded. Close and try again.
          </p>
        )}
        {basis && !basis.rated && (
          <p className="text-sm text-muted-foreground">
            This machine is not rated by region: it has no Indian price and running power
            on file for its class, or it is a machine of your own. Its rate is the one
            stored for it, as entered.
          </p>
        )}

        {basis?.rated && rate && (
          <div className="space-y-5 text-sm">
            <dl className="grid grid-cols-3 gap-3 rounded-md border bg-muted/40 px-3 py-2">
              <div>
                <dt className="text-[11px] text-muted-foreground">Machine (MHR) / hr</dt>
                <dd className="text-base font-semibold text-primary tabular-nums">
                  {formatRate(rate.machineRate, code)}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-muted-foreground">Operator (LHR) / hr</dt>
                <dd className="text-base font-semibold text-green-600 tabular-nums">
                  {formatRate(rate.labourRate, code)}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-muted-foreground">
                  {operators === 1 ? 'Together' : `With ${String(operators)} operators`} /
                  hr
                </dt>
                <dd className="text-base font-semibold tabular-nums">
                  {formatRate(total, code)}
                </dd>
              </div>
            </dl>

            <section>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">
                Machine price in {basis.region?.name}
              </h3>
              <p>
                <span className="font-semibold tabular-nums">
                  {formatPrice(rate.machinePrice, code)}
                </span>
              </p>
              <p className="text-xs text-muted-foreground">{priceWorking(basis)}.</p>
            </section>

            <section>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">
                Machine hour rate
              </h3>
              <table className="w-full text-xs">
                <tbody>
                  {lines.map((line) => {
                    const sum = line.key === 'direct' || line.key === 'machine';
                    return (
                      <tr
                        key={line.key}
                        className={
                          sum
                            ? 'border-t font-semibold'
                            : 'border-t border-dashed border-muted-foreground/20'
                        }
                      >
                        <td className="py-1.5 pr-3 align-top whitespace-nowrap w-[150px]">
                          {line.label}
                        </td>
                        <td className="py-1.5 pr-3 align-top text-muted-foreground font-normal">
                          {line.working}
                        </td>
                        <td className="py-1.5 align-top text-right tabular-nums whitespace-nowrap">
                          {formatRate(line.amount, code)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>

            <section>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">
                Operator
              </h3>
              {labour ? (
                <table className="w-full text-xs">
                  <tbody>
                    <tr className="border-t font-semibold">
                      <td className="py-1.5 pr-3 align-top whitespace-nowrap w-[150px]">
                        {labour.label}
                      </td>
                      <td className="py-1.5 pr-3 align-top text-muted-foreground font-normal">
                        {labour.working}
                      </td>
                      <td className="py-1.5 align-top text-right tabular-nums whitespace-nowrap">
                        {formatRate(labour.amount, code)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              ) : (
                <p className="text-xs text-muted-foreground">
                  The region has no labour rate for this machine&apos;s wage grade: the
                  machine keeps the labour rate stored for it.
                </p>
              )}
            </section>

            {check && basis.market && (
              <section>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">
                  Check against the market
                </h3>
                <p className="text-xs">
                  Machine and operator together are {formatRate(check.total, code)} an
                  hour; with the {String(basis.market.marginPct)}% a job shop&apos;s price
                  carries, {formatRate(check.withMargin, code)}. Job shops ask{' '}
                  {formatRate(basis.market.rateLow, code)} to{' '}
                  {formatRate(basis.market.rateHigh, code)} for an hour of this class
                  (typically {formatRate(basis.market.rateTypical, code)}):{' '}
                  <span
                    className={
                      check.verdict === 'within'
                        ? 'font-medium text-green-600'
                        : 'font-medium text-amber-600'
                    }
                  >
                    {VERDICT[check.verdict]}
                  </span>
                  .
                </p>
              </section>
            )}

            <section>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">
                Where the figures come from
              </h3>
              <ul className="space-y-2">
                {sources.map((s) => (
                  <li key={s.label} className="text-xs">
                    <p>
                      <span className="font-medium">{s.label}:</span>{' '}
                      <span className="tabular-nums">{s.value}</span>
                      {s.asOf ? (
                        <span className="text-muted-foreground">
                          {' '}
                          · as of {dayLabel(s.asOf)}
                        </span>
                      ) : null}
                    </p>
                    {(s.how ?? s.source) && (
                      <p className="text-muted-foreground">
                        {s.how ? `${s.how}. ` : ''}
                        {s.source}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </section>

            <p className="text-[11px] text-muted-foreground border-t pt-2">
              {basis.region?.isDefault
                ? `Part costing reads these rates. They are stored in US dollars${rate.localPerUsd ? ` at ${formatRate(rate.localPerUsd, code)} a dollar` : ''}.`
                : "Part costing reads the default region's rates unless a part names this region."}
              {ratedOn ? ` Worked out on ${ratedOn}.` : ''}
            </p>
          </div>
        )}

        <div className="flex justify-end pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
