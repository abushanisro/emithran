'use client';

import { useRouter } from 'next/navigation';
import { useState, useEffect } from 'react';
import { toast } from 'sonner';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import {
  Calculator,
  ArrowLeft,
  Play,
  AlertCircle,
  Table2,
  Eye,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  Info,
  CheckCircle,
  XCircle,
  RefreshCw,
  Lightbulb,
} from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Mark } from '@/components/ui/status-mark';
import { calculatorsApi } from '@/lib/api/calculators';
import { useCalculator, useExecuteCalculator } from '@/lib/api/hooks';

type CalculatorExecutorProps = {
  calculatorId: string;
};

type FieldValues = Record<string, string | number | null>;

type FieldError = {
  field: string;
  message: string;
  type: 'required' | 'invalid' | 'range' | 'precision' | 'dependency';
  suggestion?: string;
};

type ErrorCategory =
  | 'validation'
  | 'calculation'
  | 'network'
  | 'data'
  | 'permission'
  | 'timeout'
  | 'server'
  | 'client'
  | 'configuration';

type ErrorSeverityLevel = 'low' | 'medium' | 'high' | 'critical';

type EnhancedError = {
  category: ErrorCategory;
  severity: ErrorSeverityLevel;
  userMessage: string;
  technicalMessage?: string;
  suggestion: string;
  actionable: boolean;
  recoverable: boolean;
  helpUrl?: string;
  errorCode?: string;
};

const REFERENCE_TABLE_FIELDS = [
  'fromViscosity',
  'fromCavityPressure',
  'fromCavitiesRecommendation',
  'fromRunnerDia',
];

type ReferenceTableData = {
  fieldName: string;
  fieldLabel: string;
  tableName: string;
  tableId: string;
  column_definitions: Array<{ name: string; label: string; unit?: string; type: string }>;
  rows: Array<Record<string, any>>;
};

function substituteFormulaValues(formula: string, values: FieldValues): string {
  if (!formula) return '';

  let substituted = formula.replace(/\{([^}]+)\}/g, (match, fieldName) => {
    const fieldKey = Object.keys(values).find(
      (key) =>
        key.toLowerCase().replace(/\s+/g, '') ===
        fieldName.toLowerCase().replace(/\s+/g, ''),
    );

    if (fieldKey && values[fieldKey] !== null && values[fieldKey] !== undefined) {
      const value = values[fieldKey];
      if (
        fieldName.toLowerCase().includes('dia') ||
        fieldName.toLowerCase().includes('diameter')
      ) {
        return `${value} mm`;
      }
      if (fieldName.toLowerCase().includes('speed')) {
        return `${value} m/min`;
      }
      if (fieldName.toLowerCase().includes('feed')) {
        return `${value} mm/rev`;
      }
      if (fieldName.toLowerCase().includes('depth')) {
        return `${value} mm`;
      }
      if (fieldName.toLowerCase().includes('length')) {
        return `${value} mm`;
      }
      if (fieldName.toLowerCase().includes('time')) {
        return `${value} min`;
      }
      return value?.toString() || match;
    }

    return match;
  });

  substituted = substituted.replace(/\bPI\b/g, 'π (3.14159)');

  return substituted;
}

function substituteNumericalValues(formula: string, values: FieldValues): string {
  if (!formula) return '';

  let substituted = formula.replace(/\{([^}]+)\}/g, (match, fieldName) => {
    const fieldKey = Object.keys(values).find(
      (key) =>
        key.toLowerCase().replace(/\s+/g, '') ===
        fieldName.toLowerCase().replace(/\s+/g, ''),
    );

    if (fieldKey && values[fieldKey] !== null && values[fieldKey] !== undefined) {
      const value = values[fieldKey];
      return value?.toString() || match;
    }

    return match;
  });

  substituted = substituted.replace(/\bPI\b/g, Math.PI.toString());
  substituted = substituted.replace(/\bE\b/g, Math.E.toString());

  return substituted;
}

function createCalculationSteps(
  formula: string,
  values: FieldValues,
): Array<{
  step: number;
  description: string;
  calculation: string;
  result?: string;
  isIntermediate?: boolean;
}> {
  if (!formula) return [];

  const steps: Array<{
    step: number;
    description: string;
    calculation: string;
    result?: string;
    isIntermediate?: boolean;
  }> = [];
  let stepCount = 1;

  const formulaExplanation = getTurningFormulaExplanation(formula) || 'Original formula';
  steps.push({
    step: stepCount++,
    description: formulaExplanation,
    calculation: formula,
    isIntermediate: false,
  });

  const substituted = substituteFormulaValues(formula, values);
  if (substituted !== formula) {
    steps.push({
      step: stepCount++,
      description: 'Substitute field values',
      calculation: substituted,
      isIntermediate: true,
    });
  }

  const numericalSubstituted = substituteNumericalValues(formula, values);
  const functionBreakdown = evaluateFunctionSteps(numericalSubstituted);
  functionBreakdown.forEach((funcStep) => {
    steps.push({
      step: stepCount++,
      description: funcStep.description,
      calculation: funcStep.calculation,
      result: funcStep.result,
      isIntermediate: true,
    });
  });

  const arithmeticSteps = evaluateArithmeticSteps(numericalSubstituted);
  arithmeticSteps.forEach((arithStep) => {
    steps.push({
      step: stepCount++,
      description: arithStep.description,
      calculation: arithStep.calculation,
      result: arithStep.result,
      isIntermediate: true,
    });
  });

  try {
    const finalResult = tryEvaluate(numericalSubstituted);
    if (
      finalResult &&
      finalResult !== numericalSubstituted &&
      !isNaN(parseFloat(finalResult))
    ) {
      steps.push({
        step: stepCount++,
        description: 'Final result',
        calculation: `= ${finalResult}`,
        result: finalResult,
        isIntermediate: false,
      });
    }
  } catch (error) {
    // Handle evaluation errors gracefully
  }

  return steps;
}

function evaluateFunctionSteps(
  expression: string,
): Array<{ description: string; calculation: string; result: string }> {
  const steps: Array<{ description: string; calculation: string; result: string }> = [];

  const functionPattern = /(SUM|AVG|MIN|MAX|LN|LOG|SQRT|POW|ABS|ROUND)\s*\([^)]+\)/g;
  const matches = expression.match(functionPattern);

  if (matches) {
    matches.forEach((match) => {
      try {
        const funcName = match.match(/(SUM|AVG|MIN|MAX|LN|LOG|SQRT|POW|ABS|ROUND)/)?.[0];
        const args = match.match(/\(([^)]+)\)/)?.[1];

        if (funcName && args) {
          let functionResult: string;
          let description: string;
          let calculationDisplay: string;

          if (funcName === 'LOG') {
            const argValue = parseFloat(args.trim());
            if (!isNaN(argValue) && argValue > 0) {
              functionResult = Math.log10(argValue).toFixed(3);
              description = `Evaluate LOG function (base 10)`;
              calculationDisplay = `LOG(${argValue}) = log₁₀(${argValue})`;
            } else {
              functionResult = args;
              description = `Evaluate ${funcName} function`;
              calculationDisplay = `${funcName}(${args})`;
            }
          } else if (funcName === 'LN') {
            const argValue = parseFloat(args.trim());
            if (!isNaN(argValue) && argValue > 0) {
              functionResult = Math.log(argValue).toFixed(3);
              description = `Evaluate LN function (natural log, base e)`;
              calculationDisplay = `LN(${argValue}) = logₑ(${argValue})`;
            } else {
              functionResult = args;
              description = `Evaluate ${funcName} function`;
              calculationDisplay = `${funcName}(${args})`;
            }
          } else {
            const evaluatedArgs = args
              .split(',')
              .map((arg) => {
                const trimmed = arg.trim();
                const argValue = tryEvaluate(trimmed);
                return argValue !== trimmed ? `${trimmed} = ${argValue}` : trimmed;
              })
              .join(', ');

            functionResult = tryEvaluate(match);
            description = `Evaluate ${funcName} function`;
            calculationDisplay = `${funcName}(${evaluatedArgs})`;
          }

          steps.push({
            description,
            calculation: calculationDisplay,
            result: functionResult,
          });
        }
      } catch (error) {
        // Skip functions that can't be evaluated
      }
    });
  }

  return steps;
}

