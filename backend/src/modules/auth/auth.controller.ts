import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { IsString } from 'class-validator';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { AccessService } from '../../common/authz/access.service';
import { Authenticated } from '../../common/authz/authz-policy';
import type { OrgRoleName } from '../../common/authz/org-role';
import { AccessToken } from '../../common/decorators/access-token.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { SessionActivityService } from '../../common/session/session-activity.service';
import { idleTimeoutEnabled } from '../../common/session/session-idle-policy';
import { IdentityService } from './identity.service';

export class SessionStartDto {
  @IsString()
  idToken!: string;
}

interface User {
  id: string;
  email: string;
  [key: string]: unknown;
}

export interface Me {
  id: string;
  email: string;
  organizationRole: OrgRoleName | null;
  platformAdmin: boolean;
}

@ApiTags('Auth')
@ApiBearerAuth()
@Authenticated()
@Controller({ path: 'auth', version: '1' })
export class AuthController {
  constructor(
    private readonly access: AccessService,
    private readonly identity: IdentityService,
    private readonly sessionActivity: SessionActivityService,
  ) {}

  @Public()
  @Post('sign-ins')
  @HttpCode(204)
  @ApiOperation({
    summary:
      "A new sign-in: restarts the inactivity clock of its Auth0 session (proven by the sign-in's ID token).",
  })
  async startSession(
    @Req() req: { headers: Record<string, unknown> },
    @Body() body: SessionStartDto,
  ): Promise<void> {
    const header = req.headers['authorization'];
    const token =
      typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) throw new UnauthorizedException('Authentication required');
    const signIn = await this.identity.verifyNewSignIn(token, body.idToken);
    if (idleTimeoutEnabled())
      await this.sessionActivity.restart(
        signIn.sessionId,
        signIn.user.id,
        signIn.authTimeMs,
      );
  }

  @Get('me')
  @ApiOperation({
    summary: 'The signed-in, authorised user, with their organization role',
  })
  async me(@CurrentUser() user: User, @AccessToken() token: string): Promise<Me> {
    const [organizationRole, platformAdmin] = await Promise.all([
      this.access.organizationRole(user.id, token),
      this.access.isPlatformAdmin(user.id, token),
    ]);
    return { id: user.id, email: user.email, organizationRole, platformAdmin };
  }
}
