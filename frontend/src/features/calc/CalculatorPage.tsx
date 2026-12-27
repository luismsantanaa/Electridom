import { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowLeft, Eraser, Loader2, Save } from 'lucide-react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { dwellingApi } from '@shared/api/dwelling.api';
import { plansApi } from '@shared/api/plans.api';
import { projectsApi } from '@shared/api/projects.api';
import type { Calculation, DwellingInput } from '@shared/types/dwelling.types';
import { serverMessage } from '@shared/utils/download';
import { planRooms } from '@shared/utils/plan-rooms';
import { fromPrevious } from '@shared/utils/previous-run';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  type Draft,
  emptyDraft,
  hasUnsavedWork,
  hasWork,
  readDraft,
  storeDraft,
} from './draft';
import DraftSource from './DraftSource';
import DwellingForm from './DwellingForm';
import ReportButtons from './ReportButtons';
import RunResults from './RunResults';
import SaveRunDialog from './SaveRunDialog';

/** What the address asks to open: a plan or a saved version. */
async function openSource(params: URLSearchParams): Promise<Draft | null> {
  const planId = params.get('planId');
  const projectId = params.get('projectId');
  const versionId = params.get('versionId');
  if (projectId && versionId) {
    const version = await projectsApi.getVersion(projectId, versionId);
    const input = version.input ?? (version.previous && fromPrevious(version.previous));
    if (!input) throw new Error('Nothing saved');
    // The plan still knows where the rooms are
    const places = version.planId
      ? await plansApi
          .getResult(version.planId)
          .then((plan) => planRooms(plan.spaces).places)
          .catch(() => ({}))
      : {};
    return {
      ...emptyDraft(),
      input,
      places,
      planId: version.planId ?? undefined,
      project: { id: projectId, name: version.projectName, version: version.versionNumber },
      saved: !!version.input,
      completing: !version.input,
    };
  }
  if (planId) {
    const { rooms, excluded, places } = planRooms((await plansApi.getResult(planId)).spaces);
    const draft = emptyDraft();
    return { ...draft, input: { ...draft.input, rooms }, excluded, places, planId };
  }
  return null;
}

const sourceName = (params: URLSearchParams) =>
  params.get('planId') ? 'el plano' : 'el proyecto guardado';

/** Names and spaces at the ends do not matter to the user, but they do to the server. */
const clean = (input: DwellingInput): DwellingInput => ({
  ...input,
  rooms: input.rooms.map((r) => ({ ...r, name: r.name.trim() })),
  equipment: input.equipment.map((e) => ({ ...e, name: e.name.trim() })),
});

