import { useState } from 'react';
import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react';
import type { DwellingInput, DwellingResult, Issue, Materials } from '@shared/types/dwelling.types';
import {
  CIRCUIT_LABELS,
  conductorLabel,
  CONNECTION_LABELS,
  EQUIPMENT_LABELS,
  ROOM_LABELS,
  SERVICE_LABELS,
  SEVERITY_LABELS,
  wholeNumber,
} from '@shared/utils/dwelling-labels';
import { diagramJson } from '@shared/utils/diagram-json';
import { downloadBlob, fileName } from '@shared/utils/download';
import DataTable from '@shared/components/DataTable';
import MaterialList from './MaterialList';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';

interface RunResultsProps {
  title: string;
  input: DwellingInput;
  result: DwellingResult;
  diagram: string;
  materials: Materials;
}

const ISSUE_STYLE: Record<Issue['severity'], { icon: typeof Info; className: string }> = {
  error: { icon: CircleAlert, className: 'text-destructive' },
  warning: { icon: TriangleAlert, className: 'text-amber-600 dark:text-amber-400' },
  info: { icon: Info, className: 'text-muted-foreground' },
};

function Stat({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <Card>
      <CardContent>
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="mt-1 text-2xl font-bold tabular-nums text-foreground">{value}</p>
        {detail && <p className="mt-1 text-xs text-muted-foreground">{detail}</p>}
      </CardContent>
    </Card>
  );
}

