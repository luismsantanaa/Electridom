import apiClient from './client';
import type { ReportFormat } from './dwelling.api';
import type {
  AiProposal,
  AiStatus,
  CreateProjectRequest,
  NewVersion,
  ProjectDetail,
  ProjectListParams,
  ProjectListResponse,
  ProjectStats,
  UpdateProjectRequest,
  VersionDetail,
} from '../types/project.types';

const BASE = '/v1/projects';

export const projectsApi = {
  stats: async (): Promise<ProjectStats> =>
    (await apiClient.get<ProjectStats>(`${BASE}/stats`)).data,

  list: async (params?: ProjectListParams): Promise<ProjectListResponse> => {
    const search = new URLSearchParams();
    if (params?.page) search.set('page', String(params.page));
    if (params?.pageSize) search.set('pageSize', String(params.pageSize));
    if (params?.q) search.set('q', params.q);
    if (params?.sort) search.set('sort', params.sort);
    if (params?.order) search.set('order', params.order);
    if (params?.includeArchived) search.set('includeArchived', 'true');
    const query = search.toString();
    return (await apiClient.get<ProjectListResponse>(`${BASE}${query ? `?${query}` : ''}`)).data;
  },

  get: async (projectId: string): Promise<ProjectDetail> =>
    (await apiClient.get<ProjectDetail>(`${BASE}/${projectId}`)).data,

  create: async (data: CreateProjectRequest): Promise<ProjectDetail> =>
    (await apiClient.post<ProjectDetail>(BASE, data)).data,

  update: async (projectId: string, data: UpdateProjectRequest): Promise<ProjectDetail> =>
    (await apiClient.patch<ProjectDetail>(`${BASE}/${projectId}`, data)).data,

  delete: async (projectId: string): Promise<void> => {
    await apiClient.delete(`${BASE}/${projectId}`);
  },

  addVersion: async (projectId: string, version: NewVersion): Promise<VersionDetail> =>
    (await apiClient.post<VersionDetail>(`${BASE}/${projectId}/versions`, version)).data,

  getVersion: async (projectId: string, versionId: string): Promise<VersionDetail> =>
    (await apiClient.get<VersionDetail>(`${BASE}/${projectId}/versions/${versionId}`)).data,

  aiStatus: async (): Promise<AiStatus> =>
    (await apiClient.get<AiStatus>(`${BASE}/ai-status`)).data,

  askAi: async (projectId: string, versionId: string): Promise<AiProposal> =>
    (await apiClient.post<AiProposal>(`${BASE}/${projectId}/versions/${versionId}/ai-proposal`))
      .data,

  versionReport: async (
    projectId: string,
    versionId: string,
    format: ReportFormat,
  ): Promise<Blob> =>
    (
      await apiClient.get<Blob>(
        `${BASE}/${projectId}/versions/${versionId}/report?format=${format}`,
        { responseType: 'blob' },
      )
    ).data,
};
