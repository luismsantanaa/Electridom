import { Entity, Column, ManyToOne, JoinColumn, Index } from 'typeorm';
import { BaseAuditEntity } from '../../../common/entities/base-audit.entity';
import type {
  DwellingInput,
  DwellingResult,
} from '../../dwelling/engine/types';
import type { AiProposal } from '../ai-proposal';
import { Project } from './project.entity';

/**
 * A saved run. It never changes: another calculation is another version, so a new
 * formula does not alter what someone already delivered.
 */
@Entity({ name: 'project_versions' })
@Index(['project', 'versionNumber'], { unique: true })
export class ProjectVersion extends BaseAuditEntity {
  @Column({ type: 'int' })
  versionNumber: number;

  @ManyToOne(() => Project, (project) => project.versions)
  @JoinColumn({ name: 'project_id' })
  project: Project;

  /** Null in the versions saved before the complete run was stored. */
  @Column({ type: 'json', nullable: true })
  input: DwellingInput | null;

  @Column({ type: 'json', nullable: true })
  result: DwellingResult | null;

  /** Plan the rooms came from. It lives in the plan service. */
  @Column({ name: 'plan_id', type: 'uuid', nullable: true })
  planId: string | null;

  @Column({ name: 'ai_proposal', type: 'json', nullable: true })
  aiProposal: AiProposal | null;

  @Column({ type: 'varchar', length: 240, nullable: true })
  note?: string | null;

  // Only in the versions of the previous engine, kept as they were saved
  @Column('json', { nullable: true })
  inputSuperficies?: { environment: string; areaM2: number }[] | null;

  @Column('json', { nullable: true })
  inputConsumos?: { name: string; environment: string; watts: number }[] | null;

  @Column('json', { nullable: true })
  inputOpciones?: { tensionV?: number } | null;

  @Column('json', { nullable: true })
  outputCargasPorAmbiente?: unknown;

  @Column('json', { nullable: true })
  outputTotales?: {
    totalConectadaVA: number;
    demandaEstimadaVA: number;
  } | null;

  @Column('json', { nullable: true })
  outputPropuestaCircuitos?: unknown;

  @Column('json', { nullable: true, default: '[]' })
  outputWarnings?: string[] | null;

  @Column({ type: 'varchar', length: 200, nullable: true })
  rulesSignature?: string | null;
}
