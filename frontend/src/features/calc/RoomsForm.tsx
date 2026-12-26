import { useState, type FormEvent } from 'react';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import RoomsExcel from './RoomsExcel';
import { useRoomsCalc } from './useCalculations';
import type { Surface, Consumption, RoomsResponse, RoomsRequest } from '@shared/types/calc.types';
import { CONSUMPTION_TYPES } from '@shared/utils/demand-categories';
import type { RoomPlace } from '@shared/utils/circuit-length';
import type { PlanRooms } from '@shared/utils/plan-rooms';
import type { RoomsData } from '@shared/utils/rooms-excel';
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

const levelOf = (room: RoomDraft) => room.level ?? room.place?.level ?? 1;

const emptyConsumption: Consumption = {
  name: '',
  environment: '',
  power_w: 0,
  type: 'electrodomestico',
};

/** A room being edited; its place on the plan follows it when it is renamed. */
type RoomDraft = Surface & { place?: RoomPlace };

export type RoomPlaces = Record<string, RoomPlace>;

interface RoomsFormProps {
  /** Values to start from: what was already calculated, or the rooms of a plan. */
  initial?: RoomsRequest;
  /** Spaces of the plan that were left out, offered one by one. */
  excluded?: PlanRooms['excluded'];
  places?: RoomPlaces;
  onComplete: (data: RoomsResponse, request: RoomsRequest, places: RoomPlaces) => void;
}

