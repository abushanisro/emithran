'use client';

import { useParams, useRouter } from 'next/navigation';
import { useState, useCallback } from 'react';

import { ProjectNav } from '@/components/features/projects/ProjectNav';
import {
  NewEvaluationDialog,
  SupplierEvaluationDashboard,
  EvaluationGroupView,
} from '@/components/features/supplier-evaluation';
import { WorkflowNavigation } from '@/components/features/workflow/WorkflowNavigation';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { ArrowLeft } from '@/components/ui/icons';
import { TableSkeleton } from '@/components/ui/loading-skeleton';
import {
  useSupplierEvaluationGroups,
  useSupplierEvaluationGroup,
} from '@/lib/api/hooks/useSupplierEvaluationGroups';

export default function SupplierEvaluationPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const projectId = params?.id || '';

  const [currentView, setCurrentView] = useState<'dashboard' | 'evaluation' | 'legacy'>(
    'dashboard',
  );
  const [selectedEvaluationGroupId, setSelectedEvaluationGroupId] = useState<
    string | null
  >(null);
  const [newEvaluationDialogOpen, setNewEvaluationDialogOpen] = useState(false);

  const { data: evaluationGroupsData, isLoading: isLoadingGroups } =
    useSupplierEvaluationGroups(projectId);
  const evaluationGroups = evaluationGroupsData || [];

  const { data: selectedEvaluationGroupData, isLoading: isLoadingEvaluationGroup } =
    useSupplierEvaluationGroup(
      currentView === 'evaluation' ? selectedEvaluationGroupId || undefined : undefined,
    );

  const handleSelectEvaluationGroup = useCallback((groupId: string) => {
    setSelectedEvaluationGroupId(groupId);
    setCurrentView('evaluation');
  }, []);

  const handleBackToDashboard = useCallback(() => {
    setCurrentView('dashboard');
    setSelectedEvaluationGroupId(null);
  }, []);

  const handleNewEvaluation = useCallback(() => {
    setNewEvaluationDialogOpen(true);
  }, []);

  const handleEvaluationSuccess = useCallback(() => {
    setNewEvaluationDialogOpen(false);
    setCurrentView('dashboard');
  }, []);

  const handleViewFile = useCallback((part: any, fileType: '2d' | '3d') => {
    const filePath = fileType === '2d' ? part.file2dPath : part.file3dPath;
    if (filePath) {
      window.open(filePath, '_blank');
    }
  }, []);

  if (currentView === 'evaluation' && selectedEvaluationGroupId) {
    const selectedEvaluationGroup = evaluationGroups.find(
      (group) => group.id === selectedEvaluationGroupId,
    );

    if (isLoadingEvaluationGroup) {
      return (
        <div className="space-y-6">
          <div className="flex items-start gap-3">
            <Button
              variant="outline"
              size="icon"
              className="mt-0.5 h-8 w-8 shrink-0"
              aria-label="Back to evaluations"
              onClick={() => setCurrentView('dashboard')}
            >
              <ArrowLeft className="h-4 w-4" />
            </Button>
            <div className="min-w-0 flex-1">
              <PageHeader
                title="Loading Evaluation Group..."
                description="Fetching BOM parts and evaluation data"
              />
            </div>
          </div>
          <TableSkeleton rows={5} columns={4} label="Loading evaluation group…" />
        </div>
      );
    }

    const bomParts = (selectedEvaluationGroupData?.bomItems || []).map((item) => ({
      id: item.id,
      partNumber: item.partNumber || item.name,
      description: item.name,
      category: item.material || '',
      process: '',
      quantity: item.quantity,
    }));

    const evaluationGroupName =
      selectedEvaluationGroup?.name || selectedEvaluationGroupData?.name;

    return (
      <EvaluationGroupView
        projectId={projectId}
        {...(evaluationGroupName !== undefined ? { evaluationGroupName } : {})}
        bomParts={bomParts}
        onViewFile={handleViewFile}
        onBack={handleBackToDashboard}
      />
    );
  }

  if (currentView === 'dashboard') {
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
              title="Supplier Evaluation"
              description="Process-based supplier matching and evaluation groups"
            />
          </div>
        </div>

        <ProjectNav projectId={projectId} />

        <SupplierEvaluationDashboard
          projectId={projectId}
          evaluationGroups={evaluationGroups}
          isLoading={isLoadingGroups}
          onNewEvaluation={handleNewEvaluation}
          onSelectEvaluationGroup={handleSelectEvaluationGroup}
        />

        <NewEvaluationDialog
          open={newEvaluationDialogOpen}
          onOpenChange={setNewEvaluationDialogOpen}
          onSuccess={handleEvaluationSuccess}
        />

        <WorkflowNavigation currentModuleId="supplier-evaluation" projectId={projectId} />
      </div>
    );
  }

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
          <PageHeader title="Supplier Evaluation" description="Something went wrong" />
        </div>
      </div>
      <div className="text-center py-12">
        <p>Unknown view state. Please refresh the page.</p>
        <Button onClick={() => setCurrentView('dashboard')} className="mt-4">
          Go to Dashboard
        </Button>
      </div>
    </div>
  );
}
