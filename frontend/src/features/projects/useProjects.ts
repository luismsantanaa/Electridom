import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { projectsApi } from '@shared/api/projects.api';
import type {
  CreateProjectRequest,
  NewVersion,
  ProjectListParams,
  UpdateProjectRequest,
} from '@shared/types/project.types';

export function useProjects(params?: ProjectListParams) {
  return useQuery({
    queryKey: ['projects', 'list', params],
    queryFn: () => projectsApi.list(params),
  });
}

export function useProjectStats() {
  return useQuery({
    queryKey: ['projects', 'stats'],
    queryFn: () => projectsApi.stats(),
  });
}

export function useProject(projectId: string) {
  return useQuery({
    queryKey: ['projects', 'detail', projectId],
    queryFn: () => projectsApi.get(projectId),
    enabled: !!projectId,
  });
}

export function useVersion(projectId: string, versionId?: string) {
  return useQuery({
    queryKey: ['projects', 'version', projectId, versionId],
    queryFn: () => projectsApi.getVersion(projectId, versionId!),
    enabled: !!projectId && !!versionId,
    // A saved version never changes
    staleTime: Infinity,
  });
}

/** Every list, total and detail may show the change. */
function useProjectChange<V, R>(change: (variables: V) => Promise<R>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: change,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['projects'] }),
  });
}

export const useCreateProject = () =>
  useProjectChange((data: CreateProjectRequest) => projectsApi.create(data));

export const useUpdateProject = () =>
  useProjectChange(({ id, data }: { id: string; data: UpdateProjectRequest }) =>
    projectsApi.update(id, data),
  );

export const useDeleteProject = () =>
  useProjectChange((id: string) => projectsApi.delete(id));

export const useAddVersion = () =>
  useProjectChange(({ projectId, version }: { projectId: string; version: NewVersion }) =>
    projectsApi.addVersion(projectId, version),
  );
