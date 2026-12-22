import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsEnum, IsOptional, IsUUID } from 'class-validator';

export enum TeamMemberRole {
  OWNER = 'owner',
  ADMIN = 'admin',
  MEMBER = 'member',
  VIEWER = 'viewer',

  PROJECT_MANAGER = 'project_manager',
  DESIGN_ENGINEER = 'design_engineer',
  MANUFACTURING_ENGINEER = 'manufacturing_engineer',
  PROCUREMENT_MANAGER = 'procurement_manager',
  QUALITY_ENGINEER = 'quality_engineer',
  FINANCE_ANALYST = 'finance_analyst',
}

export class AddTeamMemberDto {
  @ApiProperty({ example: 'user@example.com' })
  @IsEmail()
  @IsOptional()
  email?: string;

  @ApiProperty({ example: 'uuid' })
  @IsUUID()
  @IsOptional()
  userId?: string;

  @ApiProperty({ enum: TeamMemberRole, example: TeamMemberRole.MEMBER })
  @IsEnum(TeamMemberRole)
  @IsOptional()
  role?: TeamMemberRole;
}

export class UpdateTeamMemberDto {
  @ApiProperty({ enum: TeamMemberRole, example: TeamMemberRole.ADMIN })
  @IsEnum(TeamMemberRole)
  role: TeamMemberRole;
}

export class TeamMemberResponseDto {
  teamMember: {
    id: string;
    userId: string;
    email?: string;
    name?: string;
    role: TeamMemberRole;
    addedAt: string;
  };

  @ApiProperty({ example: 'Team member added successfully' })
  message?: string;

  static fromDatabase(row: any): TeamMemberResponseDto {
    const dto = new TeamMemberResponseDto();
    dto.teamMember = {
      id: row.id,
      userId: row.user_id || row.userId,
      email: row.email,
      name: row.name || undefined,
      role: row.role,
      addedAt: row.created_at || row.addedAt,
    };
    return dto;
  }
}

export class TeamMembersListResponseDto {
  @ApiProperty({ type: [TeamMemberResponseDto] })
  members: TeamMemberResponseDto[];

  @ApiProperty({ example: 5 })
  total: number;

  @ApiProperty({ example: 'Team members retrieved successfully' })
  message?: string;
}
