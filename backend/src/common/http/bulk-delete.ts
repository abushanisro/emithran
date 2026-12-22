import { BadRequestException } from '@nestjs/common';

export const BULK_DELETE_CONFIRMATION = 'delete-all';

export function requireBulkDeleteConfirmation(confirm: string | undefined): void {
  if (confirm !== BULK_DELETE_CONFIRMATION) {
    throw new BadRequestException(
      `This deletes every record. Send ?confirm=${BULK_DELETE_CONFIRMATION} to confirm.`,
    );
  }
}
