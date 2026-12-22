import { Injectable } from '@nestjs/common';

import { DatabaseService } from '../database/database.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function userIdFromVerifiedToken(accessToken: string | undefined): string | null {
  try {
    const sub = JSON.parse(
      Buffer.from(String(accessToken).split('.')[1] ?? '', 'base64url').toString('utf8'),
    ).sub;
    return typeof sub === 'string' && UUID.test(sub) ? sub : null;
  } catch {
    return null;
  }
}

@Injectable()
export class BomFileAccess {
  constructor(private readonly database: DatabaseService) {}

  async canRead(key: string, accessToken: string | undefined): Promise<boolean> {
    const userId = userIdFromVerifiedToken(accessToken);
    const [owner, projectId, ...rest] = key.split('/');
    if (
      !userId ||
      owner !== userId ||
      !projectId ||
      !UUID.test(projectId) ||
      rest.length === 0 ||
      key.includes('..')
    )
      return false;
    const { data, error } = await this.database
      .getUserClient(accessToken)
      .from('projects')
      .select('id')
      .eq('id', projectId)
      .eq('user_id', userId)
      .maybeSingle();
    return !error && !!data;
  }
}
