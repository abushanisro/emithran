import { getFunction, getFunctionNames } from './functions';

export type ValidationResult = {
  isValid: boolean;
  errors: ValidationError[];
  warnings: ValidationWarning[];
  fields: string[];
  functions: string[];
};

export type ValidationError = {
  type: 'syntax' | 'field' | 'function' | 'argument';
  message: string;
  position?: number;
};

export type ValidationWarning = {
  type: 'deprecated' | 'performance' | 'best-practice';
  message: string;
};

export function extractFields(formula: string): string[] {
  const fieldPattern = /\{([^}]+)\}/g;
  const matches = formula.matchAll(fieldPattern);
  const fields = new Set<string>();

  for (const match of matches) {
    if (match[1]) {
      fields.add(match[1].trim());
    }
  }

  return Array.from(fields);
}

export function extractFunctions(formula: string): string[] {
  const functionPattern = /([A-Z_]+)\s*\(/g;
  const matches = formula.matchAll(functionPattern);
  const functions = new Set<string>();

  for (const match of matches) {
    if (match[1]) {
      functions.add(match[1]);
    }
  }

  return Array.from(functions);
}

function validateFields(formula: string, availableFields: string[]): ValidationError[] {
  const errors: ValidationError[] = [];
  const usedFields = extractFields(formula);

  for (const field of usedFields) {
    if (!availableFields.includes(field)) {
      errors.push({
        type: 'field',
        message: `Field "{${field}}" not found. Available fields: ${availableFields.join(', ')}`,
      });
    }
  }

  return errors;
}

function validateFunctions(formula: string): ValidationError[] {
  const errors: ValidationError[] = [];
  const usedFunctions = extractFunctions(formula);
  const validFunctions = getFunctionNames();

  for (const funcName of usedFunctions) {
    const func = getFunction(funcName);

    if (!func) {
      errors.push({
        type: 'function',
        message: `Unknown function "${funcName}". Available functions: ${validFunctions.join(', ')}`,
      });
    }
  }

  return errors;
}

function validateParentheses(formula: string): ValidationError[] {
  const errors: ValidationError[] = [];
  let openCount = 0;
  let openPositions: number[] = [];

  for (let i = 0; i < formula.length; i++) {
    if (formula[i] === '(') {
      openCount++;
      openPositions.push(i);
    } else if (formula[i] === ')') {
      openCount--;
      openPositions.pop();

      if (openCount < 0) {
        errors.push({
          type: 'syntax',
          message: 'Unexpected closing parenthesis',
          position: i,
        });
        openCount = 0;
      }
    }
  }

  if (openCount > 0) {
    errors.push({
      type: 'syntax',
      message: `${openCount} unclosed parenthesis${openCount > 1 ? 'es' : ''}`,
      ...(openPositions[openPositions.length - 1] !== undefined
        ? { position: openPositions[openPositions.length - 1] }
        : {}),
    });
  }

  return errors;
}

function validateBraces(formula: string): ValidationError[] {
  const errors: ValidationError[] = [];
  let openCount = 0;
  let openPositions: number[] = [];

  for (let i = 0; i < formula.length; i++) {
    if (formula[i] === '{') {
      openCount++;
      openPositions.push(i);
    } else if (formula[i] === '}') {
      openCount--;
      openPositions.pop();

      if (openCount < 0) {
        errors.push({
          type: 'syntax',
          message: 'Unexpected closing brace',
          position: i,
        });
        openCount = 0;
      }
    }
  }

  if (openCount > 0) {
    errors.push({
      type: 'syntax',
      message: `${openCount} unclosed brace${openCount > 1 ? 's' : ''}`,
      ...(openPositions[openPositions.length - 1] !== undefined
        ? { position: openPositions[openPositions.length - 1] }
        : {}),
    });
  }

  return errors;
}

function validateSyntax(formula: string): ValidationError[] {
  const errors: ValidationError[] = [];

  const consecutiveOps = /[+\-*/]{2,}/g;
  const matches = formula.matchAll(consecutiveOps);
  for (const match of matches) {
    if (match.index !== undefined) {
      errors.push({
        type: 'syntax',
        message: `Consecutive operators "${match[0]}" at position ${match.index}`,
        position: match.index,
      });
    }
  }

  if (formula.includes('()')) {
    errors.push({
      type: 'syntax',
      message: 'Empty parentheses found',
    });
  }

  if (formula.includes('{}')) {
    errors.push({
      type: 'syntax',
      message: 'Empty field reference found',
    });
  }

  return errors;
}

function generateWarnings(formula: string): ValidationWarning[] {
  const warnings: ValidationWarning[] = [];

  if (formula.length > 500) {
    warnings.push({
      type: 'performance',
      message:
        'Formula is very long. Consider breaking it into multiple fields for better readability.',
    });
  }

  const maxNesting = getMaxNestingLevel(formula);
  if (maxNesting > 5) {
    warnings.push({
      type: 'best-practice',
      message: `Formula has ${maxNesting} levels of nesting. Consider simplifying for better maintainability.`,
    });
  }

  return warnings;
}

function getMaxNestingLevel(formula: string): number {
  let maxLevel = 0;
  let currentLevel = 0;

  for (const char of formula) {
    if (char === '(') {
      currentLevel++;
      maxLevel = Math.max(maxLevel, currentLevel);
    } else if (char === ')') {
      currentLevel--;
    }
  }

  return maxLevel;
}

export function validateFormula(
  formula: string,
  availableFields: string[] = [],
): ValidationResult {
  if (!formula || formula.trim() === '') {
    return {
      isValid: false,
      errors: [{ type: 'syntax', message: 'Formula cannot be empty' }],
      warnings: [],
      fields: [],
      functions: [],
    };
  }

  const errors: ValidationError[] = [
    ...validateParentheses(formula),
    ...validateBraces(formula),
    ...validateSyntax(formula),
    ...validateFields(formula, availableFields),
    ...validateFunctions(formula),
  ];

  const warnings = generateWarnings(formula);
  const fields = extractFields(formula);
  const functions = extractFunctions(formula);

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
    fields,
    functions,
  };
}

