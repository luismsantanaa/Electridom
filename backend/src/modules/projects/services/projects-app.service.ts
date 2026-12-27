import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, DataSource, IsNull, Repository } from 'typeorm';
import { DwellingService } from '../../dwelling/dwelling.service';
import { MaterialsService } from '../../dwelling/materials/materials.service';
import { oneLineDiagram } from '../../dwelling/report/one-line-diagram';
import { ReportService } from '../../dwelling/report/report.service';
import type { ReportFormat } from '../../dwelling/dtos/dwelling-input.dto';
import {
  CreateProjectDto,
  CreateVersionDto,
  ListProjectsDto,
  ProjectDetail,
  ProjectSummary,
  UpdateProjectDto,
  VersionDetail,
  VersionSummary,
} from '../dtos/project.dto';
import { Project, ProjectStatus } from '../entities/project.entity';
import { ProjectVersion } from '../entities/project-version.entity';

const MAX_VERSIONS = 200;

const SORT_COLUMNS = {
  projectName: 'project.name',
  createdAt: 'project.creationDate',
  updatedAt: 'project.updateDate',
  status: 'project.status',
} as const;

/** Projects of the user, and the ones created before projects had an owner. */
const visible = (ownerId: string) =>
  new Brackets((where) =>
    where
      .where('project.ownerId = :ownerId', { ownerId })
      .orWhere('project.ownerId IS NULL'),
  );

@Injectable()
export class ProjectsAppService {
  constructor(
    @InjectRepository(Project)
    private readonly projects: Repository<Project>,
    @InjectRepository(ProjectVersion)
    private readonly versions: Repository<ProjectVersion>,
    private readonly dwellingService: DwellingService,
    private readonly reportService: ReportService,
    private readonly materialsService: MaterialsService,
    private readonly dataSource: DataSource,
  ) {}

  async create(ownerId: string, dto: CreateProjectDto): Promise<ProjectDetail> {
    await this.requireFreeName(ownerId, dto.projectName);
    // Calculated first: a run that fails must not leave an empty project
    const result = dto.version
      ? await this.dwellingService.calculate(dto.version.input)
      : null;
    const project = await this.dataSource.transaction(async (manager) => {
      const saved = await manager.save(
        manager.create(Project, {
          name: dto.projectName,
          description: dto.description,
          status: ProjectStatus.ACTIVE,
          ownerId,
        }),
      );
      if (dto.version && result) {
        await manager.save(
          manager.create(ProjectVersion, {
            project: saved,
            versionNumber: 1,
            input: dto.version.input,
            result,
            planId: dto.version.planId ?? null,
            note: dto.version.note,
          }),
        );
      }
      return saved;
    });
    return this.get(ownerId, project.id);
  }

  async list(ownerId: string, params: ListProjectsDto) {
    const query = this.projects
      .createQueryBuilder('project')
      .where(visible(ownerId))
      .orderBy(
        SORT_COLUMNS[params.sort ?? 'createdAt'],
        params.order === 'asc' ? 'ASC' : 'DESC',
      )
      .skip((params.page - 1) * params.pageSize)
      .take(params.pageSize);
    if (params.includeArchived !== 'true') {
      query.andWhere('project.status = :status', {
        status: ProjectStatus.ACTIVE,
      });
    }
    if (params.q) {
      query.andWhere(
        '(project.name ILIKE :text OR project.description ILIKE :text)',
        { text: `%${params.q}%` },
      );
    }
    const [projects, total] = await query.getManyAndCount();
    const latest = await this.summaries(projects.map((p) => p.id));
    return {
      data: projects.map((p) => this.toSummary(p, latest.get(p.id)?.[0])),
      total,
      page: params.page,
      pageSize: params.pageSize,
      totalPages: Math.ceil(total / params.pageSize),
    };
  }

  async stats(ownerId: string) {
    const active = () =>
      this.projects
        .createQueryBuilder('project')
        .where(visible(ownerId))
        .andWhere('project.status = :status', { status: ProjectStatus.ACTIVE });
    const [activeProjects, calculationsDone] = await Promise.all([
      active().getCount(),
      active().innerJoin('project.versions', 'version').getCount(),
    ]);
    return { activeProjects, calculationsDone };
  }

  async get(ownerId: string, projectId: string): Promise<ProjectDetail> {
    const project = await this.find(ownerId, projectId);
    const versions = (await this.summaries([project.id])).get(project.id) ?? [];
    return { ...this.toSummary(project, versions[0]), versions };
  }

  async update(
    ownerId: string,
    projectId: string,
    dto: UpdateProjectDto,
  ): Promise<ProjectDetail> {
    const project = await this.find(ownerId, projectId);
    if (dto.projectName && dto.projectName !== project.name) {
      await this.requireFreeName(ownerId, dto.projectName);
      project.name = dto.projectName;
    }
    if (dto.description !== undefined) project.description = dto.description;
    if (dto.status) project.status = dto.status;
    await this.projects.save(project);
    return this.get(ownerId, projectId);
  }

  async remove(ownerId: string, projectId: string): Promise<void> {
    const project = await this.find(ownerId, projectId);
    await this.dataSource.transaction(async (manager) => {
      await manager.delete(ProjectVersion, { project: { id: project.id } });
      await manager.delete(Project, { id: project.id });
    });
  }

