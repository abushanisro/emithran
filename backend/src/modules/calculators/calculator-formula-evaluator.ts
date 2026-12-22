import { all, create, erf } from 'mathjs';

export interface CalculatorFieldRow {
  id: string;
  field_name: string;
  field_type: string;
  default_value?: string | number | null;
  display_order?: number | null;
}

interface CalculatorFormulaRow {
  id: string;
  formula_name?: string | null;
  formula_expression?: string | null;
  execution_order?: number | null;
}

export function erfInverse(y: number): number {
  if (!Number.isFinite(y) || y <= -1 || y >= 1)
    throw new Error('ERFINV requires a value strictly between -1 and 1');
  if (y === 0) return 0;
  const a = 0.147;
  const ln = Math.log(1 - y * y);
  const t = 2 / (Math.PI * a) + ln / 2;
  let x = Math.sign(y) * Math.sqrt(Math.sqrt(t * t - ln / a) - t);
  for (let i = 0; i < 8; i++) {
    const step = ((erf(x) as number) - y) / ((2 / Math.sqrt(Math.PI)) * Math.exp(-x * x));
    x -= step;
    if (Math.abs(step) < 1e-15) break;
  }
  return x;
}

const BLOCKED_FUNCTIONS = [
  'import',
  'createUnit',
  'evaluate',
  'parse',
  'compile',
  'simplify',
  'simplifyCore',
  'derivative',
  'rationalize',
  'resolve',
  'reviver',
  'zeros',
  'ones',
  'identity',
  'diag',
  'range',
  'matrix',
  'sparse',
  'resize',
  'reshape',
  'repmat',
  'kron',
  'flatten',
  'concat',
  'map',
  'forEach',
  'filter',
  'sort',
  'partitionSelect',
  'bellNumbers',
  'stirlingS2',
  'catalan',
  'composition',
  'eigs',
  'inv',
  'det',
  'lup',
  'qr',
  'slu',
  'expm',
  'sqrtm',
  'sylvester',
  'schur',
  'lyap',
  'usolve',
  'lsolve',
  'usolveAll',
  'lsolveAll',
] as const;

export const MAX_FORMULA_LENGTH = 2000;

const formulaMath = create(all);
const evaluateWithMath = formulaMath.evaluate.bind(formulaMath) as (
  expression: string,
  scope: Record<string, unknown>,
) => unknown;
const blocked: Record<string, () => never> = {};
for (const name of BLOCKED_FUNCTIONS) {
  blocked[name] = () => {
    throw new Error(`The function ${name} is not available in calculator formulas`);
  };
}
formulaMath.import(blocked, { override: true });

export function evaluateFormula(
  expression: string,
  scope: Record<string, unknown>,
): unknown {
  if (expression.length > MAX_FORMULA_LENGTH)
    throw new Error(`A formula may have at most ${MAX_FORMULA_LENGTH} characters`);
  return evaluateWithMath(expression, scope);
}

interface EvaluatorLogger {
  log: (message: string) => void;
  error: (message: string) => void;
  warn: (message: string) => void;
}

const noopLogger: EvaluatorLogger = { log: () => {}, error: () => {}, warn: () => {} };

