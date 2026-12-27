import type { DwellingInput, DwellingResult, Issue, Materials } from './dwelling.types';

/** Changes the AI suggested, already checked by the engine. */
export interface AiProposal {
  createdAt: string;
  model: string;
  summary: string;
  changes: {
    /** Position in the equipment list of the version. */
    index: number;
    equipment: string;
    room: string;
    circuit: string;
    reason: string;
    issues: Issue[];
    result: { name: string; breaker: number; va: number } | null;
  }[];
}

export interface AiStatus {
  available: boolean;
  /** The data leaves this server. */
  external: boolean;
  left: number;
  limit: number;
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
  status: 'ACTIVE' | 'ARCHIVED';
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

export interface NewVersion {
  input: DwellingInput;
  note?: string;
  planId?: string;
}

export interface CreateProjectRequest {
  projectName: string;
  description?: string;
  version?: NewVersion;
}

export interface UpdateProjectRequest {
  projectName?: string;
  description?: string;
  status?: 'ACTIVE' | 'ARCHIVED';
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
