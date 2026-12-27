import { useState, type FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useAddVersion, useCreateProject, useProjects } from '@features/projects/useProjects';
import type { NewVersion } from '@shared/types/project.types';
import { serverMessage } from '@shared/utils/download';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import Pick from './Pick';

interface SaveRunDialogProps {
  open: boolean;
  onClose: () => void;
  version: NewVersion;
  /** Project the data came from. */
  project?: { id: string; name: string };
  onSaved: (project: { id: string; name: string; version: number }) => void;
}

/** Most recent projects offered to save into. */
const MAX_PROJECTS = 100;

export default function SaveRunDialog({
  open,
  onClose,
  version,
  project,
  onSaved,
}: SaveRunDialogProps) {
  const [target, setTarget] = useState<'new' | 'existing'>(project ? 'existing' : 'new');
  const [name, setName] = useState('');
  const [projectId, setProjectId] = useState(project?.id ?? '');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const { data } = useProjects({ pageSize: MAX_PROJECTS, sort: 'updatedAt', order: 'desc' });
  const create = useCreateProject();
  const add = useAddVersion();
  const saving = create.isPending || add.isPending;

  const projects = (data?.data ?? []).map((p) => ({ value: p.projectId, label: p.projectName }));
  if (project && !projects.some((p) => p.value === project.id)) {
    projects.unshift({ value: project.id, label: project.name });
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    const saved = { ...version, note: note.trim() || undefined };
    try {
      if (target === 'new') {
        const created = await create.mutateAsync({ projectName: name.trim(), version: saved });
        onSaved({ id: created.projectId, name: created.projectName, version: 1 });
      } else {
        const added = await add.mutateAsync({ projectId, version: saved });
        onSaved({ id: projectId, name: added.projectName, version: added.versionNumber });
      }
      toast.success('Cálculo guardado');
    } catch (failure) {
      setError(await serverMessage(failure, 'No se pudo guardar el cálculo'));
    }
  };

  return (
    <Dialog open={open} onOpenChange={(value) => !value && onClose()}>
      <DialogContent>
        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Guardar cálculo</DialogTitle>
            <DialogDescription>
              Se guarda completo. Podrás reabrirlo, cambiarlo y compararlo.
            </DialogDescription>
          </DialogHeader>
          <Tabs value={target} onValueChange={(value) => setTarget(value as typeof target)}>
            <TabsList>
              <TabsTrigger value="new">Proyecto nuevo</TabsTrigger>
              <TabsTrigger value="existing" disabled={!projects.length}>
                Proyecto existente
              </TabsTrigger>
            </TabsList>
          </Tabs>
          {target === 'new' ? (
            <div className="space-y-2">
              <Label htmlFor="save-name">Nombre del proyecto</Label>
              <Input
                id="save-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={120}
                required
              />
            </div>
          ) : (
            <div className="space-y-2">
              <Label htmlFor="save-project">Proyecto</Label>
              <Pick
                id="save-project"
                value={projectId}
                options={projects}
                onChange={setProjectId}
                placeholder="Elige un proyecto"
              />
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="save-note">Nota (opcional)</Label>
            <Input
              id="save-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={240}
              placeholder="Qué cambió en esta versión"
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
            <Button
              type="submit"
              disabled={saving || (target === 'new' ? !name.trim() : !projectId)}
            >
              {saving && <Loader2 className="size-4 animate-spin" />}
              Guardar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