export default function RunResults({ title, input, result, diagram, materials }: RunResultsProps) {
  /** Prices changed here, over the ones that came with the results. */
  const [prices, setPrices] = useState<Record<string, number | null>>({});
  const [tab, setTab] = useState('summary');
  const [circuitId, setCircuitId] = useState<string | null>(null);
  const { demand, feeder, grounding, circuits, issues } = result;
  const byCircuit = (id: string) => issues.filter((i) => i.circuit === id);
  const count = (severity: Issue['severity']) =>
    issues.filter((i) => i.severity === severity).length;
  const errors = count('error');

  const show = (id: string) => {
    setCircuitId(id);
    setTab('circuits');
    // Once the tab is on the page
    setTimeout(() => document.getElementById(`circuit-${id}`)?.scrollIntoView?.({ block: 'center' }));
  };

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat
          label="Demanda"
          value={`${wholeNumber(demand.demandVA)} VA`}
          detail={`${demand.amps} A · servicio ${SERVICE_LABELS[input.service]}`}
        />
        <Stat
          label="Breaker principal"
          value={`${feeder.mainBreaker} A`}
          detail={`${conductorLabel(feeder.conductor.size)} ${feeder.conductor.material}, tierra ${feeder.ground}`}
        />
        <Stat
          label="Circuitos"
          value={String(circuits.length)}
          detail={
            result.balance.length > 1
              ? `Diferencia entre fases: ${result.imbalancePct} %`
              : 'Una sola fase'
          }
        />
        <Stat
          label="Energía estimada"
          value={
            result.energyKWhMonth === null ? '—' : `${wholeNumber(result.energyKWhMonth)} kWh`
          }
          detail={result.energyKWhMonth === null ? 'Faltan las horas de uso' : 'Al mes'}
        />
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="h-auto flex-wrap justify-start">
          <TabsTrigger value="summary">
            Revisión{errors > 0 && ` (${errors} por corregir)`}
          </TabsTrigger>
          <TabsTrigger value="demand">Demanda</TabsTrigger>
          <TabsTrigger value="circuits">Circuitos ({circuits.length})</TabsTrigger>
          <TabsTrigger value="protections">Protecciones</TabsTrigger>
          <TabsTrigger value="feeder">Alimentador y tierra</TabsTrigger>
          <TabsTrigger value="diagram">Unifilar</TabsTrigger>
          <TabsTrigger value="materials">Materiales</TabsTrigger>
          <TabsTrigger value="data">Espacios y equipos</TabsTrigger>
        </TabsList>

        <TabsContent value="summary" className="space-y-3">
          <p className="flex items-center gap-2 text-sm font-medium">
            {errors ? (
              <CircleAlert className="size-4 text-destructive" aria-hidden />
            ) : (
              <CircleCheck className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden />
            )}
            {errors
              ? `Hay ${errors} ${errors === 1 ? 'punto' : 'puntos'} por corregir`
              : 'No hay errores que corregir'}
            {count('warning') > 0 && ` y ${count('warning')} por revisar`}
          </p>
          <ul className="divide-y divide-border rounded-lg border border-border">
            {issues.map((issue, index) => {
              const { icon: Icon, className } = ISSUE_STYLE[issue.severity];
              return (
                <li key={index} className="flex gap-3 px-4 py-3 text-sm">
                  <Icon className={cn('mt-0.5 size-4 shrink-0', className)} aria-hidden />
                  <div className="min-w-0 flex-1">
                    <span className="font-medium">{SEVERITY_LABELS[issue.severity]}:</span>{' '}
                    {issue.message}
                    {issue.article && (
                      <span className="text-muted-foreground"> NEC {issue.article}.</span>
                    )}
                  </div>
                  {issue.circuit && (
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="h-auto p-0"
                      onClick={() => show(issue.circuit!)}
                    >
                      Ver {issue.circuit}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </TabsContent>

        <TabsContent value="demand">
          <DataTable
            columns={[
              { label: 'Concepto' },
              { label: 'Conectada (VA)', numeric: true },
              { label: 'Factor', numeric: true },
              { label: 'Demanda (VA)', numeric: true },
              { label: 'Artículo NEC' },
            ]}
            rows={demand.lines.map((l) => [
              l.concept,
              wholeNumber(l.connectedVA),
              l.connectedVA ? `${(l.factor * 100).toFixed(0)} %` : '—',
              wholeNumber(l.demandVA),
              l.article,
            ])}
            footer={['Total', wholeNumber(demand.connectedVA), '', wholeNumber(demand.demandVA), '']}
          />
        </TabsContent>

        <TabsContent value="circuits">
          <DataTable
            columns={[
              { label: 'No.' },
              { label: 'Circuito' },
              { label: 'Tipo' },
              { label: 'Fases' },
              { label: 'Carga (VA)', numeric: true },
              { label: 'Corriente (A)', numeric: true },
              { label: 'Breaker' },
              { label: 'Cable' },
              { label: 'Longitud (m)', numeric: true },
              { label: 'Caída (%)', numeric: true },
            ]}
            rowId={(row) => `circuit-${circuits[row].id}`}
            highlighted={circuits.findIndex((c) => c.id === circuitId)}
            rows={circuits.map((c) => [
              <span className="font-medium">{c.id}</span>,
              <details>
                <summary className="cursor-pointer">{c.name}</summary>
                <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                  {c.loads.map((load, i) => (
                    <li key={i}>
                      {load.name}, {load.room}: {wholeNumber(load.va)} VA
                    </li>
                  ))}
                </ul>
              </details>,
              CIRCUIT_LABELS[c.kind],
              c.phases.join(''),
              wholeNumber(c.va),
              c.amps.toFixed(1),
              `${c.breaker} A / ${c.poles}P`,
              `${conductorLabel(c.conductor.size)} ${c.conductor.material}`,
              c.lengthM,
              c.dropPct.toFixed(2),
            ])}
            footer={['', 'Total', '', '', wholeNumber(circuits.reduce((t, c) => t + c.va, 0)), '', '', '', '', '']}
          />
        </TabsContent>

        <TabsContent value="protections" className="space-y-2">
          <DataTable
            columns={[
              { label: 'No.' },
              { label: 'Circuito' },
              { label: 'Breaker' },
              { label: 'Cable soporta (A)', numeric: true },
              { label: 'Tierra' },
              { label: 'GFCI' },
              { label: 'AFCI' },
              { label: 'Estado' },
            ]}
            rows={circuits.map((c) => {
              const own = byCircuit(c.id);
              const worst = own.some((i) => i.severity === 'error')
                ? 'destructive'
                : own.length
                  ? 'secondary'
                  : 'outline';
              return [
                <span className="font-medium">{c.id}</span>,
                c.name,
                `${c.breaker} A / ${c.poles}P`,
                c.conductor.ampacity,
                conductorLabel(c.ground),
                c.gfci ? `Sí, ${c.gfci}` : '—',
                c.afci ? `Sí, ${c.afci}` : '—',
                <Badge variant={worst}>
                  {worst === 'destructive' ? 'Corregir' : own.length ? 'Revisar' : 'Correcto'}
                </Badge>,
              ];
            })}
          />
          <p className="text-xs text-muted-foreground">
            GFCI protege contra descargas en zonas húmedas. AFCI protege contra arcos en las
            habitaciones. Los números son los artículos del NEC que lo piden.
          </p>
        </TabsContent>

        <TabsContent value="feeder">
          <DataTable
            columns={[{ label: 'Dato' }, { label: 'Valor' }]}
            rows={[
              ['Breaker principal', `${feeder.mainBreaker} A, ${feeder.poles} polos`],
              ['Conductores de fase', `${conductorLabel(feeder.conductor.size)} ${feeder.conductor.material} (${feeder.conductor.mm2} mm²)`],
              ['Neutro', conductorLabel(feeder.neutral)],
              ['Tierra del alimentador', conductorLabel(feeder.ground)],
              ['Longitud', `${feeder.lengthM} m`],
              ['Caída de tensión del alimentador', `${feeder.dropPct} %`],
              ['Caída total hasta el circuito más desfavorable', `${feeder.totalDropPct} %`],
              ['Conductor al electrodo de tierra', `${conductorLabel(grounding.electrodeConductor)} de cobre`],
              ['Varillas de tierra', `${grounding.rods}, o una si mide 25 Ω o menos`],
              ...result.balance.map((b) => [`Carga de la fase ${b.phase}`, `${wholeNumber(b.va)} VA`]),
            ]}
          />
        </TabsContent>

        <TabsContent value="diagram" className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                downloadBlob(
                  new Blob([diagram], { type: 'image/svg+xml' }),
                  fileName(`unifilar ${title}`, 'svg'),
                )
              }
            >
              Descargar diagrama (SVG)
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                downloadBlob(
                  new Blob([JSON.stringify(diagramJson(title, input.service, result), null, 2)], {
                    type: 'application/json',
                  }),
                  fileName(`unifilar ${title}`, 'json'),
                )
              }
            >
              Descargar datos (JSON)
            </Button>
          </div>
          <div className="overflow-auto rounded-lg border border-border bg-white p-2">
            {/* As a picture nothing inside it can run */}
            <img
              src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(diagram)}`}
              alt={`Diagrama unifilar de ${title}, con ${circuits.length} circuitos`}
              className="w-full min-w-[56rem] max-w-7xl"
            />
          </div>
        </TabsContent>

        <TabsContent value="materials">
          <MaterialList
            materials={{
              ...materials,
              lines: materials.lines.map((l) => ({
                ...l,
                own: l.code in prices ? prices[l.code] : l.own,
              })),
            }}
            onPrice={(code, price) => setPrices((p) => ({ ...p, [code]: price }))}
          />
        </TabsContent>

        <TabsContent value="data" className="space-y-4">
          <DataTable
            columns={[
              { label: 'Espacio' },
              { label: 'Tipo' },
              { label: 'Piso', numeric: true },
              { label: 'Área (m²)', numeric: true },
              { label: 'Iluminación (VA)', numeric: true },
              { label: 'Equipos (VA)', numeric: true },
            ]}
            rows={result.rooms.map((r) => [
              r.room,
              ROOM_LABELS[r.kind],
              r.level,
              r.areaM2.toFixed(2),
              wholeNumber(r.lightingVA),
              wholeNumber(r.equipmentVA),
            ])}
            footer={[
              'Total',
              '',
              '',
              result.rooms.reduce((t, r) => t + r.areaM2, 0).toFixed(2),
              wholeNumber(result.rooms.reduce((t, r) => t + r.lightingVA, 0)),
              wholeNumber(result.rooms.reduce((t, r) => t + r.equipmentVA, 0)),
            ]}
          />
          {input.equipment.length > 0 && (
            <DataTable
              columns={[
                { label: 'Equipo' },
                { label: 'Espacio' },
                { label: 'Tipo' },
                { label: 'Cantidad', numeric: true },
                { label: 'Placa (W)', numeric: true },
                { label: 'Conexión' },
              ]}
              rows={input.equipment.map((e) => [
                e.name,
                e.room,
                EQUIPMENT_LABELS[e.kind],
                e.quantity ?? 1,
                wholeNumber(e.watts),
                CONNECTION_LABELS[e.connection ?? '120'],
              ])}
            />
          )}
        </TabsContent>
      </Tabs>

      <p className="text-xs text-muted-foreground">
        {result.basis.edition}, motor versión {result.basis.engine}. Resultado preliminar: debe
        revisarlo un ingeniero electricista.
      </p>
    </div>
  );
}
