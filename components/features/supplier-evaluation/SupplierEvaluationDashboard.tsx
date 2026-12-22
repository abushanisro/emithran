'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useState, useMemo } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Package,
  Search,
  Plus,
  Edit,
  Trash2,
  Loader2,
  Award,
  Factory,
  Layers,
  ArrowUpRight,
  Wrench,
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
import { useVendors } from '@/lib/api/hooks/useVendors';

import { EditSupplierEvaluationDialog } from './EditSupplierEvaluationDialog';

interface SupplierEvaluationDashboardProps {
  projectId: string;
  evaluationGroups: any[];
  isLoading?: boolean;
  onNewEvaluation: () => void;
  onSelectEvaluationGroup: (groupId: string) => void;
}

export function SupplierEvaluationDashboard({
  evaluationGroups,
  isLoading = false,
  onNewEvaluation,
  onSelectEvaluationGroup,
}: SupplierEvaluationDashboardProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'active' | 'completed' | 'draft'
  >('all');
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [groupToEdit, setGroupToEdit] = useState<any>(null);

  const vendorsQuery = useMemo(() => ({ status: 'active' as const, limit: 1000 }), []);
  const { data: vendorsData } = useVendors(vendorsQuery);

  const vendors = vendorsData?.vendors || [];
  const totalVendorsInDb = vendorsData?.total || vendors.length;

  const filteredGroups = useMemo(() => {
    return (evaluationGroups || []).filter((group) => {
      const matchesSearch =
        group.name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
        group.description?.toLowerCase().includes(searchTerm.toLowerCase());
      const groupStatus = (group.status || 'draft').toLowerCase();
      const matchesStatus = statusFilter === 'all' || groupStatus === statusFilter;
      return matchesSearch && matchesStatus;
    });
  }, [evaluationGroups, searchTerm, statusFilter]);

  const totalParts = useMemo(
    () =>
      (evaluationGroups || []).reduce(
        (acc, group) => acc + (group.bomItemsCount || group.bomItems?.length || 0),
        0,
      ),
    [evaluationGroups],
  );

  const totalProcesses = useMemo(
    () =>
      (evaluationGroups || []).reduce(
        (acc, group) => acc + (group.processesCount || group.processes?.length || 0),
        0,
      ),
    [evaluationGroups],
  );

  const activeProgramsCount = useMemo(
    () =>
      (evaluationGroups || []).filter((g) => (g.status || 'draft') === 'active').length,
    [evaluationGroups],
  );

  const kpis = [
    {
      label: 'Evaluation Programs',
      icon: Layers,
      value: (evaluationGroups || []).length,
      hint: activeProgramsCount > 0 ? `${activeProgramsCount} active` : undefined,
    },
    {
      label: 'BOM Parts Under Audit',
      icon: Package,
      value: Number(totalParts),
      hint: 'parts',
    },
    {
      label: 'OEM Vendor Network',
      icon: Factory,
      value: totalVendorsInDb,
      hint: 'suppliers',
    },
    {
      label: 'Process Routes',
      icon: Wrench,
      value: Number(totalProcesses),
      hint: 'mapped',
    },
  ];

  return (
    <div className="space-y-6">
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
                      className={`text-xs ${label === 'Evaluation Programs' ? 'font-medium text-success' : 'text-muted-foreground'}`}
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
            aria-label="Search evaluation programs"
            placeholder="Search programs by name or scope..."
            value={searchTerm}
            onChange={(e) => {
              setSearchTerm(e.target.value);
            }}
            className="h-9 pl-9"
          />
        </div>

        <div
          role="group"
          aria-label="Filter by status"
          className="flex items-center gap-1 overflow-x-auto rounded-md border bg-muted/40 p-0.5"
        >
          {(['all', 'active', 'completed', 'draft'] as const).map((status) => {
            const isActive = statusFilter === status;
            return (
              <button
                key={status}
                type="button"
                onClick={() => {
                  setStatusFilter(status);
                }}
                aria-pressed={isActive}
                className={`rounded px-3 py-1 text-xs font-medium capitalize transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  isActive
                    ? 'bg-background text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {status}
              </button>
            );
          })}
        </div>

        <Button onClick={onNewEvaluation} className="gap-2 sm:ml-auto">
          <Plus className="h-4 w-4" />
          New Evaluation Program
        </Button>
      </div>

      {isLoading ? (
        <Card className="overflow-hidden rounded-xl shadow-sm">
          <CardContent className="p-6">
            <TableSkeleton rows={4} columns={6} label="Loading evaluation programs…" />
          </CardContent>
        </Card>
      ) : filteredGroups.length === 0 ? (
        <Card>
          <CardContent className="mx-auto max-w-md space-y-4 py-14 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <Award className="h-6 w-6" />
            </div>
            <div className="space-y-1">
              <h3 className="text-base font-semibold text-foreground">
                {searchTerm || statusFilter !== 'all'
                  ? 'No matching evaluation programs'
                  : 'No supplier evaluation programs yet'}
              </h3>
              <p className="text-sm text-muted-foreground">
                {searchTerm || statusFilter !== 'all'
                  ? 'Try adjusting your search query or filter criteria.'
                  : 'Start evaluating suppliers by selecting BOM parts, mapping processes, and benchmarking OEM target prices.'}
              </p>
            </div>
            {!searchTerm && statusFilter === 'all' && (
              <Button onClick={onNewEvaluation} className="gap-2">
                <Plus className="h-4 w-4" />
                Create First Evaluation Program
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <Card className="overflow-hidden rounded-xl shadow-sm">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 border-b px-6 py-4">
            <CardTitle className="text-lg font-semibold">
              All Evaluation Programs
            </CardTitle>
            <span className="text-sm text-muted-foreground tabular-nums">
              {filteredGroups.length}
            </span>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableHead className="min-w-64 pl-6">Program</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead data-numeric>BOM Parts</TableHead>
                  <TableHead data-numeric>Processes</TableHead>
                  <TableHead className="min-w-48">OEM Qualification Stage</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead className="pr-6 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredGroups.map((group) => (
                  <OEMEvaluationRow
                    key={group.id}
                    group={group}
                    onClick={() => {
                      onSelectEvaluationGroup(group.id);
                    }}
                    onEdit={(g) => {
                      setGroupToEdit(g);
                      setEditDialogOpen(true);
                    }}
                  />
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <EditSupplierEvaluationDialog
        open={editDialogOpen}
        onOpenChange={setEditDialogOpen}
        group={groupToEdit}
        onSuccess={() => {
          setGroupToEdit(null);
        }}
      />
    </div>
  );
}

interface OEMEvaluationRowProps {
  group: any;
  onClick: () => void;
  onEdit: (group: any) => void;
}

function OEMEvaluationRow({ group, onClick, onEdit }: OEMEvaluationRowProps) {
  const partsCount = group.bomItemsCount || group.bomItems?.length || 0;
  const processesCount = group.processesCount || group.processes?.length || 0;
  const [deletingGroup, setDeletingGroup] = useState(false);
  const queryClient = useQueryClient();

  const status = (group.status || 'draft') as
    'draft' | 'active' | 'completed' | 'archived';

  const statusBadgeConfigs: Record<
    'draft' | 'active' | 'completed' | 'archived',
    { label: string; className: string; dotColor: string }
  > = {
    active: {
      label: 'Active Audit',
      className: 'bg-success/10 text-success border-success/20',
      dotColor: 'bg-success',
    },
    completed: {
      label: 'Qualified / Complete',
      className: 'bg-primary/10 text-primary border-primary/20',
      dotColor: 'bg-primary',
    },
    draft: {
      label: 'Draft Program',
      className: 'bg-warning/10 text-warning border-warning/20',
      dotColor: 'bg-warning',
    },
    archived: {
      label: 'Archived',
      className: 'bg-muted text-muted-foreground border-border',
      dotColor: 'bg-muted-foreground/30',
    },
  };

  const currentStatusConfig = statusBadgeConfigs[status];

  const funnelStage = useMemo(() => {
    if (status === 'completed') return 4;
    if (processesCount > 0 && partsCount > 0) return 3;
    if (partsCount > 0) return 2;
    return 1;
  }, [status, partsCount, processesCount]);

  const handleDeleteGroup = async () => {
    setDeletingGroup(true);
    try {
      const { validateSupplierEvaluationGroupDeletion, deleteSupplierEvaluationGroup } =
        await import('@/lib/api/supplier-evaluation-groups');

      let validation: any = null;
      let confirmMessage = `Are you sure you want to delete OEM Evaluation Program "${group.name || 'Unnamed Program'}"?\n\nThis action cannot be undone.`;

      try {
        validation = await validateSupplierEvaluationGroupDeletion(group.id);
        if (validation && typeof validation.canDelete !== 'undefined') {
          if (!validation.canDelete) {
            const blockersMessage = (validation.blockers || []).join(', ');
            toast.error('Cannot delete evaluation program: ' + blockersMessage);
            setDeletingGroup(false);
            return;
          }
          if (validation.warnings && validation.warnings.length > 0) {
            confirmMessage +=
              '\n\nWarnings:\n' +
              validation.warnings.map((w: string) => `• ${w}`).join('\n');
          }
        }
      } catch {
        // Fallback to confirm
      }

      const confirmed = window.confirm(confirmMessage);
      if (!confirmed) {
        setDeletingGroup(false);
        return;
      }

      await deleteSupplierEvaluationGroup(group.id);
      await queryClient.invalidateQueries({ queryKey: ['supplier-evaluation-groups'] });
      toast.success('Evaluation program removed');
    } catch (error) {
      console.error('Failed to delete group:', error);
      toast.error('Failed to remove evaluation program.');
    } finally {
      setDeletingGroup(false);
    }
  };

  return (
    <TableRow className="group cursor-pointer" onClick={onClick}>
      <TableCell className="max-w-96 py-3 pl-6">
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded bg-gradient-to-br from-muted/70 to-muted/20 text-primary">
            <Layers className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="truncate font-semibold text-foreground group-hover:text-primary">
              {group.name || 'Unnamed Evaluation Program'}
            </p>
            {group.description ? (
              <p className="line-clamp-1 text-sm text-muted-foreground">
                {group.description}
              </p>
            ) : (
              <p className="text-xs italic text-muted-foreground/60">
                No program audit notes specified.
              </p>
            )}
          </div>
        </div>
      </TableCell>
      <TableCell>
        <span
          className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium ${currentStatusConfig.className}`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${currentStatusConfig.dotColor}`} />
          {currentStatusConfig.label}
        </span>
      </TableCell>
      <TableCell data-numeric>{partsCount}</TableCell>
      <TableCell data-numeric>{processesCount}</TableCell>
      <TableCell>
        <div className="space-y-1.5">
          <span className="block whitespace-nowrap text-xs font-medium text-foreground">
            {funnelStage === 1 && '1. Scope Defined'}
            {funnelStage === 2 && '2. Parts Selected'}
            {funnelStage === 3 && '3. Process Matching'}
            {funnelStage === 4 && '4. RFQ / Award Ready'}
          </span>
          <div className="grid w-40 grid-cols-4 gap-1" aria-hidden="true">
            {[1, 2, 3, 4].map((step) => (
              <div
                key={step}
                className={`h-1.5 rounded-full ${step <= funnelStage ? 'bg-primary' : 'bg-muted'}`}
              />
            ))}
          </div>
        </div>
      </TableCell>
      <TableCell className="whitespace-nowrap text-muted-foreground">
        {new Date(group.createdAt).toLocaleDateString(undefined, {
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
            Open Evaluation
            <ArrowUpRight className="h-3.5 w-3.5" />
          </Button>
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon"
                variant="outline"
                className="h-8 w-8 text-muted-foreground"
                aria-label="Program actions"
                disabled={deletingGroup}
              >
                {deletingGroup ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <MoreVertical className="h-4 w-4" />
                )}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={onClick}>
                <ArrowUpRight className="mr-2 h-4 w-4" />
                Open Evaluation
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => {
                  onEdit(group);
                }}
              >
                <Edit className="mr-2 h-4 w-4" />
                Edit program
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-destructive focus:text-destructive"
                onSelect={() => {
                  void handleDeleteGroup();
                }}
              >
                <Trash2 className="mr-2 h-4 w-4" />
                Delete program
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </TableCell>
    </TableRow>
  );
}
