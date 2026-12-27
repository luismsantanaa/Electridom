import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Sparkles } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { type Draft, emptyDraft, hasWork, readDraft, storeDraft } from '@features/calc/draft';
import { projectsApi } from '@shared/api/projects.api';
import type { AiProposal as Proposal, VersionDetail } from '@shared/types/project.types';
import type { DwellingInput } from '@shared/types/dwelling.types';
import { serverMessage } from '@shared/utils/download';
import { wholeNumber } from '@shared/utils/dwelling-labels';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';

interface AiProposalProps {
  version: VersionDetail & { input: DwellingInput };
}

/** Circuit of the calculation that has the equipment now. */
function currentCircuit(version: VersionDetail, change: Proposal['changes'][number]): string {
  const circuit = version.result?.circuits.find((c) =>
    c.loads.some((l) => l.room === change.room && l.name.startsWith(change.equipment)),
  );
  return circuit ? `${circuit.name}, ${circuit.breaker} A` : '—';
}

export default function AiProposal({ version }: AiProposalProps) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [accepted, setAccepted] = useState<number[]>([]);
  const [replacing, setReplacing] = useState(false);
  const { data: status } = useQuery({ queryKey: ['ai-status'], queryFn: projectsApi.aiStatus });
  const ask = useMutation({
    mutationFn: async () => {
      try {
        return await projectsApi.askAi(version.projectId, version.versionId);
      } catch (error) {
        throw new Error(await serverMessage(error, 'No se pudo consultar a la IA'), {
          cause: error,
        });
      }
    },
    onSuccess: (proposal) => {
      setAccepted([]);
      queryClient.setQueryData<VersionDetail>(
        ['projects', 'version', version.projectId, version.versionId],
        (old) => old && { ...old, aiProposal: proposal },
      );
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['ai-status'] }),
  });

  const proposal = version.aiProposal;
  const breaks = (change: Proposal['changes'][number]) =>
    change.issues.some((i) => i.severity === 'error');

  const open = () => {
    const labels = new Map(
      (proposal?.changes ?? [])
        .filter((c) => accepted.includes(c.index))
        .map((c) => [c.index, c.circuit]),
    );
    const draft: Draft = {
      ...emptyDraft(),
      input: {
        ...version.input,
        equipment: version.input.equipment.map((item, index) =>
          labels.has(index) ? { ...item, circuit: labels.get(index) || undefined } : item,
        ),
      },
      planId: version.planId ?? undefined,
      project: {
        id: version.projectId,
        name: version.projectName,
        version: version.versionNumber,
      },
    };
    storeDraft(draft);
    navigate('/calculator', { state: { resume: true } });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Sparkles className="size-4" aria-hidden />
          Sugerencias de la IA
        </CardTitle>
        <CardDescription>
          Propone cómo agrupar los equipos en circuitos. El programa revisa cada idea con las
          mismas reglas y tú decides cuáles usar. Este cálculo no cambia.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {status && !status.available ? (
          <p className="text-sm text-muted-foreground">
            No hay un servicio de IA configurado. Todo lo demás funciona igual.
          </p>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!status || status.left === 0 || ask.isPending}
              onClick={() => ask.mutate()}
            >
              {ask.isPending && <Loader2 className="size-4 animate-spin" />}
              {proposal ? 'Pedir otras' : 'Pedir sugerencias'}
            </Button>
            <p className="flex-1 text-xs text-muted-foreground">
              {status?.external &&
                'Se envían a OpenAI los nombres de equipos y espacios, sus potencias y los circuitos. No se envía tu nombre ni el del proyecto. '}
              {status && `Te quedan ${status.left} de ${status.limit} consultas hoy.`}
            </p>
          </div>
        )}
        {ask.isError && (
          <Alert variant="destructive">
            <AlertDescription>{ask.error.message}</AlertDescription>
          </Alert>
        )}

        {proposal && (
          <>
            {proposal.summary && <p className="text-sm">{proposal.summary}</p>}
            {proposal.changes.length === 0 && (
              <p className="text-sm text-muted-foreground">La IA no propone cambios.</p>
            )}
            <ul className="divide-y divide-border rounded-lg border border-border">
              {proposal.changes.map((change) => {
                const blocked = breaks(change);
                const id = `ai-change-${change.index}`;
                return (
                  <li key={change.index} className="flex gap-3 p-3 text-sm">
                    <Checkbox
                      id={id}
                      className="mt-0.5"
                      disabled={blocked}
                      checked={accepted.includes(change.index)}
                      onCheckedChange={(checked) =>
                        setAccepted((old) =>
                          checked === true
                            ? [...old, change.index]
                            : old.filter((i) => i !== change.index),
                        )
                      }
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <label htmlFor={id} className="flex flex-wrap items-center gap-2 font-medium">
                        {change.equipment}, {change.room}
                        {blocked && <Badge variant="destructive">No cumple</Badge>}
                      </label>
                      <dl className="grid gap-x-6 sm:grid-cols-2">
                        <div>
                          <dt className="text-xs text-muted-foreground">Cálculo del programa</dt>
                          <dd>{currentCircuit(version, change)}</dd>
                        </div>
                        <div>
                          <dt className="text-xs text-muted-foreground">Idea de la IA</dt>
                          <dd>
                            {change.result
                              ? `${change.result.name}, ${change.result.breaker} A (${wholeNumber(change.result.va)} VA)`
                              : change.circuit || 'Que lo reparta el programa'}
                          </dd>
                        </div>
                      </dl>
                      {change.reason && <p className="text-muted-foreground">{change.reason}</p>}
                      {change.issues.map((issue, i) => (
                        <p
                          key={i}
                          className={
                            issue.severity === 'error'
                              ? 'text-destructive'
                              : 'text-amber-700 dark:text-amber-400'
                          }
                        >
                          {issue.message}
                        </p>
                      ))}
                    </div>
                  </li>
                );
              })}
            </ul>
            {proposal.changes.length > 0 && (
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  size="sm"
                  disabled={!accepted.length}
                  onClick={() => (hasWork(readDraft()) && !replacing ? setReplacing(true) : open())}
                >
                  {replacing ? 'Sí, reemplazarlo' : `Probar ${accepted.length || ''} en la Calculadora`}
                </Button>
                {replacing && (
                  <span className="text-sm text-muted-foreground">
                    Hay un cálculo sin guardar en la Calculadora y se perderá. ¿Lo reemplazo?
                  </span>
                )}
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