export function normalizeFieldName(name: string): string {
  return name
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

interface EvaluateFormulasResult {
  results: Record<string, any>;
  scope: Record<string, any>;
}

export function evaluateCalculatorFormulas(
  fields: CalculatorFieldRow[],
  formulas: CalculatorFormulaRow[],
  inputValues: Record<string, any>,
  logger: EvaluatorLogger = noopLogger,
): EvaluateFormulasResult {
  const scope: Record<string, any> = { ...inputValues };

  fields.forEach((field) => {
    if (field.field_type === 'calculated') return;

    const given =
      inputValues[field.id] !== undefined
        ? inputValues[field.id]
        : inputValues[field.field_name];
    const val =
      given === '' || given === null || (typeof given === 'string' && given.trim() === '')
        ? undefined
        : given;

    if (val !== undefined && field.field_name) {
      const numericValue =
        field.field_type === 'number' || !isNaN(Number(val)) ? Number(val) : val;
      const normalizedName = normalizeFieldName(field.field_name);
      scope[normalizedName] = numericValue;
      logger.log(
        `Loaded field: "${field.field_name}" as "${normalizedName}" = ${numericValue}`,
      );
    } else if (field.default_value !== undefined && field.default_value !== null) {
      const defaultValue =
        field.field_type === 'number' || !isNaN(Number(field.default_value))
          ? Number(field.default_value)
          : field.default_value;
      const normalizedName = normalizeFieldName(field.field_name);
      scope[normalizedName] = defaultValue;
      logger.log(
        `Loaded field (default): "${field.field_name}" as "${normalizedName}" = ${defaultValue}`,
      );
    }
  });

  const results: Record<string, any> = {};

  const customFunctions = {
    IF: (condition: boolean, trueValue: any, falseValue: any) =>
      condition ? trueValue : falseValue,
    LN: (value: number) => {
      if (value <= 0) throw new Error('LN function requires a positive value');
      return Math.log(value);
    },
    LOG: (value: number) => {
      if (value <= 0) throw new Error('LOG function requires a positive value');
      return Math.log10(value);
    },
    CEIL: (value: number) => Math.ceil(value),
    ERFINV: (value: number) => erfInverse(value),
  };
  Object.assign(scope, customFunctions);

  const calculatedFields = fields
    .filter((field) => field.field_type === 'calculated')
    .sort((a, b) => (a.display_order || 0) - (b.display_order || 0));

  const fieldNameMap = new Map<string, string>();
  fields.forEach((f) => {
    if (f.field_name) fieldNameMap.set(f.field_name, normalizeFieldName(f.field_name));
  });
  const sortedFieldNames = Array.from(fieldNameMap.keys()).sort(
    (a, b) => b.length - a.length,
  );
  const fieldOfIdentifier = new Map(
    Array.from(fieldNameMap.entries()).map(([name, id]) => [id, name] as const),
  );
  const failed = new Set<string>();
  const explain = (message: string): string => {
    const symbol = /Undefined symbol (\w+)/.exec(message)?.[1];
    if (!symbol) return message;
    const name = fieldOfIdentifier.get(symbol) ?? symbol;
    return failed.has(symbol)
      ? `needs ${name}, which could not be calculated`
      : `${name} has no value: enter it`;
  };
  const finite = (fieldName: string, expression: string, result: unknown): unknown => {
    if (typeof result !== 'number' || Number.isFinite(result)) return result;
    const zeros = Array.from(
      new Set(Array.from(expression.matchAll(/[A-Za-z_][A-Za-z0-9_]*/g), (m) => m[0])),
    )
      .filter((id) => fieldOfIdentifier.has(id) && scope[id] === 0)
      .map((id) => fieldOfIdentifier.get(id)!);
    throw new Error(
      `${fieldName} is ${String(result)}${zeros.length > 0 ? `: ${zeros.join(', ')} ${zeros.length > 1 ? 'are' : 'is'} 0` : ''}`,
    );
  };

  for (const field of calculatedFields) {
    try {
      if (!field.default_value) continue;

      let expression = String(field.default_value);
      if (expression.trim().startsWith('=')) {
        expression = expression.trim().substring(1).trim();
      }

      expression = expression.replace(/\{([^}]+)\}/g, (_match, fieldName: string) => {
        const trimmedName = fieldName.trim();
        const normalizedName = normalizeFieldName(trimmedName);
        logger.log(`Replacing "{${trimmedName}}" with "${normalizedName}"`);
        return normalizedName;
      });

      for (const originalName of sortedFieldNames) {
        const normalizedName = fieldNameMap.get(originalName)!;
        if (originalName !== normalizedName) {
          const regex = new RegExp(
            `\\b${originalName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`,
            'g',
          );
          const before = expression;
          expression = expression.replace(regex, normalizedName);
          if (before !== expression)
            logger.log(`Replacing bare "${originalName}" with "${normalizedName}"`);
        }
      }

      logger.log(`Original formula: "${field.default_value}"`);
      logger.log(`Normalized formula: "${expression}"`);

      const result = finite(
        field.field_name || field.id,
        expression,
        evaluateFormula(expression, scope),
      );

      if (field.field_name) {
        const normalizedName = normalizeFieldName(field.field_name);
        scope[normalizedName] = result;
      }

      results[field.id] = result;
      if (field.field_name) results[field.field_name] = result;
    } catch (e: any) {
      const message = explain(String(e?.message ?? e));
      logger.error(`✗ Error calculating field "${field.field_name}": ${message}`);
      if (field.field_name) failed.add(normalizeFieldName(field.field_name));
      results[field.id] = { error: message, value: null };
      if (field.field_name) results[field.field_name] = { error: message, value: null };
    }
  }

  const sortedFormulas = [...formulas].sort(
    (a, b) => (a.execution_order || 0) - (b.execution_order || 0),
  );

  for (const formula of sortedFormulas) {
    try {
      if (!formula.formula_expression) continue;

      let expression = formula.formula_expression.trim();
      if (expression.startsWith('=')) expression = expression.substring(1).trim();

      const result = finite(
        formula.formula_name || formula.id,
        expression,
        evaluateFormula(expression, scope),
      );

      if (formula.formula_name) scope[formula.formula_name] = result;

      results[formula.id] = result;
      if (formula.formula_name) results[formula.formula_name] = result;
    } catch (e: any) {
      const message = explain(String(e?.message ?? e));
      logger.error(
        `Error calculating formula ${formula.formula_name || 'unknown'}: ${message}`,
      );
      results[formula.id] = { error: message, value: null };
      if (formula.formula_name)
        results[formula.formula_name] = { error: message, value: null };
    }
  }

  return { results, scope };
}