function evaluateArithmeticSteps(
  expression: string,
): Array<{ description: string; calculation: string; result: string }> {
  const steps: Array<{ description: string; calculation: string; result: string }> = [];

  const parenthesesPattern = /\([^()]+\)/g;
  const parenthesesMatches = expression.match(parenthesesPattern);

  if (parenthesesMatches) {
    parenthesesMatches.forEach((match) => {
      const innerExpression = match.slice(1, -1);
      const result = tryEvaluate(innerExpression);

      if (result !== innerExpression) {
        steps.push({
          description: 'Evaluate expression in parentheses',
          calculation: `${match} = ${result}`,
          result: result,
        });
      }
    });
  }

  const multiplyDividePattern = /\d+(?:\.\d+)?\s*[*/]\s*\d+(?:\.\d+)?/g;
  const mdMatches = expression.match(multiplyDividePattern);

  if (mdMatches) {
    mdMatches.slice(0, 3).forEach((match) => {
      const result = tryEvaluate(match);
      if (result !== match) {
        steps.push({
          description: 'Multiply/divide',
          calculation: `${match} = ${result}`,
          result: result,
        });
      }
    });
  }

  const addSubtractPattern = /\d+(?:\.\d+)?\s*[+-]\s*\d+(?:\.\d+)?/g;
  const asMatches = expression.match(addSubtractPattern);

  if (asMatches) {
    asMatches.slice(0, 3).forEach((match) => {
      const result = tryEvaluate(match);
      if (result !== match) {
        steps.push({
          description: 'Add/subtract',
          calculation: `${match} = ${result}`,
          result: result,
        });
      }
    });
  }

  return steps;
}

function getTurningFormulaExplanation(formula: string): string | null {
  const lowerFormula = formula.toLowerCase();

  if (
    lowerFormula.includes('1000') &&
    lowerFormula.includes('pi') &&
    lowerFormula.includes('cutting') &&
    lowerFormula.includes('speed')
  ) {
    return 'Spindle RPM calculation: N = (1000 × V) / (π × D)';
  }

  if (
    lowerFormula.includes('passes') &&
    lowerFormula.includes('initial') &&
    lowerFormula.includes('final')
  ) {
    return 'Number of passes calculation: Number of passes = ((Initial Ø - Final Ø) / 2) / Depth of cut';
  }

  if (
    lowerFormula.includes('machining') &&
    lowerFormula.includes('time') &&
    lowerFormula.includes('feed')
  ) {
    return 'Machining time calculation: Time = (Length / Feed rate) × Number of passes + Tool travel time';
  }

  if (lowerFormula.includes('cycle') && lowerFormula.includes('time')) {
    return 'Total cycle time calculation: Convert machining time to appropriate units';
  }

  return null;
}

function validateFieldValue(field: any, value: any): FieldError | null {
  const fieldName = field.displayLabel || field.fieldName;

  if (field.isRequired && (value === null || value === undefined || value === '')) {
    return {
      field: field.fieldName,
      message: `${fieldName} is required`,
      type: 'required',
      suggestion: `Please enter a value for ${fieldName}`,
    };
  }

  if (value === null || value === undefined || value === '') {
    return null;
  }

  if (field.fieldType === 'number') {
    const numValue = typeof value === 'string' ? parseFloat(value) : value;

    if (isNaN(numValue)) {
      return {
        field: field.fieldName,
        message: `${fieldName} must be a valid number`,
        type: 'invalid',
        suggestion: `Enter a numeric value like 10 or 3.5`,
      };
    }

    if (
      fieldName.toLowerCase().includes('diameter') ||
      fieldName.toLowerCase().includes('dia')
    ) {
      if (numValue <= 0) {
        return {
          field: field.fieldName,
          message: `${fieldName} must be greater than 0`,
          type: 'range',
          suggestion: 'Diameter values must be positive numbers',
        };
      }
      if (numValue > 1000) {
        return {
          field: field.fieldName,
          message: `${fieldName} seems unusually large`,
          type: 'range',
          suggestion: 'Check if this diameter value is correct (typically < 1000mm)',
        };
      }
    }

    if (fieldName.toLowerCase().includes('speed')) {
      if (numValue <= 0) {
        return {
          field: field.fieldName,
          message: `${fieldName} must be greater than 0`,
          type: 'range',
          suggestion: 'Cutting speed must be a positive value',
        };
      }
      if (numValue > 1000) {
        return {
          field: field.fieldName,
          message: `${fieldName} seems very high`,
          type: 'range',
          suggestion: 'Check if this cutting speed is realistic (typically < 1000 m/min)',
        };
      }
    }

    if (fieldName.toLowerCase().includes('feed')) {
      if (numValue <= 0) {
        return {
          field: field.fieldName,
          message: `${fieldName} must be greater than 0`,
          type: 'range',
          suggestion: 'Feed rate must be a positive value',
        };
      }
      if (numValue > 10) {
        return {
          field: field.fieldName,
          message: `${fieldName} seems very high`,
          type: 'range',
          suggestion: 'Check if this feed rate is correct (typically < 10 mm/rev)',
        };
      }
    }

    if (fieldName.toLowerCase().includes('depth')) {
      if (numValue <= 0) {
        return {
          field: field.fieldName,
          message: `${fieldName} must be greater than 0`,
          type: 'range',
          suggestion: 'Depth of cut must be a positive value',
        };
      }
      if (numValue > 50) {
        return {
          field: field.fieldName,
          message: `${fieldName} seems very large`,
          type: 'range',
          suggestion: 'Check if this depth of cut is achievable (typically < 50mm)',
        };
      }
    }
  }

  return null;
}

function validateAllFields(calculator: any, fieldValues: FieldValues): FieldError[] {
  const errors: FieldError[] = [];

  if (!calculator?.fields) return errors;

  calculator.fields
    .filter((field: any) => field.fieldType !== 'calculated')
    .forEach((field: any) => {
      const error = validateFieldValue(field, fieldValues[field.fieldName]);
      if (error) {
        errors.push(error);
      }
    });

  const initialDia = fieldValues['workpieceInitialDia'] || fieldValues['initialDiameter'];
  const finalDia = fieldValues['workpieceFinalDia'] || fieldValues['finalDiameter'];

  if (initialDia && finalDia && Number(initialDia) <= Number(finalDia)) {
    errors.push({
      field: 'finalDiameter',
      message: 'Final diameter must be smaller than initial diameter',
      type: 'dependency',
      suggestion:
        'In turning operations, material is removed, so final diameter should be less than initial',
    });
  }

  return errors;
}

function getErrorIcon(type: FieldError['type']) {
  switch (type) {
    case 'required':
      return AlertCircle;
    case 'invalid':
      return XCircle;
    case 'range':
      return AlertTriangle;
    case 'precision':
      return Info;
    case 'dependency':
      return AlertTriangle;
    default:
      return AlertCircle;
  }
}

