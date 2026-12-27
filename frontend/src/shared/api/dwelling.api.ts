import apiClient from './client';
import type {
  Calculation,
  CatalogItem,
  DwellingInput,
  NormRule,
} from '../types/dwelling.types';

export type ReportFormat = 'pdf' | 'xlsx';

export const dwellingApi = {
  calculate: async (input: DwellingInput): Promise<Calculation> =>
    (await apiClient.post<Calculation>('/v1/dwelling/calculate', input)).data,

  report: async (title: string, format: ReportFormat, input: DwellingInput): Promise<Blob> =>
    (
      await apiClient.post<Blob>(
        '/v1/dwelling/report',
        { title, format, input },
        { responseType: 'blob' },
      )
    ).data,

  rules: async (): Promise<{ edition: string; rules: NormRule[] }> =>
    (await apiClient.get<{ edition: string; rules: NormRule[] }>('/v1/dwelling/rules')).data,

  /** Values that apply to every new calculation. Only administrators and engineers. */
  changeRules: async (change: {
    reason: string;
    rules: { code: string; value: number }[];
  }): Promise<{ edition: string; rules: NormRule[] }> =>
    (await apiClient.put<{ edition: string; rules: NormRule[] }>('/v1/dwelling/rules', change))
      .data,

  /** Without a price, the reference one is used again. */
  setMaterialPrice: async (code: string, price: number | null): Promise<void> => {
    await apiClient.put('/v1/dwelling/material-price', { code, price });
  },

  catalog: async (): Promise<CatalogItem[]> =>
    (await apiClient.get<CatalogItem[]>('/v1/dwelling/equipment')).data,

  addToCatalog: async (item: CatalogItem): Promise<CatalogItem[]> =>
    (await apiClient.post<CatalogItem[]>('/v1/dwelling/equipment', item)).data,

  removeFromCatalog: async (id: string): Promise<void> => {
    await apiClient.delete(`/v1/dwelling/equipment/${id}`);
  },
};
