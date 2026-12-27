import apiClient from './client';
import type {
  PlanUploadResponse,
  ProcessingStatusResponse,
  PlanResultResponse,
  PlanListResponse,
  SpaceUpdateRequest,
  DetectedSpace,
  CadDrawing,
  PhotoSettings,
  OpeningEdits,
} from '../types/plan.types';

export const plansApi = {
  /** Slow only when the model was not prepared while reading the plan. */
  getModel3D: async (planId: string): Promise<import('../types/plan.types').Model3D> => {
    const response = await apiClient.get<import('../types/plan.types').Model3D>(
      `/drawings/${planId}/model3d`,
      { timeout: 300_000 },
    );
    return response.data;
  },

  /** Geometry, layers and sheets of a stored DXF/DWG plan. Slow only the first time. */
  getCadDrawing: async (planId: string): Promise<CadDrawing> => {
    const response = await apiClient.get<CadDrawing>(`/drawings/${planId}/cad`, {
      timeout: 300_000,
    });
    return response.data;
  },

  upload: async (
    file: File,
    projectId?: string,
    onProgress?: (percent: number) => void,
  ): Promise<PlanUploadResponse> => {
    const formData = new FormData();
    formData.append('file', file);
    if (projectId) formData.append('project_id', projectId);

    const response = await apiClient.post<PlanUploadResponse>('/plans/upload', formData, {
      // Let the browser/axios set multipart boundary (do NOT force Content-Type)
      headers: { 'Content-Type': undefined as unknown as string },
      timeout: 180_000,
      onUploadProgress: (event) => {
        if (!onProgress || !event.total) return;
        onProgress(Math.min(100, Math.round((event.loaded * 100) / event.total)));
      },
    });
    return response.data;
  },

  getStatus: async (planId: string): Promise<ProcessingStatusResponse> => {
    // Bypass HTTP cache (ETag/304): polling must always read the live body.
    const response = await apiClient.get<ProcessingStatusResponse>(
      `/plans/${planId}/status`,
      {
        headers: {
          'Cache-Control': 'no-cache',
          Pragma: 'no-cache',
        },
        // Avoid axios treating a bare 304 as empty data while phase stays "processing"
        params: { _t: Date.now() },
      },
    );
    return response.data;
  },

  getResult: async (planId: string): Promise<PlanResultResponse> => {
    const response = await apiClient.get<PlanResultResponse>(`/plans/${planId}/result`);
    return response.data;
  },

  list: async (params?: {
    page?: number;
    pageSize?: number;
    projectId?: string;
    status?: string;
  }): Promise<PlanListResponse> => {
    const searchParams = new URLSearchParams();
    if (params?.page) searchParams.set('page', String(params.page));
    if (params?.pageSize) searchParams.set('page_size', String(params.pageSize));
    if (params?.projectId) searchParams.set('project_id', params.projectId);
    if (params?.status) searchParams.set('status', params.status);

    const qs = searchParams.toString();
    const response = await apiClient.get<PlanListResponse>(`/plans${qs ? `?${qs}` : ''}`);
    return response.data;
  },

  updateSpace: async (
    planId: string,
    spaceId: string,
    data: SpaceUpdateRequest,
  ): Promise<DetectedSpace> => {
    const response = await apiClient.patch<DetectedSpace>(
      `/plans/${planId}/spaces/${spaceId}`,
      data,
    );
    return response.data;
  },

  /** Join spaces that are one room. */
  mergeSpaces: async (planId: string, spaceIds: string[]): Promise<DetectedSpace> => {
    const response = await apiClient.post<DetectedSpace>(`/plans/${planId}/spaces/merge`, {
      space_ids: spaceIds,
    });
    return response.data;
  },

  /** Divide a space along a line, in the coordinates of its outline. */
  splitSpace: async (
    planId: string,
    spaceId: string,
    line: { start: [number, number]; end: [number, number]; names: [string, string] },
  ): Promise<DetectedSpace[]> => {
    const response = await apiClient.post<DetectedSpace[]>(
      `/plans/${planId}/spaces/${spaceId}/split`,
      line,
    );
    return response.data;
  },

  getOpenings: async (planId: string): Promise<OpeningEdits> => {
    const response = await apiClient.get<OpeningEdits>(`/plans/${planId}/openings`);
    return response.data;
  },

  saveOpenings: async (planId: string, edits: OpeningEdits): Promise<void> => {
    await apiClient.put(`/plans/${planId}/openings`, edits);
  },

  /** Straighten a photo with four corners, in fractions of the uploaded picture. */
  straighten: async (planId: string, corners: [number, number][]): Promise<void> => {
    await apiClient.put(`/plans/${planId}/straighten`, { corners }, { timeout: 120_000 });
  },

  restorePhoto: async (planId: string): Promise<void> => {
    await apiClient.delete(`/plans/${planId}/straighten`);
  },

  delete: async (planId: string): Promise<void> => {
    await apiClient.delete(`/plans/${planId}`);
  },

  /** Get parsed drawing geometry for visualization (DXF/DWG/PDF). */
  getGeometry: async (planId: string): Promise<import('../types/plan.types').DrawingData> => {
    const response = await apiClient.get<import('../types/plan.types').DrawingData>(
      `/drawings/${planId}/geometry`,
      { timeout: 300_000 }, // 5 minutes for large DXF files
    );
    return response.data;
  },

  /** Corrected picture of a plan as a blob URL (caller must revokeObjectURL). */
  getImageObjectUrl: async (planId: string): Promise<string> => {
    const response = await apiClient.get<Blob>(`/plans/${planId}/image`, {
      responseType: 'blob',
    });
    return URL.createObjectURL(response.data);
  },

  /** Save what the user marked on a picture and read it again. */
  updatePhoto: async (planId: string, photo: PhotoSettings): Promise<void> => {
    await apiClient.put(`/plans/${planId}/photo`, photo);
  },

  /** Second sheet, with the turn and the size of the first (caller must revokeObjectURL). */
  getSecondSheetObjectUrl: async (planId: string): Promise<string> => {
    const response = await apiClient.get<Blob>(`/plans/${planId}/sheet/image`, {
      responseType: 'blob',
    });
    return URL.createObjectURL(response.data);
  },

  /** Add another photo of the same floors and read the plan again. */
  addSecondSheet: async (planId: string, file: File): Promise<void> => {
    const formData = new FormData();
    formData.append('file', file);
    await apiClient.post(`/plans/${planId}/sheet`, formData, {
      headers: { 'Content-Type': undefined as unknown as string },
      timeout: 180_000,
    });
  },

  removeSecondSheet: async (planId: string): Promise<void> => {
    await apiClient.delete(`/plans/${planId}/sheet`);
  },

  /** Download original file as a blob URL (caller must revokeObjectURL). */
  getDownloadObjectUrl: async (planId: string, original = false): Promise<string> => {
    const response = await apiClient.get<Blob>(`/plans/${planId}/download${original ? '?original=true' : ''}`, {
      responseType: 'blob',
    });
    return URL.createObjectURL(response.data);
  },
};
