export function engineLineForEdit<T extends { machineClass: string; process: string }>(
  liveForCategory: readonly T[],
  savedMachineClass: string | null | undefined,
  lineProcess: string | null | undefined,
): T | undefined {
  const ofClass = savedMachineClass
    ? liveForCategory.filter((l) => l.machineClass === savedMachineClass)
    : [];
  const pool = ofClass.length > 0 ? ofClass : liveForCategory;
  return (
    (lineProcess ? pool.find((l) => l.process === lineProcess) : undefined) ?? pool[0]
  );
}