export default function CalculatorPage() {
  const [params, setParams] = useSearchParams();
  const { state } = useLocation() as { state: { resume?: boolean } | null };
  const [draft, setDraft] = useState<Draft>(
    () => (state?.resume && readDraft()) || emptyDraft(),
  );
  /** Work left from another visit: it is offered, never shown as if it were chosen. */
  const [pending, setPending] = useState<Draft | null>(() => {
    const left = state?.resume ? null : readDraft();
    return left && hasUnsavedWork(left) ? left : null;
  });
  const [run, setRun] = useState<{ input: DwellingInput; calculation: Calculation } | null>(null);
  const [saving, setSaving] = useState(false);
  const [resolved, setResolved] = useState(() => !params.toString());
  const top = useRef<HTMLDivElement>(null);

  const source = useQuery({
    queryKey: ['calculator-source', params.toString()],
    queryFn: () => openSource(params),
    enabled: !resolved,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });

  useEffect(() => {
    if (!pending) storeDraft(draft);
  }, [draft, pending]);

  const start = useCallback(
    (next: Draft | null) => {
      if (next) {
        setDraft(next);
        setRun(null);
        setPending(null);
      }
      setResolved(true);
      // Reloading the page must continue the draft, not open the source again
      setParams({}, { replace: true });
    },
    [setParams],
  );

  const change = useCallback(
    (update: (current: Draft) => Draft) => setDraft((d) => ({ ...update(d), saved: false })),
    [],
  );

  const openProject = (projectId: string, versionId: string) => {
    setResolved(false);
    setParams({ projectId, versionId }, { replace: true });
  };

  // Nothing to lose: open it without asking
  const opened = source.data;
  const work = pending ?? draft;
  const conflict = !resolved && !!opened && hasUnsavedWork(work);
  useEffect(() => {
    if (!resolved && opened && !hasUnsavedWork(work)) start(opened);
  }, [resolved, opened, work, start]);

  const calculate = useMutation({
    mutationFn: async (input: DwellingInput) => {
      try {
        return { input, calculation: await dwellingApi.calculate(input) };
      } catch (error) {
        throw new Error(await serverMessage(error, 'No se pudo calcular. Intenta de nuevo.'), {
          cause: error,
        });
      }
    },
    onSuccess: (result) => {
      setRun(result);
      top.current?.scrollIntoView?.({ block: 'start' });
    },
  });

  const title = draft.project?.name ?? 'Vivienda';

  return (
    <div ref={top} className="space-y-6 motion-safe:animate-[fadeIn_200ms_ease-out]">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Calculadora Eléctrica
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Instalación completa de una vivienda según el NEC 2023
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {run ? (
            <>
              <Button type="button" variant="outline" size="sm" onClick={() => setRun(null)}>
                <ArrowLeft className="size-4" />
                Cambiar datos
              </Button>
              <ReportButtons
                title={title}
                request={(format) => dwellingApi.report(title, format, run.input)}
              />
              <Button type="button" size="sm" onClick={() => setSaving(true)}>
                <Save className="size-4" />
                Guardar
              </Button>
            </>
          ) : (
            hasWork(draft) &&
            resolved && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setDraft(emptyDraft())}
              >
                <Eraser className="size-4" />
                Empezar de nuevo
              </Button>
            )
          )}
        </div>
      </div>

      {resolved && <DraftSource draft={draft} onOpen={run ? undefined : openProject} />}

      {source.isError && !resolved && (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center gap-3">
            No se pudo abrir {sourceName(params)}.
            <Button type="button" variant="outline" size="sm" onClick={() => start(null)}>
              Continuar sin él
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {!resolved && source.isLoading && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Loader2 className="size-4 animate-spin" />
          Abriendo {sourceName(params)}…
        </p>
      )}

      {conflict && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Tienes un cálculo sin guardar</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">
              {work.project ? `Viene de ${work.project.name}. ` : ''}Tiene{' '}
              {work.input.rooms.length} ambientes y {work.input.equipment.length} equipos. Si
              abres {sourceName(params)}, se pierde.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => start(pending)}>
                Seguir con lo que tenía
              </Button>
              <Button type="button" size="sm" onClick={() => start(opened)}>
                Abrir {sourceName(params)}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {resolved && pending && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Dejaste un cálculo sin guardar</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">
              {pending.project
                ? `Es de ${pending.project.name}, con cambios. `
                : 'No es de ningún proyecto. '}
              Tiene {pending.input.rooms.length} ambientes y {pending.input.equipment.length}{' '}
              equipos.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" onClick={() => start(pending)}>
                Continuarlo
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => setPending(null)}>
                Descartarlo y empezar de nuevo
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {resolved && !pending && !run && (
        <>
          {calculate.isError && (
            <Alert variant="destructive">
              <AlertDescription>{calculate.error.message}</AlertDescription>
            </Alert>
          )}
          <DwellingForm
            draft={draft}
            onChange={change}
            onSubmit={() => calculate.mutate(clean(draft.input))}
            calculating={calculate.isPending}
          />
        </>
      )}

      {resolved && run && (
        <RunResults
          title={title}
          input={run.input}
          result={run.calculation.result}
          diagram={run.calculation.diagram}
          materials={run.calculation.materials}
        />
      )}

      {run && saving && (
        <SaveRunDialog
          open
          onClose={() => setSaving(false)}
          version={{ input: run.input, planId: draft.planId }}
          project={draft.project}
          onSaved={(project) => {
            setSaving(false);
            setDraft((d) => ({ ...d, project, saved: true, completing: false }));
          }}
        />
      )}
    </div>
  );
}
