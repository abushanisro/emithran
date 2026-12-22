import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const project = vi.hoisted(() => ({ state: { data: undefined, isLoading: true } }));

vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'p1' }),
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    prefetch: vi.fn(),
  }),
  usePathname: () => '/projects/p1/reports',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/api/hooks/useProjects', () => ({ useProject: () => project.state }));
vi.mock('@/lib/api/hooks/useBOM', () => ({ useBOMs: () => ({ data: [] }) }));
vi.mock('@/lib/api/hooks/useProjectReports', () => {
  const mutation = () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false });
  return {
    useBalloonDiagrams: () => ({ data: [], refetch: vi.fn() }),
    useInspectionReport: () => ({ data: undefined, isLoading: true }),
    useCompleteReport: () => ({ data: undefined, isLoading: true }),
    useCreateBalloonDiagram: mutation,
    useAddAnnotation: mutation,
    useUpdateAnnotation: mutation,
    useDeleteAnnotation: mutation,
  };
});

const { default: ProjectReportPage } =
  await import('@/app/(dashboard)/projects/[id]/reports/page');
const render = () => renderToStaticMarkup(createElement(ProjectReportPage));

describe('Project Reports page', () => {
  beforeEach(() => {
    project.state = { data: undefined, isLoading: true };
  });

  it('shows a loading skeleton, not "Project Not Found", while the project loads', () => {
    const html = render();
    expect(html).toContain('Loading project');
    expect(html).not.toContain('Project Not Found');
  });

  it('says "Project Not Found" once the project is known not to be there', () => {
    project.state = { data: undefined, isLoading: false };
    expect(render()).toContain('Project Not Found');
  });

  it('shows the report for a project it found', () => {
    project.state = { data: { id: 'p1', name: 'Pump housing' }, isLoading: false };
    const html = render();
    expect(html).toContain('Pump housing');
    expect(html).not.toContain('Project Not Found');
  });
});
