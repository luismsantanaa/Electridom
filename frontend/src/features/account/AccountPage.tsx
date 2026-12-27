import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useAuth } from '@features/auth/useAuth';
import { authApi } from '@shared/api/auth.api';
import DataTable from '@shared/components/DataTable';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';

const when = (date: string) =>
  new Date(date).toLocaleString('es-DO', { dateStyle: 'medium', timeStyle: 'short' });

/** Browser and system, from the text the browser sends about itself. */
function deviceName(userAgent: string): string {
  const browser =
    [
      ['Edg/', 'Edge'],
      ['OPR/', 'Opera'],
      ['Chrome/', 'Chrome'],
      ['Firefox/', 'Firefox'],
      ['Safari/', 'Safari'],
    ].find(([mark]) => userAgent.includes(mark))?.[1] ?? 'Otro programa';
  const system =
    [
      ['Android', 'Android'],
      ['iPhone', 'iPhone'],
      ['iPad', 'iPad'],
      ['Windows', 'Windows'],
      ['Mac OS', 'macOS'],
      ['Linux', 'Linux'],
    ].find(([mark]) => userAgent.includes(mark))?.[1] ?? '';
  return system ? `${browser} en ${system}` : browser;
}

/** Identifier of this session, written in the middle part of the access token. */
function currentSession(): string | null {
  try {
    const body = localStorage.getItem('access_token')!.split('.')[1];
    const text = atob(body.replace(/-/g, '+').replace(/_/g, '/'));
    return (JSON.parse(text) as { jti?: string }).jti ?? null;
  } catch {
    return null;
  }
}

export default function AccountPage() {
  const { user, loadUser } = useAuth();
  const queryClient = useQueryClient();
  const { data, isLoading, isError } = useQuery({
    queryKey: ['sessions'],
    queryFn: authApi.getSessions,
  });
  const revoke = useMutation({
    mutationFn: async (ids: string[]) => {
      for (const id of ids) await authApi.revokeSession(id);
    },
    onSuccess: () => toast.success('Sesión cerrada'),
    onError: () => toast.error('No se pudo cerrar la sesión'),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['sessions'] }),
  });

  useEffect(() => {
    if (!user) void loadUser();
  }, [user, loadUser]);

  const currentId = currentSession();
  const open = [...(data ?? [])].sort((a, b) => b.creationDate.localeCompare(a.creationDate));
  const others = open.filter((s) => s.jti !== currentId);

  return (
    <div className="space-y-6 motion-safe:animate-[fadeIn_200ms_ease-out]">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Mi cuenta</h1>
        {user && (
          <p className="mt-1 text-sm text-muted-foreground">
            {user.name} {user.apellido} · {user.email}
          </p>
        )}
      </div>
      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
          <div className="space-y-1">
            <CardTitle className="text-base">Sesiones abiertas</CardTitle>
            <CardDescription>
              Cierra las que no reconozcas. Dejan de funcionar en 15 minutos como máximo.
            </CardDescription>
          </div>
          {others.length > 1 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={revoke.isPending}
              onClick={() => revoke.mutate(others.map((s) => s.id))}
            >
              Cerrar las otras {others.length}
            </Button>
          )}
        </CardHeader>
        <CardContent>
          {isLoading && <Skeleton className="h-32 w-full" />}
          {isError && (
            <Alert variant="destructive">
              <AlertDescription>No se pudieron cargar las sesiones.</AlertDescription>
            </Alert>
          )}
          {data && (
            <DataTable
              columns={[{ label: 'Dispositivo' }, { label: 'Desde' }, { label: 'Vence' }, { label: '' }]}
              rows={open.map((s) => [
                deviceName(s.userAgent),
                when(s.creationDate),
                when(s.expiresAt),
                s.jti === currentId ? (
                  <Badge>Esta sesión</Badge>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={revoke.isPending}
                    aria-label={`Cerrar la sesión de ${deviceName(s.userAgent)} del ${when(s.creationDate)}`}
                    onClick={() => revoke.mutate([s.id])}
                  >
                    Cerrar
                  </Button>
                ),
              ])}
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
