const VERIFIED_CLASS_CATEGORY: Record<string, string> = {
  fiber_laser: 'Fiber Laser Cutting Machine',
  press_brake: 'Bend Press Brake',
};

function humanizeMachineClass(machineClass: string): string {
  return machineClass
    .split('_')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export function mhrCategoryOf(record: {
  machineClass?: string | undefined;
  benchmarkSourceKey?: string | undefined;
}): string {
  const fromBenchmarkKey = record.benchmarkSourceKey?.split(':')[0]?.trim();
  if (fromBenchmarkKey) return fromBenchmarkKey;
  if (!record.machineClass) return '-';
  return (
    VERIFIED_CLASS_CATEGORY[record.machineClass] ??
    humanizeMachineClass(record.machineClass)
  );
}
