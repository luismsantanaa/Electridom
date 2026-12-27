import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@features/auth/useAuth';
import { dwellingApi } from '@shared/api/dwelling.api';
import DataTable from '@shared/components/DataTable';
import { serverMessage } from '@shared/utils/download';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';

const CAN_EDIT = ['admin', 'ingeniero'];

export default function RulesPage() {
  const { user, loadUser } = useAuth();
  const queryClient = useQueryClient();
  const { data, isLoading, isError } = useQuery({
    queryKey: ['norm-rules'],
    queryFn: dwellingApi.rules,
  });
  /** What was typed, by code. The rest shows its current value. */
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (!user) void loadUser();
  }, [user, loadUser]);

  const save = useMutation({
    mutationFn: dwellingApi.changeRules,
    onSuccess: (updated) => {
      queryClient.setQueryData(['norm-rules'], updated);
      setTyped({});
      setReason('');
      toast.success('Reglas actualizadas. Se usarán en los cálculos nuevos.');
    },
    onError: (error) => {
      void serverMessage(error, 'No se pudieron guardar las reglas').then((text) =>
        toast.error(text),
      );
    },
  });

  const canEdit = CAN_EDIT.includes(user?.role ?? '');
  const rules = data?.rules ?? [];
  const valueOf = (code: string, current: number) => typed[code] ?? String(current);
  const changed = rules.some((r) => Number(valueOf(r.code, r.value)) !== r.value);
  const valid = rules.every((r) => Number(valueOf(r.code, r.value)) > 0);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate({
      reason: reason.trim(),
      rules: rules.map((r) => ({ code: r.code, value: Number(valueOf(r.code, r.value)) })),
    });
  };

  return (
    <form onSubmit={submit} className="space-y-6 motion-safe:animate-[fadeIn_200ms_ease-out]">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Reglas de la norma</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Valores del {data?.edition ?? 'NEC'} que usa todo el programa, con su artículo. Un
          ingeniero debe validarlos. Los cálculos guardados conservan los valores con que se
          hicieron.
        </p>
      </div>
      {isError && (
        <Alert variant="destructive">
          <AlertDescription>No se pudieron cargar las reglas.</AlertDescription>
        </Alert>
      )}
      {isLoading && <Skeleton className="h-96 w-full" />}
      {data && (
        <DataTable
          columns={[
            { label: 'Regla' },
            { label: 'Artículo' },
            { label: 'Valor', numeric: true },
            { label: 'Unidad' },
            { label: 'Según la norma', numeric: true },
          ]}
          rows={rules.map((r) => [
            r.description,
            r.article,
            canEdit ? (
              <Input
                type="number"
                step="any"
                min={0}
                value={valueOf(r.code, r.value)}
                onChange={(e) => setTyped((t) => ({ ...t, [r.code]: e.target.value }))}
                aria-label={r.description}
                className="ml-auto w-28 text-right"
              />
            ) : (
              <span className={r.value === r.defaultValue ? '' : 'font-semibold text-primary'}>
                {r.value}
              </span>
            ),
            r.unit,
            r.defaultValue,
          ])}
        />
      )}
      {canEdit ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1 space-y-2">
            <Label htmlFor="rules-reason">Motivo del cambio</Label>
            <Input
              id="rules-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={200}
              placeholder="Ej: valores del reglamento local"
            />
          </div>
          <Button type="submit" disabled={!changed || !valid || !reason.trim() || save.isPending}>
            {save.isPending && <Loader2 className="size-4 animate-spin" />}
            Guardar cambios
          </Button>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          Solo un administrador o un ingeniero puede cambiarlas.
        </p>
      )}
    </form>
  );
}
