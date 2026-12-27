import { useState, type FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { useFeederCalc } from './useCalculations';
import type { RoomPlaces } from './RoomsForm';
import type { CircuitResult, CircuitsResponse, DemandResponse, FeederResponse, FeederRequest } from '@shared/types/calc.types';
import { estimateLength } from '@shared/utils/circuit-length';
import { categoryLabel } from '@shared/utils/demand-categories';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { PaginationControls } from '@/shared/components/PaginationControls';
import { useClientPagination } from '@/shared/hooks/useClientPagination';

const DEFAULT_LENGTH_M = 20;

interface FeederFormProps {
  /** The feeder carries the demand, not the sum of the branch circuits. */
  demandResult: DemandResponse | null;
  /** Where the rooms are, when they come from a plan. */
  places?: RoomPlaces;
  circuitsResult: CircuitsResponse | null;
  voltage: number;
  phases: number;
  onComplete: (data: FeederResponse, request: FeederRequest) => void;
}

export default function FeederForm({
  demandResult,
  places = {},
  circuitsResult,
  voltage,
  phases,
  onComplete,
}: FeederFormProps) {
  const [longitud, setLongitud] = useState(30);
  const [material, setMaterial] = useState('Cu');
  const [lengths, setLengths] = useState<Record<string, number>>({});
  const [panelRoom, setPanelRoom] = useState('');
  const placeNames = Object.keys(places);

  const mutation = useFeederCalc();

  const circuitos = circuitsResult?.circuitos_ramales ?? [];
  const lengthOf = (circuit: CircuitResult) => {
    const typed = lengths[circuit.id_circuito];
    if (typed !== undefined) return typed;
    const rooms = circuit.loads.flatMap(({ environment }) =>
      environment && places[environment] ? [places[environment]] : [],
    );
    const panel = places[panelRoom];
    return (panel && estimateLength(panel, rooms)) ?? DEFAULT_LENGTH_M;
  };
  const warnings = circuitos.flatMap((c) =>
    (c.observaciones ?? [])
      .filter((o) => o.startsWith('⚠️'))
      .map((o) => `${c.id_circuito}: ${o.replace('⚠️', '').trim()}`),
  );
  const {
    page,
    setPage,
    pageSize,
    setPageSize,
    total,
    totalPages,
    from,
    to,
    pageItems,
  } = useClientPagination(circuitos, 10);

  const totalVA = demandResult?.totales_diversificados.carga_total_diversificada_va || 0;
  const totalA = Math.round((totalVA / (voltage * (phases === 3 ? Math.sqrt(3) : 1))) * 100) / 100;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    mutation.mutate(
      {
        circuitos_ramales: circuitos.map((c) => ({
          id_circuito: c.id_circuito,
          name: c.name,
          corriente_total_a: c.corriente_total_a,
          carga_total_va: c.carga_total_va,
          section_mm2: c.conductor.section_mm2,
          length_m: lengthOf(c),
        })),
        system: {
          voltage_v: voltage,
          phases,
          corriente_total_a: totalA,
          carga_total_va: totalVA,
        },
        parameters: { longitud_alimentador_m: longitud, material_conductor: material },
      },
      { onSuccess: onComplete },
    );
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Circuitos Ramales (desde CE-03)</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {circuitos.length > 0 && placeNames.length > 0 && (
            <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3">
              <Label htmlFor="feeder-panel">¿Dónde está el panel?</Label>
              <Select
                value={panelRoom}
                onValueChange={(room) => {
                  setPanelRoom(room);
                  setLengths({});
                }}
              >
                <SelectTrigger id="feeder-panel" className="w-full sm:w-72">
                  <SelectValue placeholder="Elige un ambiente" />
                </SelectTrigger>
                <SelectContent>
                  {placeNames.map((name) => (
                    <SelectItem key={name} value={name}>
                      {name} · piso {places[name].level}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {panelRoom
                  ? 'Longitudes estimadas desde el centro de ese ambiente hasta el punto más lejano de cada circuito. Corrígelas si conoces el recorrido.'
                  : 'Con ese dato se estima la longitud de cada circuito a partir del plano.'}
              </p>
            </div>
          )}
          {circuitos.length ? (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-muted-foreground">
                      <th className="py-2 text-left font-medium">ID</th>
                      <th className="py-2 text-left font-medium">Nombre</th>
                      <th className="py-2 text-right font-medium">Corriente (A)</th>
                      <th className="py-2 text-right font-medium">Carga (VA)</th>
                      <th className="py-2 text-right font-medium">Breaker</th>
                      <th className="py-2 text-right font-medium">Cable</th>
                      <th className="py-2 pl-4 text-right font-medium">Longitud (m)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageItems.map((c, i) => (
                      <tr key={`${c.id_circuito}-${i}`} className="border-b border-border/60">
                        <td className="py-2 tabular-nums">{c.id_circuito}</td>
                        <td className="py-2">
                          {categoryLabel(c.loads[0].category)}
                          <span className="text-muted-foreground">
                            {' '}
                            {c.loads.map((l) => l.environment).filter(Boolean).join(', ')}
                            {c.level !== undefined && ` · piso ${c.level}`}
                          </span>
                        </td>
                        <td className="py-2 text-right tabular-nums">
                          {c.corriente_total_a.toFixed(2)}
                        </td>
                        <td className="py-2 text-right tabular-nums font-medium">
                          {c.carga_total_va.toLocaleString()}
                        </td>
                        <td className="py-2 text-right tabular-nums">
                          {c.breaker.amp} A / {c.breaker.poles}P
                        </td>
                        <td className="py-2 text-right tabular-nums">
                          {c.conductor.calibre_awg} AWG
                        </td>
                        <td className="py-1 pl-4 text-right">
                          <Input
                            type="number"
                            value={lengthOf(c) || ''}
                            onChange={(e) =>
                              setLengths({ ...lengths, [c.id_circuito]: +e.target.value })
                            }
                            className="ml-auto w-20 text-right"
                            min={0.1}
                            step="any"
                            required
                            aria-label={`Longitud ${c.id_circuito}`}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {warnings.length > 0 && (
                <Alert variant="destructive">
                  <AlertDescription>
                    {warnings.map((warning) => (
                      <p key={warning}>{warning}</p>
                    ))}
                  </AlertDescription>
                </Alert>
              )}
              <PaginationControls
                idPrefix="feeder-circuitos"
                page={page}
                pageSize={pageSize}
                total={total}
                totalPages={totalPages}
                from={from}
                to={to}
                onPageChange={setPage}
                onPageSizeChange={setPageSize}
              />
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              Primero completa el cálculo de circuitos (CE-03).
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Parámetros del Alimentador</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="feeder-length">Longitud alimentador (m)</Label>
              <Input
                id="feeder-length"
                type="number"
                value={longitud}
                onChange={(e) => setLongitud(+e.target.value)}
                min={1}
                step="any"
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="feeder-material">Material</Label>
              <Select value={material} onValueChange={setMaterial}>
                <SelectTrigger id="feeder-material" className="w-full">
                  <SelectValue placeholder="Seleccionar" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Cu">Cobre (Cu)</SelectItem>
                  <SelectItem value="Al">Aluminio (Al)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            Indica arriba la distancia del panel al punto más lejano de cada circuito: de ella
            depende su caída de tensión.
          </p>
        </CardContent>
      </Card>

      {mutation.isError && (
        <Alert variant="destructive">
          <AlertDescription>Error al calcular alimentador.</AlertDescription>
        </Alert>
      )}

      <Button
        type="submit"
        className="w-full"
        disabled={mutation.isPending || !circuitsResult}
      >
        {mutation.isPending && <Loader2 className="size-4 animate-spin" />}
        {mutation.isPending ? 'Calculando...' : 'Calcular Alimentador (CE-04)'}
      </Button>
    </form>
  );
}
