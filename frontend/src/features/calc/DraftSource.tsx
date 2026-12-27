import { Eye, FolderKanban } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useProjects } from '@features/projects/useProjects';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { type Draft, hasWork } from './draft';
import Pick from './Pick';

/** Most recent projects offered to open. */
const MAX_PROJECTS = 100;

interface DraftSourceProps {
  draft: Draft;
  /** Missing while the results are on the page. */
  onOpen?: (projectId: string, versionId: string) => void;
}

/** Which project the data on the page belongs to, and the way to open another. */
export default function DraftSource({ draft, onOpen }: DraftSourceProps) {
  const { project, input } = draft;
  const { data } = useProjects({ pageSize: MAX_PROJECTS, sort: 'updatedAt', order: 'desc' });
  const calculated = (data?.data ?? []).filter((p) => p.latestVersion);
  const working = hasWork(draft);

  return (
    <section
      aria-label="Proyecto de estos datos"
      className="flex flex-col gap-4 rounded-lg border border-border p-4 lg:flex-row lg:items-end lg:justify-between"
    >
      <div className="space-y-1">
        <p className="flex flex-wrap items-center gap-2 font-semibold">
          <FolderKanban className="size-4 text-primary" aria-hidden />
          {project ? (
            <Link
              to={`/projects/${project.id}?version=${project.version}`}
              className="text-primary underline-offset-4 hover:underline"
            >
              {project.name}, versión {project.version}
            </Link>
          ) : (
            <span>Sin proyecto</span>
          )}
          {working && (
            <Badge variant={draft.saved ? 'outline' : 'secondary'}>
              {draft.saved ? 'Sin cambios' : 'Con cambios sin guardar'}
            </Badge>
          )}
        </p>
        <p className="text-sm text-muted-foreground">
          {working
            ? `${input.rooms.length} ambientes y ${input.equipment.length} equipos. `
            : 'Empieza un cálculo nuevo o abre un proyecto guardado. '}
          {working && !project && 'Es un borrador de este navegador: guárdalo en un proyecto.'}
        </p>
        {project && draft.saved && (
          <Button asChild variant="outline" size="sm" className="mt-2">
            <Link to={`/projects/${project.id}?version=${project.version}`}>
              <Eye className="size-4" />
              Ver sus cálculos
            </Link>
          </Button>
        )}
        {draft.completing && (
          <p className="max-w-prose text-sm text-amber-700 dark:text-amber-400">
            La versión anterior no guardaba el servicio, los pisos ni la conexión de los equipos.
            Se asumió 120/240 V, piso 1 y aires a 240 V. Revísalos, calcula y guarda.
          </p>
        )}
      </div>
      {onOpen && calculated.length > 0 && (
        <div className="space-y-2">
          <Label htmlFor="open-project">Abrir un proyecto</Label>
          <Pick
            id="open-project"
            className="w-full sm:w-80"
            value=""
            placeholder="Elige un proyecto"
            options={calculated.map((p) => ({
              value: p.projectId,
              label: `${p.projectName} (v${p.latestVersion!.versionNumber})`,
            }))}
            onChange={(id) =>
              onOpen(id, calculated.find((p) => p.projectId === id)!.latestVersion!.versionId)
            }
          />
        </div>
      )}
    </section>
  );
}
