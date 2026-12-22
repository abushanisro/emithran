import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/lib/providers/auth';
import {
  getSupplierEvaluations,
  type SupplierEvaluationQuery,
} from '../supplier-evaluation';

const QUERY_KEY = 'supplier-evaluations';

export function useSupplierEvaluations(query?: SupplierEvaluationQuery) {
  const { user, loading: authLoading } = useAuth();

  return useQuery({
    queryKey: [QUERY_KEY, query],
    queryFn: () => getSupplierEvaluations(query),
    enabled: !authLoading && !!user,
    staleTime: 5 * 60 * 1000,
  });
}
