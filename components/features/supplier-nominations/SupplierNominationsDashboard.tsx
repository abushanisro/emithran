'use client';

import { useRouter } from 'next/navigation';
import React, { useState, useMemo } from 'react';

import { ProjectNav } from '@/components/features/projects/ProjectNav';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { EmptyState } from '@/components/ui/empty-state';
import {
  Plus,
  Search,
  Users,
  Award,
  Edit2,
  Trash2,
  ArrowLeft,
  Package,
  Layers,
  CheckCircle2,
  ArrowUpRight,
  MoreVertical,
} from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { TableSkeleton } from '@/components/ui/loading-skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useBOMs } from '@/lib/api/hooks/useBOM';
import {
  useSupplierNominations,
  useDeleteSupplierNomination,
} from '@/lib/api/hooks/useSupplierNominations';
import {
  getStatusColor,
  getStatusText,
  getNominationTypeLabel,
  NominationType,
  NominationStatus,
  type SupplierNominationSummary,
} from '@/lib/api/supplier-nominations';

import { CreateNominationDialog } from './CreateNominationDialog';
import { EditNominationDialog } from './EditNominationDialog';
import { toneClasses } from './tone';

interface SupplierNominationsDashboardProps {
  projectId: string;
  evaluationGroupId?: string;
  selectedBomId?: string;
  onSelectNomination?: (nominationId: string) => void;
}

