export interface CalculatorIdentity {
  machineClass: string;
  operationChoice: string | null;
}

export function calculatorSwitch(
  previous: CalculatorIdentity,
  current: CalculatorIdentity,
  catalogCalculatorId: string | null,
  selectedCalculatorId: string,
): string | null {
  const classChanged =
    !!previous.machineClass &&
    !!current.machineClass &&
    previous.machineClass !== current.machineClass;
  const operationPicked =
    current.operationChoice != null &&
    previous.operationChoice !== current.operationChoice;
  if (!classChanged && !operationPicked) return null;
  const next = catalogCalculatorId ?? '';
  return next === selectedCalculatorId ? null : next;
}
