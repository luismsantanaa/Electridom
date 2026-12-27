import { useState, type FormEvent } from 'react';
import { Archive, ArchiveRestore, ArrowLeft, Calculator, Loader2, Pencil } from 'lucide-react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import ReportButtons from '@features/calc/ReportButtons';
import RunResults from '@features/calc/RunResults';
import Pick from '@features/calc/Pick';
import { projectsApi } from '@shared/api/projects.api';
import DataTable from '@shared/components/DataTable';
import type { ProjectDetail, VersionDetail, VersionSummary } from '@shared/types/project.types';
import { serverMessage } from '@shared/utils/download';
import { wholeNumber } from '@shared/utils/dwelling-labels';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import AiProposal from './AiProposal';
import { compareVersions, isComplete } from './compare';
import { useProject, useUpdateProject, useVersion } from './useProjects';

const when = (date: string) =>
  new Date(date).toLocaleString('es-DO', { dateStyle: 'medium', timeStyle: 'short' });

function EditDialog({ project, onClose }: { project: ProjectDetail; onClose: () => void }) {
  const [name, setName] = useState(project.projectName);
  const [description, setDescription] = useState(project.description ?? '');
  const [error, setError] = useState('');
  const update = useUpdateProject();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    try {
      await update.mutateAsync({
        id: project.projectId,
        data: { projectName: name.trim(), description: description.trim() },
      });
      toast.success('Proyecto actualizado');
      onClose();
    } catch (failure) {
      setError(await serverMessage(failure, 'No se pudo actualizar el proyecto'));
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent aria-describedby={undefined}>
        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Editar proyecto</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="edit-name">Nombre</Label>
            <Input
              id="edit-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={120}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="edit-description">Descripción</Label>
            <Input
              id="edit-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={500}
            />
          </div>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" disabled={update.isPending || !name.trim()}>
              {update.isPending && <Loader2 className="size-4 animate-spin" />}
              Guardar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Comparison({
  version,
  others,
}: {
  version: VersionDetail;
  others: VersionSummary[];
}) {
  const [otherId, setOtherId] = useState('');
  const { data: other, isFetching } = useVersion(version.projectId, otherId || undefined);
  if (!isComplete(version) || !others.length) return null;
  const differences = other && isComplete(other) ? compareVersions(other, version) : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Comparar con otra versión</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <Pick
          label="Versión para comparar"
          className="w-full sm:w-80"
          value={otherId}
          placeholder="Elige una versión"
          options={others.map((v) => ({
            value: v.versionId,
            label: `v${v.versionNumber}${v.note ? `: ${v.note}` : ''}`,
          }))}
          onChange={setOtherId}
        />
        {isFetching && <Skeleton className="h-24 w-full" />}
        {differences &&
          (differences.length ? (
            <DataTable
              columns={[
                { label: 'Concepto' },
                { label: `v${other!.versionNumber}` },
                { label: `v${version.versionNumber}` },
              ]}
              rows={differences.map((d) => [d.concept, d.before, d.after])}
            />
          ) : (
            <p className="text-sm text-muted-foreground">No hay diferencias entre las dos.</p>
          ))}
      </CardContent>
    </Card>
  );
}

/** Versions of the previous engine: only what they saved. */
function PreviousVersion({
  version,
  complete,
}: {
  version: VersionDetail;
  /** The newest one with every result. */
  complete?: VersionSummary;
}) {
  const { previous } = version;
  if (!previous) return null;
  return (
    <div className="space-y-4">
      <Alert>
        <AlertDescription className="space-y-3">
          <p>
            Esta versión se calculó con el motor anterior, que no guardó circuitos ni protecciones:
            solo los espacios, los consumos y la demanda.
          </p>
          <div className="flex flex-wrap gap-2">
            {complete && (
              <Button asChild size="sm">
                <Link to={`/projects/${version.projectId}?version=${complete.versionNumber}`}>
                  Ver la versión {complete.versionNumber}, completa
                </Link>
              </Button>
            )}
            <Button asChild size="sm" variant={complete ? 'outline' : 'default'}>
              <Link
                to={`/calculator?projectId=${version.projectId}&versionId=${version.versionId}`}
              >
                <Calculator className="size-4" />
                Completar el cálculo
              </Link>
            </Button>
          </div>
        </AlertDescription>
      </Alert>
      <DataTable
        columns={[{ label: 'Dato' }, { label: 'Valor' }]}
        rows={[
          ['Carga conectada', `${wholeNumber(previous.connectedVA)} VA`],
          ['Demanda estimada', `${wholeNumber(previous.demandVA)} VA`],
        ]}
      />
      <DataTable
        columns={[{ label: 'Espacio' }, { label: 'Área (m²)', numeric: true }]}
        rows={previous.surfaces.map((s) => [s.environment, Number(s.areaM2).toFixed(2)])}
      />
      <DataTable
        columns={[{ label: 'Aparato' }, { label: 'Espacio' }, { label: 'Watts', numeric: true }]}
        rows={previous.consumptions.map((c) => [c.name, c.environment, wholeNumber(c.watts)])}
      />
    </div>
  );
}

export default function ProjectDetailPage() {
  const { projectId = '' } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const [editing, setEditing] = useState(false);
  const { data: project, isLoading, isError } = useProject(projectId);
  const update = useUpdateProject();

  // Newest first; the address can name an older one
  const versions = project?.versions ?? [];
  const selected =
    versions.find((v) => String(v.versionNumber) === searchParams.get('version')) ?? versions[0];
  const version = useVersion(projectId, selected?.versionId);
  const archived = project?.status === 'ARCHIVED';

  const toggleArchived = async () => {
    try {
      await update.mutateAsync({
        id: projectId,
        data: { status: archived ? 'ACTIVE' : 'ARCHIVED' },
      });
      toast.success(archived ? 'Proyecto restaurado' : 'Proyecto archivado');
    } catch {
      toast.error('No se pudo cambiar el estado del proyecto');
    }
  };

  return (
    <div className="space-y-6 motion-safe:animate-[fadeIn_200ms_ease-out]">
      <Button asChild variant="ghost" size="sm">
        <Link to="/projects">
          <ArrowLeft className="size-4" />
          Proyectos
        </Link>
      </Button>

      {isLoading && (
        <div className="space-y-4" role="status" aria-label="Cargando proyecto">
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      )}

      {isError && (
        <Alert variant="destructive">
          <AlertDescription>No se pudo cargar el proyecto.</AlertDescription>
        </Alert>
      )}

      {project && (
        <>
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="text-2xl font-bold tracking-tight text-foreground">
                  {project.projectName}
                </h1>
                <Badge variant={archived ? 'secondary' : 'default'}>
                  {archived ? 'Archivado' : 'Activo'}
                </Badge>
              </div>
              {project.description && (
                <p className="text-sm text-muted-foreground">{project.description}</p>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>
                <Pencil className="size-4" />
                Editar
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={update.isPending}
                onClick={() => void toggleArchived()}
              >
                {archived ? <ArchiveRestore className="size-4" /> : <Archive className="size-4" />}
                {archived ? 'Restaurar' : 'Archivar'}
              </Button>
            </div>
          </div>

          {selected ? (
            <>
              <div className="flex flex-col gap-3 rounded-lg border border-border p-4 lg:flex-row lg:items-end lg:justify-between">
                <div className="space-y-2">
                  <Label htmlFor="project-version">Versión</Label>
                  <Pick
                    id="project-version"
                    className="w-full sm:w-96"
                    value={String(selected.versionNumber)}
                    options={versions.map((v) => ({
                      value: String(v.versionNumber),
                      label: `v${v.versionNumber}${v.note ? `: ${v.note}` : ''}`,
                    }))}
                    onChange={(value) => setSearchParams({ version: value }, { replace: true })}
                  />
                  <p className="text-xs text-muted-foreground">
                    Guardada el {when(selected.createdAt)}
                  </p>
                </div>
                {!selected.legacy && (
                  <div className="flex flex-wrap gap-2">
                    <ReportButtons
                      title={`${project.projectName} v${selected.versionNumber}`}
                      request={(format) =>
                        projectsApi.versionReport(projectId, selected.versionId, format)
                      }
                    />
                    <Button asChild size="sm">
                      <Link
                        to={`/calculator?projectId=${projectId}&versionId=${selected.versionId}`}
                      >
                        <Calculator className="size-4" />
                        Abrir en la Calculadora
                      </Link>
                    </Button>
                  </div>
                )}
              </div>

              {version.isLoading && <Skeleton className="h-64 w-full" />}
              {version.isError && (
                <Alert variant="destructive">
                  <AlertDescription>No se pudo cargar esta versión.</AlertDescription>
                </Alert>
              )}
              {version.data &&
                (isComplete(version.data) ? (
                  <>
                    <RunResults
                      key={version.data.versionId}
                      title={project.projectName}
                      input={version.data.input}
                      result={version.data.result}
                      diagram={version.data.diagram ?? ''}
                      materials={version.data.materials}
                    />
                    <AiProposal key={`ai-${version.data.versionId}`} version={version.data} />
                    <Comparison
                      key={`compare-${version.data.versionId}`}
                      version={version.data}
                      others={versions.filter(
                        (v) => !v.legacy && v.versionId !== selected.versionId,
                      )}
                    />
                  </>
                ) : (
                  <PreviousVersion
                    version={version.data}
                    complete={versions.find((v) => !v.legacy)}
                  />
                ))}
            </>
          ) : (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Este proyecto no tiene cálculos guardados</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  Haz un cálculo en la Calculadora y guárdalo en este proyecto.
                </p>
                <Button asChild variant="outline">
                  <Link to="/calculator">
                    <Calculator className="size-4" />
                    Ir a la Calculadora
                  </Link>
                </Button>
              </CardContent>
            </Card>
          )}
          {editing && <EditDialog project={project} onClose={() => setEditing(false)} />}
        </>
      )}
    </div>
  );
}