export function getAutocompleteSuggestions(
  formula: string,
  cursorPosition: number,
  availableFields: string[],
): Array<{ type: 'field' | 'function'; value: string; description?: string }> {
  const suggestions: Array<{
    type: 'field' | 'function';
    value: string;
    description?: string;
  }> = [];

  const beforeCursor = formula.substring(0, cursorPosition);

  const lastOpenBrace = beforeCursor.lastIndexOf('{');
  const lastCloseBrace = beforeCursor.lastIndexOf('}');

  if (lastOpenBrace > lastCloseBrace) {
    const partial = beforeCursor.substring(lastOpenBrace + 1).toLowerCase();

    for (const field of availableFields) {
      if (field.toLowerCase().includes(partial)) {
        suggestions.push({
          type: 'field',
          value: field,
        });
      }
    }
  } else {
    const wordMatch = beforeCursor.match(/([A-Z_]+)$/);

    if (wordMatch) {
      const partial = (wordMatch[1] ?? '').toLowerCase();

      for (const func of getFunctionNames()) {
        if (func.toLowerCase().startsWith(partial)) {
          const funcDef = getFunction(func);
          suggestions.push({
            type: 'function',
            value: func,
            ...(funcDef?.description !== undefined
              ? { description: funcDef.description }
              : {}),
          });
        }
      }
    }

    if (suggestions.length === 0) {
      for (const func of getFunctionNames()) {
        const funcDef = getFunction(func);
        suggestions.push({
          type: 'function',
          value: func,
          ...(funcDef?.description !== undefined
            ? { description: funcDef.description }
            : {}),
        });
      }

      for (const field of availableFields) {
        suggestions.push({
          type: 'field',
          value: field,
        });
      }
    }
  }

  return suggestions.slice(0, 10);
}