export function SupplierNominationsDashboard({
  projectId,
  evaluationGroupId,
  selectedBomId,
  onSelectNomination,
}: SupplierNominationsDashboardProps) {
  const router = useRouter();
  const [searchTerm, setSearchTerm] = useState('');
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [selectedType, setSelectedType] = useState<NominationType | 'all'>('all');
  const [editingNomination, setEditingNomination] =
    useState<SupplierNominationSummary | null>(null);

  const { data: rawNominations = [], isLoading } = useSupplierNominations(projectId) as {
    data: SupplierNominationSummary[];
    isLoading: boolean;
  };
  const deleteNominationMutation = useDeleteSupplierNomination();

  const { data: bomsData } = useBOMs({ projectId });
  const boms = bomsData?.boms || [];

  const nominations = useMemo(() => {
    const seen = new Set();
    return rawNominations.filter((nomination: SupplierNominationSummary) => {
      if (seen.has(nomination.id)) {
        return false;
      }
      seen.add(nomination.id);
      return true;
    });
  }, [rawNominations]);

  const filteredNominations = useMemo(() => {
    return nominations.filter((nomination: SupplierNominationSummary) => {
      const matchesSearch = nomination.nominationName
        ?.toLowerCase()
        .includes(searchTerm.toLowerCase());
      const matchesType =
        selectedType === 'all' || nomination.nominationType === selectedType;
      return matchesSearch && matchesType;
    });
  }, [nominations, searchTerm, selectedType]);

  const stats = useMemo(() => {
    const total = nominations.length;
    const completed = nominations.filter(
      (n) =>
        n.status === NominationStatus.COMPLETED || n.status === NominationStatus.APPROVED,
    ).length;
    const inProgress = nominations.filter(
      (n) => n.status === NominationStatus.IN_PROGRESS,
    ).length;
    const totalVendors = nominations.reduce(
      (sum: number, n: SupplierNominationSummary) => sum + (n.vendorCount || 0),
      0,
    );
    const totalBomParts = nominations.reduce(
      (sum: number, n: SupplierNominationSummary) => sum + (n.bomPartsCount || 0),
      0,
    );
    return { total, completed, inProgress, totalVendors, totalBomParts };
  }, [nominations]);

  const handleCreateSuccess = (nominationId: string) => {
    onSelectNomination?.(nominationId);
  };

  const handleDeleteNomination = (
    nomination: SupplierNominationSummary,
    e: React.MouseEvent,
  ) => {
    e.stopPropagation();
    if (
      confirm(
        `Are you sure you want to delete "${nomination.nominationName}"? This action cannot be undone.`,
      )
    ) {
      deleteNominationMutation.mutate(nomination.id);
    }
  };

  const handleEditNomination = (
    nomination: SupplierNominationSummary,
    e: React.MouseEvent,
  ) => {
    e.stopPropagation();
    setEditingNomination(nomination);
  };

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Card className="overflow-hidden rounded-xl shadow-sm">
          <CardContent className="p-6">
            <TableSkeleton rows={4} columns={6} label="Loading nominations…" />
          </CardContent>
        </Card>
      </div>
    );
  }

  const kpis = [
    {
      label: 'Total Nominations',
      icon: Layers,
      value: stats.total,
      hint: stats.inProgress > 0 ? `${stats.inProgress} active` : undefined,
    },
    {
      label: 'Vendors Nominated',
      icon: Users,
      value: stats.totalVendors,
      hint: 'suppliers',
    },
    {
      label: 'Completed / Approved',
      icon: CheckCircle2,
      value: stats.completed,
      hint: 'groups',
    },
    {
      label: 'BOM Parts Nominated',
      icon: Package,
      value: stats.totalBomParts,
      hint: 'parts',
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <Button
          variant="outline"
          size="icon"
          className="mt-0.5 h-8 w-8 shrink-0"
          aria-label="Back to project"
          onClick={() => router.push(`/projects/${projectId}`)}
        >
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="min-w-0 flex-1">
          <PageHeader
            title="Supplier Nomination"
            description="Evaluate and nominate suppliers, track BOM part allocations and finalise vendor awards"
          >
            <Button onClick={() => setCreateDialogOpen(true)} className="gap-2">
              <Plus className="h-4 w-4" />
              Create Nomination
            </Button>
          </PageHeader>
        </div>
      </div>

      <ProjectNav projectId={projectId} />

      {selectedBomId && (
        <div className="flex items-center justify-between gap-3 rounded-md border border-primary/30 bg-primary/5 p-3">
          <div className="flex items-center gap-3">
            <Package className="h-4 w-4 text-primary" aria-hidden="true" />
            <div>
              <h4 className="text-sm font-medium text-foreground">
                BOM Selected:{' '}
                {boms.find((b) => b.id === selectedBomId)?.name || 'Unknown BOM'}
              </h4>
              <p className="text-xs text-muted-foreground">
                Ready for part-wise nominations
              </p>
            </div>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              window.location.href = window.location.pathname;
            }}
            className="text-xs text-muted-foreground hover:text-foreground"
          >
            Clear Selection
          </Button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {kpis.map(({ label, icon: Icon, value, hint }) => (
          <Card key={label}>
            <CardContent className="flex items-center justify-between gap-3 p-4">
              <div className="min-w-0">
                <p className="text-xs font-medium text-muted-foreground">{label}</p>
                <p className="mt-1 flex items-baseline gap-2">
                  <span className="text-2xl font-semibold tabular-nums tracking-tight">
                    {value}
                  </span>
                  {hint && (
                    <span
                      className={`text-xs ${label === 'Total Nominations' ? 'font-medium text-warning' : 'text-muted-foreground'}`}
                    >
                      {hint}
                    </span>
                  )}
                </p>
              </div>
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                <Icon className="h-4 w-4" aria-hidden="true" />
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative w-full sm:max-w-sm">
          <Search
            className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            aria-label="Search nominations"
            placeholder="Search nominations by name or scope..."
            value={searchTerm}
            onChange={(e) => {
              setSearchTerm(e.target.value);
            }}
            className="h-9 pl-9"
          />
        </div>

        <div
          role="group"
          aria-label="Filter by category"
          className="flex items-center gap-1 overflow-x-auto rounded-md border bg-muted/40 p-0.5"
        >
          {(
            [
              'all',
              NominationType.OEM,
              NominationType.MANUFACTURER,
              NominationType.HYBRID,
            ] as const
          ).map((type) => {
            const isActive = selectedType === type;
            const label =
              type === 'all'
                ? 'All Groups'
                : getNominationTypeLabel(type as NominationType);
            return (
              <button
                key={type}
                type="button"
                onClick={() => {
                  setSelectedType(type);
                }}
                aria-pressed={isActive}
                className={`whitespace-nowrap rounded px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  isActive
                    ? 'bg-background text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {filteredNominations.length === 0 ? (
        <Card>
          <CardContent>
            <EmptyState
              icon={Award}
              title={
                searchTerm || selectedType !== 'all'
                  ? 'No matching supplier nominations'
                  : 'No supplier nominations yet'
              }
              description={
                searchTerm || selectedType !== 'all'
                  ? 'Try adjusting your search query or category filter.'
                  : 'Create your first nomination group to evaluate and allocate suppliers to BOM parts.'
              }
            >
              {!searchTerm && selectedType === 'all' && (
                <Button onClick={() => setCreateDialogOpen(true)} className="gap-2">
                  <Plus className="h-4 w-4" />
                  Create First Nomination
                </Button>
              )}
            </EmptyState>
          </CardContent>
        </Card>
      ) : (
        <Card className="overflow-hidden rounded-xl shadow-sm">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 border-b px-6 py-4">
            <CardTitle className="text-lg font-semibold">All Nominations</CardTitle>
            <span className="text-sm text-muted-foreground tabular-nums">
              {filteredNominations.length}
            </span>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableHead className="min-w-64 pl-6">Nomination</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead data-numeric>Vendors</TableHead>
                  <TableHead data-numeric>BOM Parts</TableHead>
                  <TableHead className="min-w-44">Allocation Progress</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead className="pr-6 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredNominations.map((nomination) => (
                  <OEMNominationRow
                    key={nomination.id}
                    nomination={nomination}
                    onClick={() => onSelectNomination?.(nomination.id)}
                    onEdit={(n) =>
                      handleEditNomination(n, { stopPropagation: () => {} } as any)
                    }
                    onDelete={(n) =>
                      handleDeleteNomination(n, { stopPropagation: () => {} } as any)
                    }
                  />
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <CreateNominationDialog
        open={createDialogOpen}
        onOpenChange={setCreateDialogOpen}
        projectId={projectId}
        onSuccess={handleCreateSuccess}
        {...(evaluationGroupId !== undefined ? { evaluationGroupId } : {})}
      />

      <EditNominationDialog
        nomination={editingNomination}
        onClose={() => setEditingNomination(null)}
      />
    </div>
  );
}

interface OEMNominationRowProps {
  nomination: SupplierNominationSummary;
  onClick: () => void;
  onEdit: (nomination: SupplierNominationSummary) => void;
  onDelete: (nomination: SupplierNominationSummary) => void;
}

function OEMNominationRow({
  nomination,
  onClick,
  onEdit,
  onDelete,
}: OEMNominationRowProps) {
  const statusText = getStatusText(nomination.status);
  const typeLabel = getNominationTypeLabel(nomination.nominationType);

  const completion = Math.min(100, Math.max(0, nomination.completionPercentage || 0));

  return (
    <TableRow className="group cursor-pointer" onClick={onClick}>
      <TableCell className="max-w-96 py-3 pl-6">
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded bg-gradient-to-br from-muted/70 to-muted/20 text-primary">
            <Award className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="truncate font-semibold text-foreground group-hover:text-primary">
              {nomination.nominationName || 'Unnamed Nomination Group'}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <Badge variant="secondary" className="text-[11px] font-medium">
                {typeLabel}
              </Badge>
              {(nomination.bomPartsCount ?? 0) > 0 && (
                <Badge
                  variant="outline"
                  className="border-primary/40 bg-primary/5 text-[11px] text-primary"
                >
                  BOM-Based
                </Badge>
              )}
            </div>
          </div>
        </div>
      </TableCell>
      <TableCell>
        <span
          className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium ${toneClasses(getStatusColor(nomination.status))}`}
        >
          <span className="h-1.5 w-1.5 rounded-full bg-current" />
          {statusText}
        </span>
      </TableCell>
      <TableCell data-numeric>{nomination.vendorCount || 0}</TableCell>
      <TableCell data-numeric>{nomination.bomPartsCount || 0}</TableCell>
      <TableCell>
        <div className="flex items-center gap-2">
          <div
            className="h-1.5 w-28 overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-label="Allocation Progress"
            aria-valuenow={completion}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div
              className="h-1.5 rounded-full bg-primary transition-all duration-500"
              style={{ width: `${completion}%` }}
            />
          </div>
          <span className="text-xs font-semibold tabular-nums text-foreground">
            {nomination.completionPercentage || 0}%
          </span>
        </div>
      </TableCell>
      <TableCell className="whitespace-nowrap text-muted-foreground">
        {new Date(nomination.createdAt).toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        })}
      </TableCell>
      <TableCell
        className="pr-6 text-right"
        onClick={(e) => {
          e.stopPropagation();
        }}
      >
        <div className="flex items-center justify-end gap-2">
          <Button
            size="sm"
            variant="outline"
            className="h-8 gap-1 whitespace-nowrap text-xs"
            onClick={onClick}
          >
            Open Nomination
            <ArrowUpRight className="h-3.5 w-3.5" />
          </Button>
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon"
                variant="outline"
                className="h-8 w-8 text-muted-foreground"
                aria-label="Nomination actions"
              >
                <MoreVertical className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={onClick}>
                <ArrowUpRight className="mr-2 h-4 w-4" />
                Open Nomination
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => {
                  onEdit(nomination);
                }}
              >
                <Edit2 className="mr-2 h-4 w-4" />
                Edit nomination
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-destructive focus:text-destructive"
                onSelect={() => {
                  onDelete(nomination);
                }}
              >
                <Trash2 className="mr-2 h-4 w-4" />
                Delete nomination
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </TableCell>
    </TableRow>
  );
}
