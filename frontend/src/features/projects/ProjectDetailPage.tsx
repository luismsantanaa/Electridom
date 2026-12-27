import type { ReactNode } from 'react';
import { ArrowLeft, Calculator } from 'lucide-react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { ProjectVersionDetail } from '@shared/types/project.types';
import { useProjectExport } from './useProjects';

const DEFAULT_RULE_WARNING = /^rule (\S+) usa value por defecto \((.+?)\)/;

/** Only versions saved before projects shared the calculator's formulas carry it. */
const OLD_LIGHTING_WARNING = /^rule LUZ_VA_POR_M2 usa value por defecto/;

const whole = (value: number) => value.toLocaleString('es-DO', { maximumFractionDigits: 0 });
const area = (value: number) =>
  value.toLocaleString('es-DO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sum = (values: number[]) => values.reduce((total, value) => total + Number(value), 0);

/** The engine repeats each warning once per space; one line per rule is enough. */
function readableWarnings(warnings: string[]): string[] {
  const lines = warnings.map((warning) => {
    const match = DEFAULT_RULE_WARNING.exec(warning);
    return match
      ? `La regla ${match[1]} usó su valor por defecto (${match[2]}); falta validarla con el RIE RD.`
      : warning;
  });
  return [...new Set(lines)];
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Card>
      <CardContent>
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="mt-1 text-2xl font-bold tabular-nums text-foreground">{value}</p>
      </CardContent>
    </Card>
  );
}

interface Column {
  label: string;
  numeric?: boolean;
}

function DataTable({
  columns,
  rows,
  footer,
}: {
  columns: Column[];
  rows: ReactNode[][];
  footer: ReactNode[];
}) {
  const align = (index: number) =>
    columns[index].numeric ? 'px-4 py-3 text-right tabular-nums' : 'px-4 py-3 text-left';
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border bg-muted/50">
            {columns.map((column, index) => (
              <th key={column.label} scope="col" className={`${align(index)} font-medium`}>
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((cells, row) => (
            <tr key={row} className="border-b border-border/60 last:border-0 hover:bg-muted/30">
              {cells.map((cell, index) => (
                <td key={index} className={align(index)}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-border bg-muted/50 font-medium">
            {footer.map((cell, index) => (
              <td key={index} className={align(index)}>
                {cell}
              </td>
            ))}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function VersionResults({ version }: { version: ProjectVersionDetail }) {
  const { surfaces, consumptions, opciones } = version.input;
  const { cargasPorAmbiente: loads, totales } = version.output;
  const areas = new Map(surfaces.map((s) => [s.environment, Number(s.areaM2)]));
  const totalArea = sum(surfaces.map((s) => s.areaM2));
  const totalWatts = sum(consumptions.map((c) => c.watts));
  const usesOldFormula = (version.output.warnings ?? []).some((w) => OLD_LIGHTING_WARNING.test(w));
  const warnings = readableWarnings(version.output.warnings ?? []);

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        Calculado el {new Date(version.createdAt).toLocaleString('es-DO')}
        {opciones?.tensionV ? ` · ${opciones.tensionV} V` : ''}
        {version.note && (
          <>
            {' · '}
            <span>{version.note}</span>
          </>
        )}
      </p>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Área total" value={`${area(totalArea)} m²`} />
        <Stat label="Potencia de aparatos" value={`${whole(totalWatts)} W`} />
        <Stat label="Carga conectada" value={`${whole(totales.totalConectadaVA)} VA`} />
        <Stat label="Demanda estimada" value={`${whole(totales.demandaEstimadaVA)} VA`} />
      </div>

      {usesOldFormula && (
        <Alert>
          <AlertDescription>
            Esta versión se guardó con la fórmula anterior, que cuenta más iluminación. Su total no
            coincide con el de la Calculadora.
          </AlertDescription>
        </Alert>
      )}

      {warnings.length > 0 && (
        <Alert>
          <AlertDescription>
            <ul className="space-y-1">
              {warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      <Tabs defaultValue="spaces">
        <TabsList>
          <TabsTrigger value="spaces">Por espacio ({loads.length})</TabsTrigger>
          <TabsTrigger value="appliances">Aparatos ({consumptions.length})</TabsTrigger>
        </TabsList>
        <TabsContent value="spaces">
          <DataTable
            columns={[
              { label: 'Espacio' },
              { label: 'Área (m²)', numeric: true },
              { label: 'Iluminación (VA)', numeric: true },
              { label: 'Tomas y aparatos (VA)', numeric: true },
              { label: 'Cargas fijas (VA)', numeric: true },
              { label: 'Total (VA)', numeric: true },
            ]}
            rows={loads.map((load) => {
              const loadArea = areas.get(load.environment);
              return [
                load.environment,
                loadArea === undefined ? '—' : area(loadArea),
                whole(load.iluminacionVA),
                whole(load.tomasVA),
                whole(load.cargasFijasVA),
                whole(load.totalVA),
              ];
            })}
            footer={[
              'Total',
              area(totalArea),
              whole(sum(loads.map((l) => l.iluminacionVA))),
              whole(sum(loads.map((l) => l.tomasVA))),
              whole(sum(loads.map((l) => l.cargasFijasVA))),
              whole(sum(loads.map((l) => l.totalVA))),
            ]}
          />
        </TabsContent>
        <TabsContent value="appliances">
          <DataTable
            columns={[
              { label: 'Aparato' },
              { label: 'Espacio' },
              { label: 'Potencia (W)', numeric: true },
            ]}
            rows={consumptions.map((c) => [c.name, c.environment, whole(Number(c.watts))])}
            footer={['Total', '', whole(totalWatts)]}
          />
        </TabsContent>
      </Tabs>

      <p className="text-sm text-muted-foreground">
        El proyecto guarda cargas y demanda. Los circuitos, el alimentador y la puesta a tierra se
        calculan en la Calculadora.
      </p>
    </div>
  );
}

export default function ProjectDetailPage() {
  const { projectId = '' } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const { data, isLoading, isError } = useProjectExport(projectId);

  // Latest first; the address can name an older one
  const versions = [...(data?.versions ?? [])].sort((a, b) => b.versionNumber - a.versionNumber);
  const selected =
    versions.find((v) => String(v.versionNumber) === searchParams.get('version')) ?? versions[0];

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

      {data && (
        <>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-bold tracking-tight text-foreground">
                {data.project.projectName}
              </h1>
              <Badge variant={data.project.status === 'ACTIVE' ? 'default' : 'secondary'}>
                {data.project.status === 'ACTIVE' ? 'Activo' : 'Archivado'}
              </Badge>
            </div>
            {selected && (
              <div className="flex items-center gap-2">
                <Label htmlFor="project-version">Versión</Label>
                <Select
                  value={String(selected.versionNumber)}
                  onValueChange={(value) => setSearchParams({ version: value }, { replace: true })}
                >
                  <SelectTrigger id="project-version" className="w-28">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {versions.map((v) => (
                      <SelectItem key={v.versionId} value={String(v.versionNumber)}>
                        v{v.versionNumber}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>

          {selected ? (
            <VersionResults key={selected.versionId} version={selected} />
          ) : (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Este proyecto no tiene cálculos guardados</CardTitle>
              </CardHeader>
              <CardContent>
                <Button asChild variant="outline">
                  <Link to="/calculator">
                    <Calculator className="size-4" />
                    Ir a la Calculadora
                  </Link>
                </Button>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