function getErrorSeverity(type: FieldError['type']): 'error' | 'warning' | 'info' {
  switch (type) {
    case 'required':
    case 'invalid':
    case 'dependency':
      return 'error';
    case 'range':
      return 'warning';
    case 'precision':
      return 'info';
    default:
      return 'error';
  }
}

function categorizeError(error: any): EnhancedError {
  const errorMessage = error?.message?.toLowerCase() || '';
  const statusCode = error?.status || error?.code;

  if (
    errorMessage.includes('network') ||
    errorMessage.includes('fetch') ||
    errorMessage.includes('connection') ||
    statusCode === 'NETWORK_ERROR'
  ) {
    return {
      category: 'network',
      severity: 'critical',
      userMessage: 'Connection Lost',
      technicalMessage: error?.message,
      suggestion: 'Check your internet connection and try again in a moment',
      actionable: true,
      recoverable: true,
      helpUrl: '/help/network-issues',
    };
  }

  if (
    errorMessage.includes('timeout') ||
    errorMessage.includes('aborted') ||
    statusCode === 408
  ) {
    return {
      category: 'timeout',
      severity: 'high',
      userMessage: 'Request Timed Out',
      technicalMessage: error?.message,
      suggestion:
        'The calculation is taking longer than expected. Try with simpler values or check your connection',
      actionable: true,
      recoverable: true,
    };
  }

  if (
    statusCode >= 500 ||
    errorMessage.includes('server error') ||
    errorMessage.includes('internal error')
  ) {
    return {
      category: 'server',
      severity: 'high',
      userMessage: 'Server Issue',
      technicalMessage: error?.message,
      suggestion:
        'Our servers are experiencing issues. Please try again in a few moments',
      actionable: true,
      recoverable: true,
      errorCode: `SRV-${statusCode || '500'}`,
    };
  }

  if (
    errorMessage.includes('unauthorized') ||
    errorMessage.includes('forbidden') ||
    statusCode === 401 ||
    statusCode === 403
  ) {
    return {
      category: 'permission',
      severity: 'medium',
      userMessage: 'Access Denied',
      technicalMessage: error?.message,
      suggestion:
        statusCode === 401
          ? 'Please log in again to continue'
          : "You don't have permission to perform this action",
      actionable: true,
      recoverable: statusCode === 401,
      helpUrl: '/help/access-issues',
    };
  }

  if (
    errorMessage.includes('validation') ||
    errorMessage.includes('invalid') ||
    errorMessage.includes('required') ||
    statusCode === 400
  ) {
    return {
      category: 'validation',
      severity: 'medium',
      userMessage: 'Invalid Input',
      technicalMessage: error?.message,
      suggestion:
        'Please review your input values and ensure all required fields are filled correctly',
      actionable: true,
      recoverable: true,
      helpUrl: '/help/input-validation',
    };
  }

  if (
    errorMessage.includes('calculation') ||
    errorMessage.includes('formula') ||
    errorMessage.includes('math') ||
    errorMessage.includes('division by zero')
  ) {
    return {
      category: 'calculation',
      severity: 'medium',
      userMessage: 'Calculation Error',
      technicalMessage: error?.message,
      suggestion:
        'Check your input values for errors like zero values in denominators or out-of-range numbers',
      actionable: true,
      recoverable: true,
      helpUrl: '/help/calculation-errors',
    };
  }

  if (
    errorMessage.includes('config') ||
    errorMessage.includes('setup') ||
    errorMessage.includes('missing')
  ) {
    return {
      category: 'configuration',
      severity: 'low',
      userMessage: 'Setup Issue',
      technicalMessage: error?.message,
      suggestion:
        'There may be a configuration issue. Please contact support if this persists',
      actionable: false,
      recoverable: false,
      helpUrl: '/help/contact-support',
    };
  }

  return {
    category: 'data',
    severity: 'medium',
    userMessage: 'Something Went Wrong',
    technicalMessage: error?.message,
    suggestion:
      'An unexpected error occurred. Please try again, and contact support if the problem persists',
    actionable: true,
    recoverable: true,
    helpUrl: '/help/general-issues',
  };
}

function tryEvaluate(expr: string): string {
  try {
    let processedExpr = expr;

    processedExpr = processedExpr.replace(/LOG\s*\(\s*([^)]+)\s*\)/g, (match, arg) => {
      const argValue = parseFloat(arg);
      if (!isNaN(argValue) && argValue > 0) {
        return Math.log10(argValue).toString();
      }
      return match;
    });

    processedExpr = processedExpr.replace(/LN\s*\(\s*([^)]+)\s*\)/g, (match, arg) => {
      const argValue = parseFloat(arg);
      if (!isNaN(argValue) && argValue > 0) {
        return Math.log(argValue).toString();
      }
      return match;
    });

    processedExpr = processedExpr.replace(/SQRT\s*\(\s*([^)]+)\s*\)/g, (match, arg) => {
      const argValue = parseFloat(arg);
      if (!isNaN(argValue) && argValue >= 0) {
        return Math.sqrt(argValue).toString();
      }
      return match;
    });

    processedExpr = processedExpr.replace(/ABS\s*\(\s*([^)]+)\s*\)/g, (match, arg) => {
      const argValue = parseFloat(arg);
      if (!isNaN(argValue)) {
        return Math.abs(argValue).toString();
      }
      return match;
    });

    processedExpr = processedExpr.replace(
      /POW\s*\(\s*([^,]+)\s*,\s*([^)]+)\s*\)/g,
      (match, base, exp) => {
        const baseValue = parseFloat(base);
        const expValue = parseFloat(exp);
        if (!isNaN(baseValue) && !isNaN(expValue)) {
          return Math.pow(baseValue, expValue).toString();
        }
        return match;
      },
    );

    processedExpr = processedExpr.replace(
      /ROUND\s*\(\s*([^,)]+)(?:\s*,\s*([^)]+))?\s*\)/g,
      (match, value, decimals) => {
        const val = parseFloat(value);
        const dec = decimals ? parseInt(decimals) : 0;
        if (!isNaN(val)) {
          return val.toFixed(dec);
        }
        return match;
      },
    );

    processedExpr = processedExpr.replace(/\bPI\b/g, Math.PI.toString());
    processedExpr = processedExpr.replace(/\bE\b/g, Math.E.toString());

    const numericExpr = processedExpr.replace(/[^0-9+\-*/.()e]/g, '');
    if (numericExpr && numericExpr.length > 0) {
      const result = Function(`"use strict"; return (${numericExpr})`)();
      if (typeof result === 'number' && !isNaN(result)) {
        return result.toFixed(3);
      }
    }
  } catch (error) {
    // If evaluation fails, return original
  }
  return expr;
}

