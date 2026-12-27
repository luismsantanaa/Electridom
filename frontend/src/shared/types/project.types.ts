import type { Consumption } from './calc.types';

export interface ProjectSurface {
  environment: string;
  areaM2: number;
}

export interface ProjectConsumption {
  name: string;
  environment: string;
  watts: number;
  factorUso?: number;
  /** Sets the demand factor; a household appliance when missing. */
  type?: Consumption['type'];
  /** Power factor; 0.9 when missing. */
  fp?: number;
}

export interface ProjectOptions {
  tensionV?: number;
  monofasico?: boolean;
  ruleSetId?: string;
}

export interface CreateProjectRequest {
  projectName: string;
  description?: string;
  surfaces: ProjectSurface[];
  consumptions: ProjectConsumption[];
  opciones?: ProjectOptions;
  computeNow?: boolean;
}

export interface ProjectLatestVersion {
  versionId: string;
  versionNumber: number;
  createdAt: string;
}

export interface ProjectSummary {
  projectId: string;
  projectName: string;
  status: 'ACTIVE' | 'ARCHIVED';
  createdAt: string;
  updatedAt: string;
  latestVersion?: ProjectLatestVersion;
  description?: string;
}

export interface ProjectEnvironmentLoad {
  environment: string;
  iluminacionVA: number;
  tomasVA: number;
  cargasFijasVA: number;
  totalVA: number;
}

export interface ProjectVersionDetail {
  versionId: string;
  versionNumber: number;
  createdAt: string;
  note?: string | null;
  input: {
    surfaces: ProjectSurface[];
    consumptions: ProjectConsumption[];
    opciones?: ProjectOptions | null;
  };
  output: {
    cargasPorAmbiente: ProjectEnvironmentLoad[];
    totales: { totalConectadaVA: number; demandaEstimadaVA: number };
    warnings: string[];
  };
}

/** A project with every saved calculation, oldest version first. */
export interface ProjectExport {
  project: ProjectSummary;
  versions: ProjectVersionDetail[];
}

export interface ProjectListResponse {
  data: ProjectSummary[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface ProjectStats {
  activeProjects: number;
  calculationsDone: number;
}

export interface ProjectListParams {
  page?: number;
  pageSize?: number;
  q?: string;
  sort?: string;
  order?: 'asc' | 'desc';
  includeArchived?: boolean;
}
