import {
  PipeTransform,
  Injectable,
  BadRequestException,
  ValidationPipe as NestValidationPipe,
  ValidationPipeOptions,
} from '@nestjs/common';
import { ValidationError } from 'class-validator';

@Injectable()
export class CustomValidationPipe
  extends NestValidationPipe
  implements PipeTransform<any>
{
  constructor(options?: ValidationPipeOptions) {
    super({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      stopAtFirstError: false,
      exceptionFactory: (errors: ValidationError[]) => {
        const formattedErrors = this.formatValidationErrors(errors);
        return new BadRequestException({
          message: formattedErrors,
          error: 'Validation Failed',
          statusCode: 400,
          fieldErrors: this.fieldErrors(errors),
        });
      },
      ...options,
    });
  }

  private formatValidationErrors(errors: ValidationError[]): string[] {
    const messages: string[] = [];

    for (const error of errors) {
      messages.push(...this.extractErrorMessages(error));
    }

    return messages;
  }

  private fieldErrors(
    errors: ValidationError[],
    parentPath = '',
    into: Record<string, string[]> = {},
  ): Record<string, string[]> {
    for (const error of errors) {
      const propertyPath = parentPath
        ? `${parentPath}.${error.property}`
        : error.property;
      if (error.children && error.children.length > 0)
        this.fieldErrors(error.children, propertyPath, into);
      if (error.constraints) {
        into[propertyPath] = Object.keys(error.constraints).map((key) =>
          this.humanizeValidationMessage(propertyPath, error.constraints![key], key),
        );
      }
    }
    return into;
  }

  private extractErrorMessages(error: ValidationError, parentPath = ''): string[] {
    const messages: string[] = [];
    const propertyPath = parentPath ? `${parentPath}.${error.property}` : error.property;

    if (error.children && error.children.length > 0) {
      for (const child of error.children) {
        messages.push(...this.extractErrorMessages(child, propertyPath));
      }
    }

    if (error.constraints) {
      for (const constraintKey of Object.keys(error.constraints)) {
        const constraintMessage = error.constraints[constraintKey];
        messages.push(
          this.humanizeValidationMessage(propertyPath, constraintMessage, constraintKey),
        );
      }
    }

    return messages;
  }

  private humanizeValidationMessage(
    property: string,
    message: string,
    constraintType: string,
  ): string {
    const fieldName = this.humanizePropertyName(property);

    const leaf = property.split('.').pop() ?? property;
    const isDefault =
      message.startsWith(`${leaf} `) || message.startsWith('each value in ');
    if (!isDefault) return message;

    const cleanMessage = message.replace(new RegExp(`^${property}\\s+`, 'i'), '');

    switch (constraintType) {
      case 'isNotEmpty':
      case 'isString':
        return `${fieldName} is required`;

      case 'isEmail':
        return `${fieldName} must be a valid email address`;

      case 'isUUID':
        return `${fieldName} must be a valid ID`;

      case 'isNumber':
        return `${fieldName} must be a valid number`;

      case 'isBoolean':
        return `${fieldName} must be true or false`;

      case 'minLength':
        const minMatch = cleanMessage.match(/(\d+)/);
        return minMatch
          ? `${fieldName} must be at least ${minMatch[1]} characters long`
          : `${fieldName} is too short`;

      case 'maxLength':
        const maxMatch = cleanMessage.match(/(\d+)/);
        return maxMatch
          ? `${fieldName} must be no more than ${maxMatch[1]} characters long`
          : `${fieldName} is too long`;

      case 'min':
        const minValueMatch = cleanMessage.match(/(\d+)/);
        return minValueMatch
          ? `${fieldName} must be ${minValueMatch[1]} or greater`
          : `${fieldName} is too small`;

      case 'max':
        const maxValueMatch = cleanMessage.match(/(\d+)/);
        return maxValueMatch
          ? `${fieldName} must be ${maxValueMatch[1]} or less`
          : `${fieldName} is too large`;

      case 'isEnum':
        return `${fieldName} must be one of the allowed values`;

      case 'isOptional':
        return `${fieldName} is invalid`;

      case 'matches':
        if (property.toLowerCase().includes('password')) {
          return `${fieldName} must meet the password requirements`;
        }
        if (property.toLowerCase().includes('phone')) {
          return `${fieldName} must be a valid phone number`;
        }
        return `${fieldName} format is invalid`;

      case 'isPositive':
        return `${fieldName} must be a positive number`;

      case 'isInt':
        return `${fieldName} must be a whole number`;

      case 'isDecimal':
        return `${fieldName} must be a decimal number`;

      case 'isDateString':
        return `${fieldName} must be a valid date`;

      case 'isUrl':
        return `${fieldName} must be a valid URL`;

      case 'arrayMinSize':
        const arrayMinMatch = cleanMessage.match(/(\d+)/);
        return arrayMinMatch
          ? `${fieldName} must contain at least ${arrayMinMatch[1]} item${arrayMinMatch[1] === '1' ? '' : 's'}`
          : `${fieldName} must contain at least one item`;

      case 'arrayMaxSize':
        const arrayMaxMatch = cleanMessage.match(/(\d+)/);
        return arrayMaxMatch
          ? `${fieldName} must contain no more than ${arrayMaxMatch[1]} item${arrayMaxMatch[1] === '1' ? '' : 's'}`
          : `${fieldName} contains too many items`;

      default:
        return `${fieldName} ${cleanMessage.toLowerCase()}`;
    }
  }

  private humanizePropertyName(property: string): string {
    const parts = property.split('.');
    const humanizedParts = parts.map((part) => {
      const words = part
        .replace(/([A-Z])/g, ' $1')
        .replace(/^./, (str) => str.toUpperCase())
        .trim()
        .split(' ')
        .map((word) => {
          const commonAbbreviations: Record<string, string> = {
            id: 'ID',
            url: 'URL',
            api: 'API',
            uuid: 'ID',
            bom: 'BOM',
            rfq: 'RFQ',
            qms: 'QMS',
            csv: 'CSV',
            pdf: 'PDF',
          };

          const lowerWord = word.toLowerCase();
          return (
            commonAbbreviations[lowerWord] ||
            word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
          );
        });

      return words.join(' ');
    });

    return humanizedParts.join(' ');
  }
}