  async addVersion(
    ownerId: string,
    projectId: string,
    dto: CreateVersionDto,
  ): Promise<VersionDetail> {
    const project = await this.find(ownerId, projectId);
    if (project.status === ProjectStatus.ARCHIVED) {
      throw new BadRequestException(
        'El proyecto está archivado. Restáuralo para guardar otra versión.',
      );
    }
    const result = await this.dwellingService.calculate(dto.input);
    const saved = await this.dataSource.transaction(async (manager) => {
      // Two saves at once must not take the same number
      await manager.findOne(Project, {
        where: { id: project.id },
        lock: { mode: 'pessimistic_write' },
      });
      const last = await manager.maximum(ProjectVersion, 'versionNumber', {
        project: { id: project.id },
      });
      if ((last ?? 0) >= MAX_VERSIONS) {
        throw new BadRequestException(
          `El proyecto llegó al máximo de ${MAX_VERSIONS} versiones`,
        );
      }
      return manager.save(
        manager.create(ProjectVersion, {
          project: { id: project.id },
          versionNumber: (last ?? 0) + 1,
          input: dto.input,
          result,
          planId: dto.planId ?? null,
          note: dto.note,
        }),
      );
    });
    await this.projects.update(project.id, { updateDate: () => 'now()' });
    return this.getVersion(ownerId, projectId, saved.id);
  }

  async getVersion(
    ownerId: string,
    projectId: string,
    versionId: string,
  ): Promise<VersionDetail> {
    const { project, version } = await this.findVersion(
      ownerId,
      projectId,
      versionId,
    );
    const { input, result } = version;
    return {
      ...summaryOf(version),
      projectId: project.id,
      projectName: project.name,
      planId: version.planId,
      input,
      result,
      diagram:
        input && result
          ? oneLineDiagram(project.name, input.service, result)
          : null,
      materials:
        input && result
          ? await this.materialsService.of(ownerId, input, result)
          : null,
      aiProposal: version.aiProposal,
      previous: version.outputTotales
        ? {
            surfaces: version.inputSuperficies ?? [],
            consumptions: version.inputConsumos ?? [],
            connectedVA: version.outputTotales.totalConectadaVA,
            demandVA: version.outputTotales.demandaEstimadaVA,
          }
        : null,
    };
  }

  async report(
    ownerId: string,
    projectId: string,
    versionId: string,
    format: ReportFormat,
  ) {
    const { project, version } = await this.findVersion(
      ownerId,
      projectId,
      versionId,
    );
    if (!version.input || !version.result) {
      throw new BadRequestException(
        'Esta versión es del motor anterior y no guarda la corrida completa',
      );
    }
    return this.reportService.create(
      {
        title: project.name,
        subtitle: `Versión ${version.versionNumber}${version.note ? `: ${version.note}` : ''}`,
        input: version.input,
        result: version.result,
        materials: await this.materialsService.of(
          ownerId,
          version.input,
          version.result,
        ),
      },
      format,
    );
  }

  async findVersion(ownerId: string, projectId: string, versionId: string) {
    const project = await this.find(ownerId, projectId);
    const version = await this.versions.findOne({
      where: { id: versionId, project: { id: projectId } },
    });
    if (!version) throw new NotFoundException('La versión no existe');
    return { project, version };
  }

  /** Someone else's project answers the same as one that does not exist. */
  private async find(ownerId: string, projectId: string): Promise<Project> {
    const project = await this.projects.findOne({
      where: [
        { id: projectId, ownerId },
        { id: projectId, ownerId: IsNull() },
      ],
    });
    if (!project) throw new NotFoundException('El proyecto no existe');
    return project;
  }

  private async requireFreeName(ownerId: string, name: string): Promise<void> {
    const taken = await this.projects
      .createQueryBuilder('project')
      .where(visible(ownerId))
      .andWhere('project.name = :name', { name })
      .getExists();
    if (taken) {
      throw new ConflictException(`Ya tienes un proyecto llamado "${name}"`);
    }
  }

  /** Versions of each project, newest first, without their documents. */
  private async summaries(
    projectIds: string[],
  ): Promise<Map<string, VersionSummary[]>> {
    const byProject = new Map<string, VersionSummary[]>();
    if (!projectIds.length) return byProject;
    const rows = await this.versions
      .createQueryBuilder('v')
      .select('v.id', 'id')
      .addSelect('v.project_id', 'projectId')
      .addSelect('v.versionNumber', 'versionNumber')
      .addSelect('v.creationDate', 'creationDate')
      .addSelect('v.note', 'note')
      .addSelect('v.input IS NULL', 'legacy')
      .addSelect(
        `COALESCE((v.result #>> '{demand,demandVA}')::float, (v."outputTotales" ->> 'demandaEstimadaVA')::float)`,
        'demandVA',
      )
      .where('v.project_id IN (:...projectIds)', { projectIds })
      .orderBy('v.versionNumber', 'DESC')
      .getRawMany<{
        id: string;
        projectId: string;
        versionNumber: number;
        creationDate: Date;
        note: string | null;
        legacy: boolean;
        demandVA: number | null;
      }>();
    for (const row of rows) {
      const list = byProject.get(row.projectId) ?? [];
      list.push({
        versionId: row.id,
        versionNumber: row.versionNumber,
        createdAt: row.creationDate.toISOString(),
        note: row.note,
        demandVA: row.demandVA,
        legacy: row.legacy,
      });
      byProject.set(row.projectId, list);
    }
    return byProject;
  }

  private toSummary(
    project: Project,
    latestVersion?: VersionSummary,
  ): ProjectSummary {
    return {
      projectId: project.id,
      projectName: project.name,
      description: project.description ?? null,
      status: project.status,
      createdAt: project.creationDate.toISOString(),
      updatedAt: project.updateDate.toISOString(),
      latestVersion,
    };
  }
}

const summaryOf = (version: ProjectVersion): VersionSummary => ({
  versionId: version.id,
  versionNumber: version.versionNumber,
  createdAt: version.creationDate.toISOString(),
  note: version.note ?? null,
  demandVA:
    version.result?.demand.demandVA ??
    version.outputTotales?.demandaEstimadaVA ??
    null,
  legacy: !version.input,
});