export default function RoomsForm({
  initial,
  excluded = [],
  places = {},
  onComplete,
}: RoomsFormProps) {
  const placed = (s: Surface): RoomDraft => ({ ...s, place: places[s.name] });
  const [surfaces, setSurfaces] = useState<RoomDraft[]>(
    initial?.surfaces.length
      ? initial.surfaces.map(placed)
      : [{ name: '', area_m2: 0 }],
  );
  const [consumptions, setConsumptions] = useState<Consumption[]>(
    initial?.consumptions.length ? initial.consumptions : [emptyConsumption],
  );
  const [voltage, setVoltage] = useState(initial?.system?.voltage ?? 120);
  const [phases, setPhases] = useState(initial?.system?.phases ?? 1);

  const roomNames = [...new Set(surfaces.map((s) => s.name.trim()).filter(Boolean))];
  const available = excluded.filter(({ surface }) => !roomNames.includes(surface.name));
  const totalArea = surfaces.reduce((sum, s) => sum + (s.name ? s.area_m2 : 0), 0);

  const mutation = useRoomsCalc();

  const addSurface = () => setSurfaces([...surfaces, { name: '', area_m2: 0 }]);
  const removeSurface = (i: number) => setSurfaces(surfaces.filter((_, idx) => idx !== i));
  const updateSurface = (i: number, field: 'name' | 'area_m2' | 'level', value: string | number) => {
    setSurfaces(surfaces.map((s, idx) => (idx === i ? { ...s, [field]: value } : s)));
    // What was assigned to a room follows it when it is renamed
    const previous = surfaces[i].name;
    if (field === 'name' && previous) {
      setConsumptions(
        consumptions.map((c) =>
          c.environment === previous ? { ...c, environment: String(value) } : c,
        ),
      );
    }
  };

  const addConsumption = () =>
    setConsumptions([...consumptions, emptyConsumption]);
  const removeConsumption = (i: number) =>
    setConsumptions(consumptions.filter((_, idx) => idx !== i));
  const updateConsumption = (i: number, field: keyof Consumption, value: string | number) =>
    setConsumptions(consumptions.map((c, idx) => (idx === i ? { ...c, [field]: value } : c)));

  const loadExcel = (data: RoomsData) => {
    // A room that keeps its name keeps its place on the plan
    const known = new Map(surfaces.map((s) => [s.name.trim(), s.place]));
    setSurfaces(
      data.surfaces.map((s) => ({ ...s, place: known.get(s.name) ?? places[s.name] })),
    );
    setConsumptions(data.consumptions.length ? data.consumptions : [emptyConsumption]);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const rooms = surfaces
      .filter((s) => s.name.trim())
      .map((s) => ({ ...s, name: s.name.trim(), level: levelOf(s) }));
    // The floor only matters when there is more than one
    const severalFloors = new Set(rooms.map((r) => r.level)).size > 1;
    const onPlan = Object.fromEntries(
      rooms.flatMap(({ name, level, place }) => (place ? [[name, { ...place, level }]] : [])),
    );
    mutation.mutate(
      {
        system: { voltage, phases },
        surfaces: rooms.map(({ name, area_m2, level }) => ({
          name,
          area_m2,
          ...(severalFloors && { level }),
        })),
        consumptions: consumptions.filter((c) => c.name && roomNames.includes(c.environment)),
      },
      { onSuccess: (data, request) => onComplete(data, request, onPlan) },
    );
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <RoomsExcel
        current={{
          surfaces: surfaces
            .filter((s) => s.name.trim())
            .map((s) => ({ name: s.name.trim(), area_m2: s.area_m2, level: levelOf(s) })),
          consumptions: consumptions.filter((c) => c.name.trim()),
        }}
        onLoad={loadExcel}
      />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Configuración del Sistema</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="rooms-voltage">Voltaje (V)</Label>
              <Input
                id="rooms-voltage"
                type="number"
                value={voltage}
                onChange={(e) => setVoltage(+e.target.value)}
                min={1}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="rooms-phases">Fases</Label>
              <Select
                value={String(phases)}
                onValueChange={(v) => setPhases(Number(v))}
              >
                <SelectTrigger id="rooms-phases" className="w-full">
                  <SelectValue placeholder="Seleccionar" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">Monofásico (1)</SelectItem>
                  <SelectItem value="3">Trifásico (3)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <CardTitle className="text-base">Ambientes / Superficies</CardTitle>
          <Button type="button" variant="ghost" size="sm" onClick={addSurface}>
            <Plus className="size-4" />
            Agregar
          </Button>
        </CardHeader>
        <CardContent className="space-y-2">
          {surfaces.map((s, i) => (
            <div key={i} className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <Input
                type="text"
                placeholder="Nombre"
                value={s.name}
                onChange={(e) => updateSurface(i, 'name', e.target.value)}
                className="flex-1"
                aria-label={`Nombre ambiente ${i + 1}`}
              />
              <Input
                type="number"
                placeholder="Área (m²)"
                value={s.area_m2 || ''}
                onChange={(e) => updateSurface(i, 'area_m2', +e.target.value)}
                className="sm:w-32"
                min={0}
                step="any"
                aria-label={`Área ambiente ${i + 1}`}
              />
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                Piso
                <Input
                  type="number"
                  value={levelOf(s)}
                  onChange={(e) => updateSurface(i, 'level', +e.target.value)}
                  className="w-16"
                  step={1}
                  aria-label={`Piso ambiente ${i + 1}`}
                />
              </div>
              {surfaces.length > 1 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => removeSurface(i)}
                  aria-label={`Eliminar ambiente ${i + 1}`}
                  className="text-destructive hover:text-destructive"
                >
                  <Trash2 className="size-4" />
                </Button>
              )}
            </div>
          ))}
          <p className="pt-1 text-sm text-muted-foreground">
            Total: <strong className="text-foreground">{totalArea.toFixed(2)} m²</strong>
          </p>
          {available.length > 0 && (
            <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3">
              <p className="text-sm text-muted-foreground">
                Fuera del cálculo de iluminación general. Agrégalos si llevan consumos o si
                deben contar:
              </p>
              <div className="flex flex-wrap gap-2">
                {available.map(({ surface, reason }) => (
                  <Button
                    key={surface.name}
                    type="button"
                    variant="outline"
                    size="sm"
                    title={reason}
                    onClick={() =>
                      setSurfaces([...surfaces.filter((s) => s.name || s.area_m2), placed(surface)])
                    }
                  >
                    <Plus className="size-3.5" />
                    {surface.name} · {surface.area_m2.toFixed(1)} m²
                  </Button>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <CardTitle className="text-base">Consumos</CardTitle>
          <Button type="button" variant="ghost" size="sm" onClick={addConsumption}>
            <Plus className="size-4" />
            Agregar
          </Button>
        </CardHeader>
        <CardContent className="space-y-2">
          {consumptions.map((c, i) => (
            <div key={i} className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <Input
                type="text"
                placeholder="Nombre"
                value={c.name}
                onChange={(e) => updateConsumption(i, 'name', e.target.value)}
                className="flex-1"
                aria-label={`Nombre consumo ${i + 1}`}
              />
              <Select
                value={roomNames.includes(c.environment) ? c.environment : ''}
                // The list reports an empty value when its rooms change with the selection
                onValueChange={(v) => v && updateConsumption(i, 'environment', v)}
              >
                <SelectTrigger
                  className="w-full flex-1"
                  aria-label={`Ambiente consumo ${i + 1}`}
                >
                  <SelectValue placeholder="Ambiente" />
                </SelectTrigger>
                <SelectContent>
                  {roomNames.map((name) => (
                    <SelectItem key={name} value={name}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select
                value={c.type}
                onValueChange={(v) => updateConsumption(i, 'type', v)}
              >
                <SelectTrigger
                  className="w-full sm:w-44"
                  aria-label={`Tipo consumo ${i + 1}`}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CONSUMPTION_TYPES.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input
                type="number"
                placeholder="Watts"
                value={c.power_w || ''}
                onChange={(e) => updateConsumption(i, 'power_w', +e.target.value)}
                className="sm:w-28"
                min={0}
                step="any"
                aria-label={`Watts consumo ${i + 1}`}
              />
              {consumptions.length > 1 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => removeConsumption(i)}
                  aria-label={`Eliminar consumo ${i + 1}`}
                  className="text-destructive hover:text-destructive"
                >
                  <Trash2 className="size-4" />
                </Button>
              )}
            </div>
          ))}
        </CardContent>
      </Card>

      {mutation.isError && (
        <Alert variant="destructive">
          <AlertDescription>
            Error al calcular. Verifica los datos e intenta de nuevo.
          </AlertDescription>
        </Alert>
      )}

      <Button type="submit" className="w-full" disabled={mutation.isPending}>
        {mutation.isPending && <Loader2 className="size-4 animate-spin" />}
        {mutation.isPending ? 'Calculando...' : 'Calcular Habitaciones (CE-01)'}
      </Button>
    </form>
  );
}
