'use client';

import { useParams, useSearchParams, useRouter } from 'next/navigation';
import { WorkflowNavigation } from '@/components/features/workflow/WorkflowNavigation';
import { SupplierNominationsDashboard } from '@/components/features/supplier-nominations/SupplierNominationsDashboard';
import { SupplierNominationPage } from '@/components/features/supplier-nominations/SupplierNominationPage';
import { DetailedEvaluationView } from '@/components/features/supplier-nominations/DetailedEvaluationView';
import { useSupplierNomination } from '@/lib/api/hooks/useSupplierNominations';

export default function SupplierNominationMainPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const router = useRouter();
  const projectId = params.id as string;

  const currentView = (searchParams.get('view') || 'dashboard') as
    'dashboard' | 'nomination' | 'evaluation';
  const selectedNominationId = searchParams.get('nominationId');
  const selectedEvaluationId = searchParams.get('evaluationId');

  const shouldFetchNomination =
    (currentView === 'nomination' || currentView === 'evaluation') &&
    selectedNominationId;
  const { data: nomination } = useSupplierNomination(
    shouldFetchNomination ? selectedNominationId : '',
  );

  const handleSelectNomination = (id: string) => {
    router.push(
      `/projects/${projectId}/supplier-nomination?view=nomination&nominationId=${id}`,
    );
  };

  const handleSelectEvaluation = (evaluationId: string) => {
    router.push(
      `/projects/${projectId}/supplier-nomination?view=evaluation&nominationId=${selectedNominationId}&evaluationId=${evaluationId}`,
    );
  };

  const handleBackToDashboard = () => {
    router.push(`/projects/${projectId}/supplier-nomination`);
  };

  const handleBackToNomination = () => {
    router.push(
      `/projects/${projectId}/supplier-nomination?view=nomination&nominationId=${selectedNominationId}`,
    );
  };

  if (currentView === 'evaluation' && selectedEvaluationId && nomination) {
    const evaluation = nomination.vendorEvaluations.find(
      (e) => e.id === selectedEvaluationId,
    );
    if (evaluation) {
      const vendor = {
        id: evaluation.vendorId,
        name: evaluation.vendorName,
      };

      return (
        <DetailedEvaluationView
          evaluation={evaluation}
          vendor={vendor}
          criteria={nomination.criteria}
          nominationId={selectedNominationId!}
          onBack={handleBackToNomination}
        />
      );
    }
  }

  if (currentView === 'nomination' && selectedNominationId) {
    return (
      <SupplierNominationPage
        nominationId={selectedNominationId}
        projectId={projectId}
        onBack={handleBackToDashboard}
        onSelectEvaluation={handleSelectEvaluation}
      />
    );
  }

  const selectedBomId = searchParams.get('bomId');

  return (
    <div className="space-y-6">
      <SupplierNominationsDashboard
        projectId={projectId}
        {...(selectedBomId ? { selectedBomId } : {})}
        onSelectNomination={handleSelectNomination}
      />

      <WorkflowNavigation currentModuleId="supplier-nomination" projectId={projectId} />
    </div>
  );
}
