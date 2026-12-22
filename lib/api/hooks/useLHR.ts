import { useQuery } from '@tanstack/react-query';

import { lhrApi } from '../lhr';

export const useLHRCount = () =>
  useQuery({
    queryKey: ['lhr', 'count'],
    queryFn: () => lhrApi.getCount(),
    retry: false,
    staleTime: 30 * 60 * 1000,
    refetchOnWindowFocus: false,
    throwOnError: false,
  });
