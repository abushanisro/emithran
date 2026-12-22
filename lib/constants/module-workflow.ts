import { disabledModuleOfPath, type OptionalModule } from '@/lib/features/modules';

export interface WorkflowModule {
  id: string;
  name: string;
  description: string;
  route: string;
  icon: string;
  status: 'completed' | 'current' | 'pending' | 'locked';
  estimatedTime?: string;
  dependencies?: string[];
}

export const WORKFLOW_MODULES: WorkflowModule[] = [
  {
    id: 'bom-module',
    name: 'BOM Module',
    description: 'BOM management and creation',
    route: '/bom?projectId=[id]',
    icon: 'Package',
    status: 'completed',
    estimatedTime: '30 min',
  },
  {
    id: 'bom',
    name: 'BOM Analysis',
    description: 'Bill of Materials creation and analysis',
    route: '/bom?projectId=[id]',
    icon: 'Package',
    status: 'current',
    estimatedTime: '2-3 hours',
    dependencies: ['bom-module'],
  },
  {
    id: 'process',
    name: 'Process Overview',
    description: 'Manufacturing process overview and BOM selection',
    route: '/projects/[id]/process-planning',
    icon: 'Cog',
    status: 'current',
    estimatedTime: '1-2 hours',
    dependencies: ['bom'],
  },
  {
    id: 'process-planning',
    name: 'Process Planning',
    description: 'Detailed manufacturing process planning',
    route: '/projects/[id]/process-planning?tab=process',
    icon: 'Cog',
    status: 'pending',
    estimatedTime: '3-4 hours',
    dependencies: ['process'],
  },
  {
    id: 'costing',
    name: 'Cost Analysis',
    description: 'Comprehensive cost calculation and analysis',
    route: '/projects/[id]/process-planning?tab=costing',
    icon: 'DollarSign',
    status: 'current',
    estimatedTime: '1-2 hours',
    dependencies: ['process'],
  },
  {
    id: 'supplier-evaluation',
    name: 'Supplier Evaluation',
    description: 'Evaluate and assess potential suppliers',
    route: '/projects/[id]/supplier-evaluation',
    icon: 'Search',
    status: 'pending',
    estimatedTime: '2-3 days',
    dependencies: ['costing'],
  },
  {
    id: 'rfq',
    name: 'RFQ Management',
    description: 'Request for Quotation process and management',
    route: '/projects/[id]/rfq',
    icon: 'FileText',
    status: 'pending',
    estimatedTime: '3-5 days',
    dependencies: ['supplier-evaluation'],
  },
  {
    id: 'supplier-nomination',
    name: 'Supplier Nomination',
    description: 'Select and nominate approved suppliers',
    route: '/projects/[id]/supplier-nomination',
    icon: 'UserCheck',
    status: 'pending',
    estimatedTime: '1-2 days',
    dependencies: ['rfq'],
  },
  {
    id: 'production-planning',
    name: 'Production Planning',
    description: 'Schedule and plan production activities',
    route: '/projects/[id]/production-planning',
    icon: 'Calendar',
    status: 'pending',
    estimatedTime: '2-3 days',
    dependencies: ['supplier-nomination'],
  },
  {
    id: 'quality-control',
    name: 'Quality Control',
    description: 'Quality assurance and control processes',
    route: '/projects/[id]/quality-control',
    icon: 'Shield',
    status: 'pending',
    estimatedTime: '1-2 days',
    dependencies: ['production-planning'],
  },
  {
    id: 'reports',
    name: 'Project Reports',
    description: 'Generate balloon diagrams and inspection reports',
    route: '/projects/[id]/reports',
    icon: 'FileText',
    status: 'pending',
    estimatedTime: '30 min',
    dependencies: ['quality-control'],
  },
];

export function offeredWorkflow(off?: ReadonlySet<OptionalModule>): WorkflowModule[] {
  return WORKFLOW_MODULES.filter(
    (module) =>
      disabledModuleOfPath(module.route.split('?')[0] ?? module.route, off) === null,
  );
}

export const isLastWorkflowModule = (moduleId: string): boolean =>
  WORKFLOW_MODULES.at(-1)?.id === moduleId;

export const getNextModule = (
  currentModuleId: string,
  modules: WorkflowModule[] = offeredWorkflow(),
): WorkflowModule | null => {
  const currentIndex = modules.findIndex((module) => module.id === currentModuleId);
  if (currentIndex >= 0 && currentIndex < modules.length - 1) {
    return modules[currentIndex + 1] ?? null;
  }
  return null;
};

export const getPreviousModule = (
  currentModuleId: string,
  modules: WorkflowModule[] = offeredWorkflow(),
): WorkflowModule | null => {
  const currentIndex = modules.findIndex((module) => module.id === currentModuleId);
  if (currentIndex > 0) {
    return modules[currentIndex - 1] ?? null;
  }
  return null;
};

export const getModuleProgress = (
  currentModuleId: string,
  modules: WorkflowModule[] = offeredWorkflow(),
): number => {
  const currentIndex = modules.findIndex((module) => module.id === currentModuleId);
  return currentIndex >= 0 ? ((currentIndex + 1) / modules.length) * 100 : 0;
};
