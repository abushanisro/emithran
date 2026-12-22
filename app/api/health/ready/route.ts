import { healthAnswer } from '@/lib/server/health-probe';

export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  return healthAnswer('ready');
}