export function CalculatorExecutor({ calculatorId }: CalculatorExecutorProps) {
  const router = useRouter();
  const { data: calculator, isLoading, error } = useCalculator(calculatorId);
  const executeCalculatorMutation = useExecuteCalculator();

  const [fieldValues, setFieldValues] = useState<FieldValues>({});
  const [results, setResults] = useState<Record<string, any> | null>(null);
  const [executionError, setExecutionError] = useState<string | null>(null);
  const [lookupTables, setLookupTables] = useState<ReferenceTableData[]>([]);
  const [viewingTableFor, setViewingTableFor] = useState<string | null>(null);
  const [expandedFormulas, setExpandedFormulas] = useState<Set<string>>(new Set());
  const [fieldErrors, setFieldErrors] = useState<FieldError[]>([]);
  const [retryCount, setRetryCount] = useState(0);
  const [resolvedTableLookups, setResolvedTableLookups] = useState<Record<string, any>>(
    {},
  );

  useEffect(() => {
    if (calculator?.fields) {
      const initialValues: FieldValues = {};
      calculator.fields.forEach((field) => {
        if (field.fieldType !== 'calculated') {
          initialValues[field.fieldName] = field.defaultValue ?? null;
        }
      });
      setFieldValues(initialValues);

      fetchLookupTables();
    }
  }, [calculator]);

  useEffect(() => {
    if (calculator && Object.keys(fieldValues).length > 0) {
      const timer = setTimeout(() => {
        const errors = validateAllFields(calculator, fieldValues);
        setFieldErrors(errors);
      }, 500);

      return () => clearTimeout(timer);
    }
    return undefined;
  }, [calculator, fieldValues]);

  const fetchLookupTables = async () => {
    if (!calculator?.fields) {
      return;
    }

    if (!calculator.associatedProcessId) {
      const directTables: ReferenceTableData[] = [];

      for (const field of calculator.fields) {
        if (
          field.fieldType === 'database_lookup' &&
          field.dataSource === 'processes' &&
          field.sourceField?.startsWith('from_')
        ) {
          const tableId = field.sourceField.replace('from_', '');

          try {
            const { processesApi } = await import('@/lib/api/processes');
            const table = await processesApi.getReferenceTable(tableId);
            if (table) {
              const processedRows =
                table.rows?.map((row) => {
                  if (row.rowData) {
                    return row.rowData;
                  }
                  return row;
                }) || [];

              directTables.push({
                fieldName: field.fieldName,
                fieldLabel: field.displayLabel || field.fieldName,
                tableName: table.tableName,
                tableId: table.id,
                column_definitions: table.columnDefinitions || [],
                rows: processedRows,
              });
            }
          } catch (error) {
            console.error('Failed to fetch table directly:', error);
          }
        }
      }

      if (directTables.length > 0) {
        setLookupTables(directTables);
        return;
      } else {
        return;
      }
    }

    const refTableFields = calculator.fields.filter(
      (f) =>
        f.fieldType === 'database_lookup' &&
        f.dataSource === 'processes' &&
        f.sourceField &&
        (REFERENCE_TABLE_FIELDS.includes(f.sourceField) ||
          f.sourceField.startsWith('from_')),
    );

    if (refTableFields.length === 0) {
      return;
    }

    try {
      const { apiClient } = await import('@/lib/api/client');

      const processesResponse = await apiClient.get('/processes');
      const processes = (processesResponse as any).processes || [];

      const matchingProcess = processes.find(
        (p: any) =>
          p.processName?.toLowerCase().replace(/\s+/g, '-') ===
          calculator.associatedProcessId,
      );

      if (!matchingProcess) return;

      const response: any = await apiClient.get(
        `/processes/${matchingProcess.id}/reference-tables`,
      );
      const allTables: any[] = response.tables || [];

      const tableFieldNameMap: Record<string, string> = {
        fromViscosity: 'material viscosity',
        fromCavityPressure: 'cavity pressure',
        fromCavitiesRecommendation: 'cavities recommendation',
        fromRunnerDia: 'runner diameter',
      };

      const matched: ReferenceTableData[] = [];

      for (const field of refTableFields) {
        if (!field.sourceField) continue;

        let matchedTable;

        if (field.sourceField.startsWith('from_')) {
          const tableId = field.sourceField.replace('from_', '');
          matchedTable = allTables.find((t: any) => t.id === tableId);
        } else {
          const keyword = tableFieldNameMap[field.sourceField] || '';
          matchedTable = allTables.find((t: any) =>
            t.table_name?.toLowerCase().includes(keyword.toLowerCase()),
          );
        }

        if (matchedTable) {
          matched.push({
            fieldName: field.fieldName,
            fieldLabel: field.displayLabel || field.fieldName,
            tableName: matchedTable.table_name,
            tableId: matchedTable.id,
            column_definitions: matchedTable.column_definitions || [],
            rows: matchedTable.rows || [],
          });
        }
      }

      setLookupTables(matched);
    } catch (err) {
      console.error('Failed to fetch lookup tables:', err);
    }
  };

  const resolveTableLookupFields = async (
    currentFieldValues: FieldValues,
  ): Promise<Record<string, number | null>> => {
    if (!calculator?.fields) return {};

    const tableLookupFields = calculator.fields.filter(
      (f: any) => f.fieldType === 'table_lookup',
    );
    if (tableLookupFields.length === 0) return {};

    const resolved: Record<string, number | null> = {};

    await Promise.all(
      tableLookupFields.map(async (field: any) => {
        try {
          const cfg = field.inputConfig as any;
          if (!cfg?.table_name) return;

          const params: Record<string, any> = {};
          if (cfg.param_fields) {
            for (const [paramKey, sourceFieldName] of Object.entries(
              cfg.param_fields as Record<string, string>,
            )) {
              if (paramKey.endsWith('_literal')) {
                params[paramKey.replace('_literal', '')] = sourceFieldName;
              } else {
                const val = currentFieldValues[sourceFieldName];
                if (val != null) params[paramKey] = val;
              }
            }
          }

          const res = await calculatorsApi.sheetMetalLookup(cfg.table_name, params);
          const resultKey = cfg.result_key || 'value';
          const value = resultKey === 'kerf' ? (res.kerf ?? null) : (res.value ?? null);
          resolved[field.fieldName] = value;
        } catch {
          resolved[field.fieldName] = null;
        }
      }),
    );

    setResolvedTableLookups(resolved);
    return resolved;
  };

  const handleExecute = async () => {
    if (!calculator) return;

    const validationErrors = validateAllFields(calculator, fieldValues);
    if (validationErrors.length > 0) {
      setFieldErrors(validationErrors);
      const errorCount = validationErrors.filter(
        (e) => getErrorSeverity(e.type) === 'error',
      ).length;
      const warningCount = validationErrors.filter(
        (e) => getErrorSeverity(e.type) === 'warning',
      ).length;

      if (errorCount > 0) {
        toast.error(
          `Please fix ${errorCount} error${errorCount > 1 ? 's' : ''} before calculating`,
        );
        return;
      } else if (warningCount > 0) {
        toast.warning(
          `${warningCount} warning${warningCount > 1 ? 's' : ''} detected. Results may be unexpected.`,
        );
      }
    }

    setExecutionError(null);
    setRetryCount(0);

    const tableLookupValues = await resolveTableLookupFields(fieldValues);
    const mergedInputValues = { ...fieldValues, ...tableLookupValues };

    try {
      const result = await executeCalculatorMutation.mutateAsync({
        calculatorId,
        inputValues: mergedInputValues,
      });

      if (result.success) {
        setResults(result.results);

        await fetchLookupTables();

        const hasErrors = Object.values(result.results).some(
          (val: any) => val && typeof val === 'object' && val.error,
        );

        if (hasErrors) {
          const errorResults = Object.entries(result.results).filter(
            ([, val]) => val && typeof val === 'object' && (val as any).error,
          );

          toast.warning(
            `Calculation completed with ${errorResults.length} error${errorResults.length > 1 ? 's' : ''}. Check results below.`,
          );
        } else {
          toast.success(`Calculation completed successfully in ${result.durationMs}ms`);
          setRetryCount(0);
        }
      } else {
        const { category, userMessage, suggestion } = categorizeError({
          message: result.error,
        });
        setExecutionError(result.error || 'Failed to execute calculator');

        switch (category) {
          case 'network':
            toast.error(userMessage, { description: suggestion });
            break;
          case 'timeout':
            toast.error(userMessage, { description: suggestion });
            break;
          case 'validation':
            toast.error(userMessage, { description: suggestion });
            break;
          case 'calculation':
            toast.error(userMessage, { description: suggestion });
            break;
          default:
            toast.error(userMessage, { description: suggestion });
        }
      }
    } catch (err: any) {
      const { userMessage, suggestion } = categorizeError(err);
      setExecutionError(err?.message || 'Failed to execute calculator');
      setRetryCount((prev) => prev + 1);

      if (retryCount < 2) {
        toast.error(`${userMessage} (Attempt ${retryCount + 1}/3)`, {
          description: suggestion,
          action: {
            label: 'Retry',
            onClick: () => handleExecute(),
          },
        });
      } else {
        toast.error(`${userMessage} - Multiple attempts failed`, {
          description: 'Please check your inputs or contact support',
          action: {
            label: 'Reset',
            onClick: () => {
              setRetryCount(0);
              setExecutionError(null);
              setResults(null);
            },
          },
        });
      }

      console.error('Execution error:', err);
    }
  };

  const handleRetry = () => {
    setExecutionError(null);
    handleExecute();
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center space-y-4 max-w-md">
          <div className="relative">
            <Calculator className="h-12 w-12 mx-auto text-primary animate-pulse" />
            <RefreshCw className="h-4 w-4 absolute -bottom-1 -right-1 animate-spin text-primary" />
          </div>
          <div className="space-y-2">
            <p className="text-lg font-medium">Loading Calculator</p>
            <p className="text-sm text-muted-foreground">
              Fetching calculator configuration and formulas...
            </p>
          </div>
          <div className="flex space-x-1 justify-center">
            <div className="w-2 h-2 bg-primary rounded-full animate-bounce"></div>
            <div
              className="w-2 h-2 bg-primary rounded-full animate-bounce"
              style={{ animationDelay: '0.1s' }}
            ></div>
            <div
              className="w-2 h-2 bg-primary rounded-full animate-bounce"
              style={{ animationDelay: '0.2s' }}
            ></div>
          </div>
        </div>
      </div>
    );
  }

  if (error || !calculator) {
    const { userMessage, suggestion } = categorizeError(error);

    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center space-y-6 max-w-lg mx-4">
          <div className="relative">
            <XCircle className="h-16 w-16 mx-auto text-destructive" />
            <AlertTriangle className="h-6 w-6 absolute -bottom-1 -right-1 text-yellow-500" />
          </div>

          <div className="space-y-3">
            <h2 className="text-xl font-semibold text-destructive">
              {error ? 'Failed to Load Calculator' : 'Calculator Not Found'}
            </h2>
            <p className="text-muted-foreground">
              {error instanceof Error
                ? userMessage
                : 'The calculator you requested could not be found.'}
            </p>
            {suggestion && (
              <p className="text-sm text-primary dark:text-primary bg-primary/10 dark:bg-primary/30 p-3 rounded-lg">
                <Lightbulb className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />{' '}
                {suggestion}
              </p>
            )}
          </div>

          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            <Button
              onClick={() => window.location.reload()}
              variant="outline"
              className="flex items-center gap-2"
            >
              <RefreshCw className="h-4 w-4" />
              Try Again
            </Button>
            <Button onClick={() => router.push('/calculators')} variant="default">
              <ArrowLeft className="h-4 w-4 mr-2" />
              Back to Calculators
            </Button>
          </div>

          {process.env.NODE_ENV === 'development' && error && (
            <details className="text-left bg-muted p-4 rounded text-xs">
              <summary className="cursor-pointer font-medium">Technical Details</summary>
              <pre className="mt-2 whitespace-pre-wrap">
                {error instanceof Error ? error.stack : JSON.stringify(error, null, 2)}
              </pre>
            </details>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" onClick={() => router.push('/calculators')}>
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="text-3xl font-bold">{calculator.name}</h1>
            {calculator.description && (
              <p className="text-muted-foreground mt-1">{calculator.description}</p>
            )}
          </div>
        </div>
        <Button
          onClick={handleExecute}
          disabled={
            executeCalculatorMutation.isPending ||
            fieldErrors.some((e) => getErrorSeverity(e.type) === 'error')
          }
          className={
            fieldErrors.some((e) => getErrorSeverity(e.type) === 'error')
              ? 'opacity-50'
              : ''
          }
        >
          {executeCalculatorMutation.isPending ? (
            <>
              <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
              Calculating...
            </>
          ) : fieldErrors.some((e) => getErrorSeverity(e.type) === 'error') ? (
            <>
              <XCircle className="h-4 w-4 mr-2" />
              Fix Errors to Calculate
            </>
          ) : fieldErrors.some((e) => getErrorSeverity(e.type) === 'warning') ? (
            <>
              <AlertTriangle className="h-4 w-4 mr-2" />
              Calculate with Warnings
            </>
          ) : (
            <>
              <Play className="h-4 w-4 mr-2" />
              Calculate
            </>
          )}
        </Button>
      </div>

      {executionError && (
        <Alert variant="destructive" className="border-l-4 border-l-destructive">
          <div className="flex items-start gap-3">
            <XCircle className="h-5 w-5 mt-0.5" />
            <div className="flex-1">
              <AlertTitle className="flex items-center gap-2">
                Calculation Failed
                {retryCount > 0 && (
                  <span className="text-xs bg-destructive/20 px-2 py-1 rounded">
                    Attempt {retryCount + 1}/3
                  </span>
                )}
              </AlertTitle>
              <AlertDescription className="mt-1">
                {categorizeError({ message: executionError }).userMessage}
              </AlertDescription>
              <div className="mt-3 flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleRetry}
                  disabled={executeCalculatorMutation.isPending}
                >
                  <RefreshCw className="h-3 w-3 mr-1" />
                  Retry
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setExecutionError(null)}>
                  Dismiss
                </Button>
              </div>
            </div>
          </div>
        </Alert>
      )}

      {fieldErrors.length > 0 && (
        <Alert
          variant={
            fieldErrors.some((e) => getErrorSeverity(e.type) === 'error')
              ? 'destructive'
              : 'default'
          }
          className="border-l-4"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 mt-0.5" />
            <div className="flex-1">
              <AlertTitle>
                {fieldErrors.filter((e) => getErrorSeverity(e.type) === 'error').length >
                0
                  ? 'Input Validation Errors'
                  : 'Input Warnings'}
              </AlertTitle>
              <AlertDescription className="mt-1">
                {fieldErrors.filter((e) => getErrorSeverity(e.type) === 'error').length >
                  0 && (
                  <p className="text-sm">
                    Please fix the following issues before calculating:
                  </p>
                )}
                {fieldErrors.filter((e) => getErrorSeverity(e.type) === 'warning')
                  .length > 0 && (
                  <p className="text-sm">The following warnings were detected:</p>
                )}
              </AlertDescription>
            </div>
          </div>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center justify-between">
            <span>Input Values</span>
            {fieldErrors.length > 0 && (
              <div className="flex items-center gap-2 text-sm">
                {fieldErrors.some((e) => getErrorSeverity(e.type) === 'error') ? (
                  <>
                    <XCircle className="h-4 w-4 text-destructive" />
                    <span className="text-destructive">
                      {
                        fieldErrors.filter((e) => getErrorSeverity(e.type) === 'error')
                          .length
                      }{' '}
                      error(s)
                    </span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="h-4 w-4 text-yellow-500" />
                    <span className="text-yellow-600">
                      {fieldErrors.length} warning(s)
                    </span>
                  </>
                )}
              </div>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          {calculator.fields
            ?.filter(
              (field) =>
                field.fieldType !== 'calculated' && field.fieldType !== 'table_lookup',
            )
            .map((field) => {
              const fieldError = fieldErrors.find((e) => e.field === field.fieldName);
              const errorSeverity = fieldError ? getErrorSeverity(fieldError.type) : null;
              const ErrorIcon = fieldError ? getErrorIcon(fieldError.type) : null;

              return (
                <div key={field.id} className="space-y-2">
                  <Label
                    htmlFor={field.fieldName}
                    className={
                      fieldError && errorSeverity === 'error' ? 'text-destructive' : ''
                    }
                  >
                    {field.displayLabel || field.fieldName}
                    {field.isRequired && <span className="text-destructive ml-1">*</span>}
                  </Label>
                  <div className="relative">
                    <Input
                      id={field.fieldName}
                      type={field.fieldType === 'number' ? 'number' : 'text'}
                      value={fieldValues[field.fieldName]?.toString() || ''}
                      onChange={(e) =>
                        setFieldValues((prev) => ({
                          ...prev,
                          [field.fieldName]:
                            field.fieldType === 'number'
                              ? parseFloat(e.target.value)
                              : e.target.value,
                        }))
                      }
                      placeholder={field.displayLabel}
                      className={`${
                        fieldError
                          ? errorSeverity === 'error'
                            ? 'border-destructive bg-destructive/5 focus:border-destructive'
                            : errorSeverity === 'warning'
                              ? 'border-yellow-500 bg-yellow-50 dark:bg-yellow-950/20 focus:border-yellow-500'
                              : 'border-primary/40 bg-primary/10 dark:bg-primary/20 focus:border-primary/40'
                          : 'bg-primary/5 border-primary/10'
                      } ${fieldError ? 'pr-10' : ''}`}
                    />

                    {fieldError && ErrorIcon && (
                      <div
                        className={`absolute right-2 top-1/2 -translate-y-1/2 ${
                          field.fieldType === 'database_lookup' &&
                          field.dataSource === 'processes' &&
                          field.sourceField?.startsWith('from_')
                            ? 'right-8'
                            : 'right-2'
                        }`}
                      >
                        <ErrorIcon
                          className={`h-4 w-4 ${
                            errorSeverity === 'error'
                              ? 'text-destructive'
                              : errorSeverity === 'warning'
                                ? 'text-yellow-500'
                                : 'text-primary'
                          }`}
                        />
                      </div>
                    )}

                    {field.fieldType === 'database_lookup' &&
                      field.dataSource === 'processes' &&
                      field.sourceField?.startsWith('from_') && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="absolute right-2 top-1/2 -translate-y-1/2 h-6 w-6 p-0"
                          onClick={() =>
                            setViewingTableFor(
                              viewingTableFor === field.fieldName
                                ? null
                                : field.fieldName,
                            )
                          }
                        >
                          <Eye className="h-3 w-3" />
                        </Button>
                      )}
                  </div>

                  {fieldError && (
                    <div
                      className={`flex items-start gap-2 text-xs p-2 rounded ${
                        errorSeverity === 'error'
                          ? 'bg-destructive/10 text-destructive'
                          : errorSeverity === 'warning'
                            ? 'bg-yellow-50 text-yellow-700 dark:bg-yellow-950/20 dark:text-yellow-300'
                            : 'bg-primary/10 text-primary dark:bg-primary/20 dark:text-primary'
                      }`}
                    >
                      {ErrorIcon && <ErrorIcon className="h-3 w-3 mt-0.5 shrink-0" />}
                      <div className="flex-1">
                        <p className="font-medium">{fieldError.message}</p>
                        {fieldError.suggestion && (
                          <p className="opacity-75 mt-1">{fieldError.suggestion}</p>
                        )}
                      </div>
                    </div>
                  )}

                  {field.unit && !fieldError && (
                    <p className="text-xs text-muted-foreground">Unit: {field.unit}</p>
                  )}

                  {!fieldError && field.fieldType === 'number' && (
                    <div className="text-xs text-muted-foreground">
                      {field.fieldName.toLowerCase().includes('diameter') &&
                        'Typical range: 1-500 mm'}
                      {field.fieldName.toLowerCase().includes('speed') &&
                        'Typical range: 10-800 m/min'}
                      {field.fieldName.toLowerCase().includes('feed') &&
                        'Typical range: 0.1-5 mm/rev'}
                      {field.fieldName.toLowerCase().includes('depth') &&
                        'Typical range: 0.5-20 mm'}
                    </div>
                  )}
                </div>
              );
            })}
        </CardContent>
      </Card>

      {calculator.fields?.some((f: any) => f.fieldType === 'table_lookup') && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <Table2 className="h-4 w-4" />
              Auto-Resolved Lookup Values
              <Badge variant="secondary" className="text-xs">
                From Reference Tables
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {calculator.fields
              ?.filter((field: any) => field.fieldType === 'table_lookup')
              .map((field: any) => {
                const resolved = resolvedTableLookups[field.fieldName];
                return (
                  <div key={field.id} className="space-y-1">
                    <Label className="text-xs text-muted-foreground">
                      {field.displayLabel || field.fieldName}
                    </Label>
                    <div className="px-3 py-2 bg-muted rounded border text-sm font-mono flex items-center justify-between">
                      <span>{resolved != null ? Number(resolved).toFixed(4) : '—'}</span>
                      {field.unit && (
                        <span className="text-xs text-muted-foreground ml-2">
                          {field.unit}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Table: {field.inputConfig?.table_name ?? '?'}
                    </p>
                  </div>
                );
              })}
          </CardContent>
        </Card>
      )}

      {viewingTableFor && (
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="flex items-center gap-2">
                <Table2 className="h-5 w-5" />
                Reference Table for{' '}
                {calculator.fields?.find((f) => f.fieldName === viewingTableFor)
                  ?.displayLabel || viewingTableFor}
              </CardTitle>
              <Button variant="ghost" size="sm" onClick={() => setViewingTableFor(null)}>
                Close
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {(() => {
              const field = calculator.fields?.find(
                (f) => f.fieldName === viewingTableFor,
              );
              const table = lookupTables.find((t) => t.fieldName === viewingTableFor);

              if (!table) {
                return (
                  <div className="text-center py-8">
                    <p className="text-muted-foreground">Loading reference table...</p>
                  </div>
                );
              }

              return (
                <div className="space-y-3">
                  <p className="text-sm text-muted-foreground">
                    Click on a row to select the value for{' '}
                    {field?.displayLabel || viewingTableFor}
                  </p>
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse">
                      <thead>
                        <tr className="border-b">
                          {table.column_definitions.map((col) => (
                            <th key={col.name} className="text-left p-3 font-medium">
                              {col.label || col.name}
                              {col.unit && (
                                <span className="text-muted-foreground ml-1">
                                  ({col.unit})
                                </span>
                              )}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {table.rows.map((row, index) => (
                          <tr
                            key={index}
                            className="border-b hover:bg-primary/10 cursor-pointer transition-colors"
                            onClick={() => {
                              const field = calculator.fields?.find(
                                (f) => f.fieldName === viewingTableFor,
                              );
                              if (field?.sourceField?.startsWith('from_')) {
                                const tableId = field.sourceField.replace('from_', '');

                                let valueToSet = null;

                                if (
                                  tableId === 'viscosity' &&
                                  row.viscosity !== undefined
                                ) {
                                  valueToSet = row.viscosity;
                                } else {
                                  const numericCol = table.column_definitions.find(
                                    (col) => col.type === 'number' && col.name !== 'id',
                                  );
                                  if (numericCol) {
                                    valueToSet = row[numericCol.name];
                                  }
                                }

                                if (valueToSet !== null) {
                                  setFieldValues((prev) => ({
                                    ...prev,
                                    [viewingTableFor]:
                                      field.fieldType === 'number'
                                        ? Number(valueToSet)
                                        : valueToSet,
                                  }));
                                  setViewingTableFor(null);
                                  toast.success(`Selected value: ${valueToSet}`);
                                }
                              }
                            }}
                          >
                            {table.column_definitions.map((col) => (
                              <td key={col.name} className="p-3">
                                {row[col.name] ?? '-'}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })()}
          </CardContent>
        </Card>
      )}

      {calculator.fields?.some((field) => field.fieldType === 'calculated') &&
        Object.keys(fieldValues).length > 0 && (
          <Card className="bg-linear-to-r from-brand-50 to-brand-50 dark:from-brand-950/20 dark:to-brand-950/20">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Eye className="h-5 w-5" />
                Live Calculation Preview
                <Badge variant="secondary">Updates in real-time</Badge>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {calculator.fields
                  ?.filter(
                    (field) => field.fieldType === 'calculated' && field.defaultValue,
                  )
                  .map((field) => {
                    if (!field.defaultValue) return null;
                    const calculationSteps = createCalculationSteps(
                      field.defaultValue,
                      fieldValues,
                    );

                    return (
                      <div key={field.id} className="bg-card p-4 rounded-lg border">
                        <div className="space-y-3">
                          <div className="flex items-center justify-between">
                            <Label className="text-sm font-medium">
                              {field.displayLabel || field.fieldName}
                            </Label>
                            <Badge variant="outline">Live Preview</Badge>
                          </div>

                          <div className="font-mono text-sm bg-muted p-3 rounded border">
                            {field.defaultValue}
                          </div>

                          <div className="flex items-center gap-2 text-sm text-green-600">
                            <CheckCircle className="h-4 w-4" />
                            Formula is valid - Preview updates as you change inputs
                          </div>

                          {calculationSteps.length > 0 && (
                            <div className="bg-muted p-4 rounded-lg border">
                              <h5 className="text-xs font-semibold mb-3 text-foreground ">
                                Live Calculation Steps:
                              </h5>
                              <div className="space-y-2">
                                {calculationSteps.slice(0, 4).map((step, index) => (
                                  <div
                                    key={index}
                                    className="flex gap-2 items-center text-xs"
                                  >
                                    <div
                                      className={`w-5 h-5 text-white rounded-full flex items-center justify-center text-xs font-bold ${
                                        step.isIntermediate
                                          ? 'bg-brand-500'
                                          : step.step === 1
                                            ? 'bg-brand-500'
                                            : 'bg-green-500'
                                      }`}
                                    >
                                      {step.step}
                                    </div>
                                    <div className="flex-1 font-mono text-xs bg-card p-2 rounded border">
                                      {step.calculation}
                                    </div>
                                    {step.result && step.isIntermediate && (
                                      <span className="text-green-600 font-bold text-xs">
                                        → {step.result}
                                      </span>
                                    )}
                                  </div>
                                ))}

                                {calculationSteps.length > 0 && (
                                  <div className="flex gap-2 items-center pt-2 border-t">
                                    <div className="w-5 h-5 bg-green-500 text-white rounded-full flex items-center justify-center text-xs font-bold">
                                      <Mark kind="ok" />
                                    </div>
                                    <div className="flex-1 font-mono text-sm bg-green-50 dark:bg-green-950/30 p-2 rounded border border-green-200 font-bold text-green-800 dark:text-green-200">
                                      Preview:{' '}
                                      {tryEvaluate(
                                        substituteNumericalValues(
                                          field.defaultValue,
                                          fieldValues,
                                        ),
                                      )}{' '}
                                      {field.unit || ''}
                                    </div>
                                  </div>
                                )}
                              </div>
                            </div>
                          )}

                          <div className="text-xs text-muted-foreground">
                            This preview updates automatically when you change input
                            values above. Click "Calculate" to get the official result.
                          </div>
                        </div>
                      </div>
                    );
                  })}
              </div>
            </CardContent>
          </Card>
        )}

      {results && (
        <Card>
          <CardHeader>
            <CardTitle>Results</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {calculator.fields
                ?.filter((field) => field.fieldType === 'calculated')
                .map((field) => {
                  const value =
                    results[field.id] ??
                    results[field.fieldName] ??
                    results[`calculate${field.fieldName}`] ??
                    results[
                      `calculate${field.fieldName.charAt(0).toUpperCase() + field.fieldName.slice(1)}`
                    ];

                  if (value && typeof value === 'object' && value.error) {
                    return (
                      <div
                        key={field.id}
                        className="py-3 px-4 bg-destructive/10 border border-destructive/20 rounded-lg"
                      >
                        <div className="flex justify-between items-center">
                          <div className="flex-1">
                            <span className="font-semibold text-base">
                              {field.displayLabel || field.fieldName}
                            </span>
                            {field.defaultValue && (
                              <p className="text-xs text-muted-foreground mt-1 font-mono">
                                {field.defaultValue}
                              </p>
                            )}
                            <p className="text-xs text-destructive mt-1">
                              Error: {value.error}
                            </p>
                          </div>
                          <span className="text-sm text-destructive font-medium">
                            Calculation Failed
                          </span>
                        </div>
                      </div>
                    );
                  }

                  if (value === undefined || value === null) {
                    return (
                      <div
                        key={field.id}
                        className="py-3 px-4 bg-muted/50 border border-border rounded-lg"
                      >
                        <div className="flex justify-between items-center">
                          <div className="flex-1">
                            <span className="font-semibold text-base">
                              {field.displayLabel || field.fieldName}
                            </span>
                            {field.defaultValue && (
                              <p className="text-xs text-muted-foreground mt-1 font-mono">
                                {field.defaultValue}
                              </p>
                            )}
                          </div>
                          <span className="text-sm text-muted-foreground">Pending</span>
                        </div>
                      </div>
                    );
                  }

                  const displayValue = typeof value === 'object' ? value.value : value;
                  const formattedValue =
                    typeof displayValue === 'number'
                      ? displayValue.toFixed(3)
                      : displayValue?.toString() || 'N/A';

                  const isExpanded = expandedFormulas.has(field.id);

                  return (
                    <Collapsible
                      key={field.id}
                      open={isExpanded}
                      onOpenChange={(open) => {
                        const newExpanded = new Set(expandedFormulas);
                        if (open) {
                          newExpanded.add(field.id);
                        } else {
                          newExpanded.delete(field.id);
                        }
                        setExpandedFormulas(newExpanded);
                      }}
                    >
                      <div className="py-3 px-4 bg-success/5 border border-success/30 rounded-lg">
                        <div className="flex justify-between items-center">
                          <div className="flex-1">
                            <CollapsibleTrigger className="flex items-center gap-2 text-left hover:opacity-75 transition-opacity">
                              <span className="font-semibold text-base">
                                {field.displayLabel || field.fieldName}
                              </span>
                              {field.defaultValue && (
                                <div className="flex items-center gap-1">
                                  {isExpanded ? (
                                    <ChevronUp className="h-4 w-4" />
                                  ) : (
                                    <ChevronDown className="h-4 w-4" />
                                  )}
                                </div>
                              )}
                            </CollapsibleTrigger>
                            <CollapsibleContent className="mt-2">
                              {field.defaultValue && (
                                <div className="space-y-3">
                                  <div className="bg-linear-to-r from-muted to-muted p-4 rounded-lg border">
                                    <h4 className="text-sm font-semibold text-foreground mb-3 flex items-center gap-2">
                                      <Calculator className="h-4 w-4" />
                                      Step-by-Step Calculation
                                    </h4>
                                    <div className="space-y-3">
                                      {createCalculationSteps(
                                        field.defaultValue,
                                        fieldValues,
                                      ).map((step, index) => (
                                        <div
                                          key={index}
                                          className="flex gap-3 items-start"
                                        >
                                          <div
                                            className={`shrink-0 w-7 h-7 text-white rounded-full flex items-center justify-center text-xs font-bold ${
                                              step.isIntermediate
                                                ? 'bg-brand-500'
                                                : step.step === 1
                                                  ? 'bg-brand-500'
                                                  : 'bg-green-500'
                                            }`}
                                          >
                                            {step.step}
                                          </div>
                                          <div className="flex-1 min-w-0">
                                            <div className="flex items-center justify-between mb-1">
                                              <p className="text-xs font-medium text-foreground ">
                                                {step.description}
                                              </p>
                                              {step.result && (
                                                <span className="text-xs bg-primary/10 dark:bg-primary/15 text-primary dark:text-primary px-2 py-1 rounded">
                                                  = {step.result}
                                                </span>
                                              )}
                                            </div>
                                            <div className="bg-card p-3 rounded border font-mono text-sm overflow-x-auto border-l-4 border-primary/40">
                                              <div className="flex items-center justify-between">
                                                <span className="text-foreground ">
                                                  {step.calculation}
                                                </span>
                                                {step.result && step.isIntermediate && (
                                                  <span className="text-green-600 dark:text-green-400 font-bold ml-3">
                                                    → {step.result}
                                                  </span>
                                                )}
                                              </div>
                                            </div>
                                          </div>
                                        </div>
                                      ))}

                                      <div className="mt-4 pt-3 border-t border-border ">
                                        <div className="flex gap-3 items-center">
                                          <div className="shrink-0 w-8 h-8 bg-green-500 text-white rounded-full flex items-center justify-center text-sm font-bold">
                                            <Mark kind="ok" />
                                          </div>
                                          <div className="flex-1">
                                            <p className="text-xs text-green-700 dark:text-green-300 mb-1">
                                              Final Result:
                                            </p>
                                            <div className="bg-green-50 dark:bg-green-950/30 p-2 rounded border border-green-200 dark:border-green-800 font-mono text-lg font-bold text-green-800 dark:text-green-200">
                                              {formattedValue} {field.unit || ''}
                                            </div>
                                          </div>
                                        </div>
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              )}
                            </CollapsibleContent>
                          </div>
                          <span className="text-2xl font-bold text-success ml-4">
                            {formattedValue}
                            {field.unit && (
                              <span className="text-sm text-muted-foreground ml-2">
                                {field.unit}
                              </span>
                            )}
                          </span>
                        </div>
                      </div>
                    </Collapsible>
                  );
                })}

              {calculator.formulas &&
                calculator.formulas.length > 0 &&
                calculator.formulas
                  .filter((formula) => formula.displayInResults !== false)
                  .map((formula) => {
                    const value = results[formula.id] ?? results[formula.formulaName];
                    if (value === undefined) return null;

                    const displayValue = typeof value === 'object' ? value.value : value;
                    const formattedValue =
                      typeof displayValue === 'number'
                        ? displayValue.toFixed(formula.decimalPlaces ?? 2)
                        : displayValue;

                    const isExpanded = expandedFormulas.has(formula.id);

                    return (
                      <Collapsible
                        key={formula.id}
                        open={isExpanded}
                        onOpenChange={(open) => {
                          const newExpanded = new Set(expandedFormulas);
                          if (open) {
                            newExpanded.add(formula.id);
                          } else {
                            newExpanded.delete(formula.id);
                          }
                          setExpandedFormulas(newExpanded);
                        }}
                      >
                        <div className="py-3 px-4 bg-muted/50 rounded-lg border">
                          <div className="flex justify-between items-center">
                            <div className="flex-1">
                              <CollapsibleTrigger className="flex items-center gap-2 text-left hover:opacity-75 transition-opacity">
                                <span className="font-medium text-base">
                                  {formula.displayLabel || formula.formulaName}
                                </span>
                                {formula.formulaExpression && (
                                  <div className="flex items-center gap-1">
                                    {isExpanded ? (
                                      <ChevronUp className="h-4 w-4" />
                                    ) : (
                                      <ChevronDown className="h-4 w-4" />
                                    )}
                                  </div>
                                )}
                              </CollapsibleTrigger>

                              <CollapsibleContent className="mt-2">
                                {formula.formulaExpression && (
                                  <div className="space-y-3">
                                    <div className="bg-linear-to-r from-muted to-muted p-4 rounded-lg border">
                                      <h4 className="text-sm font-semibold text-foreground mb-3 flex items-center gap-2">
                                        <Calculator className="h-4 w-4" />
                                        Step-by-Step Calculation
                                      </h4>
                                      <div className="space-y-3">
                                        {createCalculationSteps(
                                          formula.formulaExpression,
                                          fieldValues,
                                        ).map((step, index) => (
                                          <div
                                            key={index}
                                            className="flex gap-3 items-start"
                                          >
                                            <div className="shrink-0 w-6 h-6 bg-brand-500 text-white rounded-full flex items-center justify-center text-xs font-bold">
                                              {step.step}
                                            </div>
                                            <div className="flex-1 min-w-0">
                                              <p className="text-xs text-muted-foreground mb-1">
                                                {step.description}:
                                              </p>
                                              <div className="bg-card p-2 rounded border font-mono text-sm overflow-x-auto">
                                                {step.calculation}
                                              </div>
                                            </div>
                                          </div>
                                        ))}

                                        <div className="mt-4 pt-3 border-t border-border ">
                                          <div className="flex gap-3 items-center">
                                            <div className="shrink-0 w-8 h-8 bg-green-500 text-white rounded-full flex items-center justify-center text-sm font-bold">
                                              <Mark kind="ok" />
                                            </div>
                                            <div className="flex-1">
                                              <p className="text-xs text-green-700 dark:text-green-300 mb-1">
                                                Final Result:
                                              </p>
                                              <div className="bg-green-50 dark:bg-green-950/30 p-2 rounded border border-green-200 dark:border-green-800 font-mono text-lg font-bold text-green-800 dark:text-green-200">
                                                {formattedValue}{' '}
                                                {formula.outputUnit || ''}
                                              </div>
                                            </div>
                                          </div>
                                        </div>
                                      </div>
                                    </div>
                                  </div>
                                )}
                              </CollapsibleContent>
                            </div>
                            <span className="text-xl font-bold ml-4">
                              {formattedValue}
                              {formula.outputUnit && (
                                <span className="text-sm text-muted-foreground ml-2">
                                  {formula.outputUnit}
                                </span>
                              )}
                            </span>
                          </div>
                        </div>
                      </Collapsible>
                    );
                  })}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
