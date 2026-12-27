import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  DwellingInputDto,
  REPORT_FORMATS,
  ReportFormat,
} from '../../dwelling/dtos/dwelling-input.dto';
import type {
  DwellingInput,
  DwellingResult,
} from '../../dwelling/engine/types';
import type { Materials } from '../../dwelling/materials/materials.service';
import type { AiProposal } from '../ai-proposal';
import { ProjectStatus } from '../entities/project.entity';

export class CreateVersionDto {
  @ApiProperty({ type: DwellingInputDto })
  @ValidateNested()
  @Type(() => DwellingInputDto)
  @IsNotEmpty()
  input: DwellingInputDto;

  @ApiPropertyOptional({ example: 'Se agregó un calentador' })
  @IsOptional()
  @IsString()
  @MaxLength(240)
  note?: string;

  @ApiPropertyOptional({ description: 'Plano del que salieron los espacios' })
  @IsOptional()
  @IsUUID()
  planId?: string;
}

export class CreateProjectDto {
  @ApiProperty({ example: 'Residencia García' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  projectName: string;

  @ApiPropertyOptional({ example: 'Unifamiliar de dos niveles' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({
    type: CreateVersionDto,
    description: 'Primera corrida, si ya se calculó',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => CreateVersionDto)
  version?: CreateVersionDto;
}

export class UpdateProjectDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  projectName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ enum: ['ACTIVE', 'ARCHIVED'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'ARCHIVED'])
  status?: ProjectStatus;
}

export const PROJECT_SORTS = [
  'projectName',
  'createdAt',
  'updatedAt',
  'status',
] as const;

export class ListProjectsDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 20;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  q?: string;

  @IsOptional()
  @IsIn(PROJECT_SORTS)
  sort?: (typeof PROJECT_SORTS)[number];

  @IsOptional()
  @IsIn(['asc', 'desc'])
  order: 'asc' | 'desc' = 'desc';

  @IsOptional()
  @IsIn(['true', 'false'])
  includeArchived?: string;
}

export class ReportQueryDto {
  @IsIn(REPORT_FORMATS)
  format: ReportFormat;
}

export interface VersionSummary {
  versionId: string;
  versionNumber: number;
  createdAt: string;
  note: string | null;
  demandVA: number | null;
  /** Saved by the previous engine: it can be read, not reopened. */
  legacy: boolean;
}

export interface ProjectSummary {
  projectId: string;
  projectName: string;
  description: string | null;
  status: ProjectStatus;
  createdAt: string;
  updatedAt: string;
  latestVersion?: VersionSummary;
}

export interface ProjectDetail extends ProjectSummary {
  /** Newest first. */
  versions: VersionSummary[];
}

export interface VersionDetail extends VersionSummary {
  projectId: string;
  projectName: string;
  planId: string | null;
  input: DwellingInput | null;
  result: DwellingResult | null;
  diagram: string | null;
  materials: Materials | null;
  aiProposal: AiProposal | null;
  /** What the previous engine saved. */
  previous: {
    surfaces: { environment: string; areaM2: number }[];
    consumptions: {
      name: string;
      environment: string;
      watts: number;
      type?: string;
    }[];
    connectedVA: number;
    demandVA: number;
  } | null;
}
