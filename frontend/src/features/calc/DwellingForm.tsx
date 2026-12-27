import { useCallback, useRef, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { dwellingApi } from '@shared/api/dwelling.api';
import type { DwellingInput, Equipment, Room, Service } from '@shared/types/dwelling.types';
import { inferRoomKind, options, ROOM_LABELS, SERVICE_LABELS } from '@shared/utils/dwelling-labels';
import { withDistances } from '@shared/utils/plan-rooms';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { Draft } from './draft';
import EquipmentRow from './EquipmentRow';
import Pick from './Pick';
import RoomsExcel from './RoomsExcel';

const ROOM_KINDS = options(ROOM_LABELS);
const DEFAULT_DISTANCE_M = 20;

type Change = (update: (draft: Draft) => Draft) => void;

interface DwellingFormProps {
  draft: Draft;
  onChange: Change;
  onSubmit: () => void;
  calculating: boolean;
}

/** Why the data cannot be calculated yet, in the words of the user. */
export function problemsOf({ rooms, equipment }: DwellingInput): string[] {
  const problems: string[] = [];
  if (!rooms.length) problems.push('Agrega al menos un ambiente.');
  if (rooms.some((r) => !r.name.trim())) problems.push('Hay ambientes sin nombre.');
  const names = rooms.map((r) => r.name.trim());
  const repeated = names.find((name, i) => name && names.indexOf(name) !== i);
  if (repeated) problems.push(`El ambiente «${repeated}» está repetido.`);
  const noArea = rooms.filter((r) => !(r.areaM2 >= 0.1)).map((r) => r.name || 'sin nombre');
  if (noArea.length) problems.push(`Falta el área de: ${noArea.join(', ')}.`);
  if (equipment.some((e) => !e.name.trim())) problems.push('Hay equipos sin nombre.');
  const lost = equipment.filter((e) => e.name.trim() && !names.includes(e.room));
  if (lost.length) {
    problems.push(`Elige el ambiente de: ${lost.map((e) => e.name).join(', ')}.`);
  }
  const noPower = equipment.filter((e) => e.name.trim() && !(e.watts > 0));
  if (noPower.length) {
    problems.push(`Faltan los watts de: ${noPower.map((e) => e.name).join(', ')}.`);
  }
  return problems;
}

export default function DwellingForm({
  draft,
  onChange,
  onSubmit,
  calculating,
}: DwellingFormProps) {
  const { input, places, panelRoom, excluded } = draft;
  const { rooms, equipment } = input;
  const queryClient = useQueryClient();
  const { data: catalog = [] } = useQuery({
    queryKey: ['equipment-catalog'],
    queryFn: dwellingApi.catalog,
    staleTime: 5 * 60 * 1000,
  });
  const saveToCatalog = useMutation({
    mutationFn: dwellingApi.addToCatalog,
    onSuccess: (items) => {
      queryClient.setQueryData(['equipment-catalog'], items);
      toast.success('Equipo guardado en tu catálogo');
    },
    onError: () => toast.error('No se pudo guardar el equipo'),
  });

  const setInput = useCallback(
    (update: (current: DwellingInput) => Partial<DwellingInput>) =>
      onChange((d) => ({ ...d, input: { ...d.input, ...update(d.input) } })),
    [onChange],
  );

  /** Names of the rooms being retyped: while one is empty, its equipment still has it. */
  const erased = useRef(new Map<number, string>());

  const setRoom = (index: number, change: Partial<Room>) => {
    const oldName = erased.current.get(index) ?? rooms[index].name;
    if (change.name === '') erased.current.set(index, oldName);
    else if (change.name) erased.current.delete(index);
    onChange((d) => {
      const next = { ...d.input.rooms[index], ...change };
      const renamed = !!change.name && !!oldName && oldName !== change.name;
      const newPlaces = { ...d.places };
      if (renamed && newPlaces[oldName]) {
        newPlaces[next.name] = newPlaces[oldName];
        delete newPlaces[oldName];
      }
      return {
        ...d,
        places: newPlaces,
        panelRoom: renamed && d.panelRoom === oldName ? next.name : d.panelRoom,
        input: {
          ...d.input,
          rooms: d.input.rooms.map((r, i) => (i === index ? next : r)),
          // What is in a room follows it when it is renamed
          equipment: renamed
            ? d.input.equipment.map((e) => (e.room === oldName ? { ...e, room: next.name } : e))
            : d.input.equipment,
        },
      };
    });
  };

  const setEquipment = useCallback(
    (index: number, change: Partial<Equipment>) =>
      setInput((i) => ({
        equipment: i.equipment.map((e, at) => (at === index ? { ...e, ...change } : e)),
      })),
    [setInput],
  );
  const removeEquipment = useCallback(
    (index: number) =>
      setInput((i) => ({ equipment: i.equipment.filter((_, at) => at !== index) })),
    [setInput],
  );
  const { mutate: saveItem } = saveToCatalog;
  const keepInCatalog = useCallback(
    (item: Equipment) =>
      saveItem({
        name: item.name.trim(),
        kind: item.kind,
        watts: item.watts,
        connection: item.connection ?? '120',
        averageWatts: item.averageWatts,
        hoursPerDay: item.hoursPerDay,
      }),
    [saveItem],
  );

  const roomNames = [...new Set(rooms.map((r) => r.name.trim()).filter(Boolean))];
  const placed = roomNames.filter((name) => places[name]);
  const labels = [...new Set(equipment.map((e) => e.circuit).filter(Boolean))];
  const totalArea = rooms.reduce((sum, r) => sum + (r.areaM2 || 0), 0);
  const totalWatts = equipment.reduce((sum, e) => sum + (e.watts || 0) * (e.quantity ?? 1), 0);
  const problems = problemsOf(input);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!problems.length) onSubmit();
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <RoomsExcel
        current={{
          rooms: rooms.filter((r) => r.name.trim()),
          equipment: equipment.filter((e) => e.name.trim()),
        }}
        onLoad={(data) => setInput(() => data)}
      />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Vivienda y servicio</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-2">
            <Label htmlFor="dwelling">Vivienda</Label>
            <Pick
              id="dwelling"
              value={input.dwelling}
              options={[
                { value: 'house', label: 'Casa' },
                { value: 'apartment', label: 'Apartamento' },
              ]}
              onChange={(dwelling) => setInput(() => ({ dwelling }))}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="service">Servicio eléctrico</Label>
            <Pick<Service>
              id="service"
              value={input.service}
              options={options(SERVICE_LABELS)}
              onChange={(service) => setInput(() => ({ service }))}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="feeder-length">Del medidor al panel (m)</Label>
            <Input
              id="feeder-length"
              type="number"
              min={1}
              max={1000}
              step="any"
              value={input.feeder?.lengthM ?? ''}
              onChange={(e) =>
                setInput((i) => ({
                  feeder: { ...i.feeder, lengthM: Number(e.target.value) || undefined },
                }))
              }
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="feeder-material">Cable del alimentador</Label>
            <Pick
              id="feeder-material"
              value={input.feeder?.material ?? 'Cu'}
              options={[
                { value: 'Cu', label: 'Cobre' },
                { value: 'Al', label: 'Aluminio' },
              ]}
              onChange={(material) => setInput((i) => ({ feeder: { ...i.feeder, material } }))}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="ambient">Temperatura del lugar (°C)</Label>
            <Input
              id="ambient"
              type="number"
              min={-10}
              max={60}
              placeholder="35"
              value={input.conditions?.ambientC ?? ''}
              onChange={(e) =>
                setInput((i) => ({
                  conditions: {
                    ...i.conditions,
                    ambientC: e.target.value === '' ? undefined : Number(e.target.value),
                  },
                }))
              }
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="bundled">Conductores por tubería</Label>
            <Input
              id="bundled"
              type="number"
              min={1}
              max={40}
              step={1}
              placeholder="3"
              value={input.conditions?.conductorsPerConduit ?? ''}
              onChange={(e) =>
                setInput((i) => ({
                  conditions: {
                    ...i.conditions,
                    conductorsPerConduit: Number(e.target.value) || undefined,
                  },
                }))
              }
            />
          </div>
          {placed.length > 0 && (
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="panel-room">¿Dónde está el panel?</Label>
              <Pick
                id="panel-room"
                value={placed.includes(panelRoom) ? panelRoom : ''}
                placeholder="Elige un ambiente del plano"
                options={placed.map((name) => ({
                  value: name,
                  label: `${name} · piso ${places[name].level}`,
                }))}
                onChange={(name) =>
                  onChange((d) => ({
                    ...d,
                    panelRoom: name,
                    input: { ...d.input, rooms: withDistances(d.input.rooms, d.places, name) },
                  }))
                }
              />
              <p className="text-xs text-muted-foreground">
                Con ese dato se estima la distancia de cable a cada ambiente. Puedes corregirla.
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <CardTitle className="text-base">Ambientes</CardTitle>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setInput((i) => ({ rooms: [...i.rooms, { name: '', areaM2: 0 }] }))}
          >
            <Plus className="size-4" />
            Agregar ambiente
          </Button>
        </CardHeader>
        <CardContent className="space-y-2">
          {rooms.length === 0 && (
            <p className="text-sm text-muted-foreground">
              Agrega los ambientes, cárgalos desde Excel o llévalos desde un plano.
            </p>
          )}
          {rooms.length > 0 && (
            <div
              className="hidden gap-2 px-1 text-xs text-muted-foreground md:grid md:grid-cols-[2fr_1.4fr_7rem_5rem_8rem_2.5rem]"
              aria-hidden
            >
              <span>Nombre</span>
              <span>Tipo</span>
              <span>Área (m²)</span>
              <span>Piso</span>
              <span>Al panel (m)</span>
            </div>
          )}
          <ul className="space-y-2">
            {rooms.map((room, i) => (
              <li
                key={i}
                className="grid grid-cols-2 gap-2 md:grid-cols-[2fr_1.4fr_7rem_5rem_8rem_2.5rem]"
              >
                <Input
                  placeholder="Nombre"
                  value={room.name}
                  onChange={(e) => setRoom(i, { name: e.target.value })}
                  className="col-span-2 md:col-span-1"
                  aria-label={`Nombre ambiente ${i + 1}`}
                />
                <Pick
                  label={`Tipo ambiente ${i + 1}`}
                  value={room.kind ?? inferRoomKind(room.name)}
                  options={ROOM_KINDS}
                  onChange={(kind) => setRoom(i, { kind })}
                />
                <Input
                  type="number"
                  min={0}
                  step="any"
                  placeholder="m²"
                  value={room.areaM2 || ''}
                  onChange={(e) => setRoom(i, { areaM2: Number(e.target.value) })}
                  aria-label={`Área ambiente ${i + 1}`}
                />
                <Input
                  type="number"
                  step={1}
                  value={room.level ?? 1}
                  onChange={(e) => setRoom(i, { level: Number(e.target.value) })}
                  aria-label={`Piso ambiente ${i + 1}`}
                />
                <Input
                  type="number"
                  min={1}
                  step="any"
                  placeholder={String(DEFAULT_DISTANCE_M)}
                  value={room.distanceM ?? ''}
                  onChange={(e) => setRoom(i, { distanceM: Number(e.target.value) || undefined })}
                  aria-label={`Distancia al panel del ambiente ${i + 1}`}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => {
                    erased.current.clear();
                    setInput((current) => ({
                      rooms: current.rooms.filter((_, at) => at !== i),
                    }));
                  }}
                  aria-label={`Eliminar ambiente ${i + 1}`}
                  className="text-destructive hover:text-destructive"
                >
                  <Trash2 className="size-4" />
                </Button>
              </li>
            ))}
          </ul>
          <p className="pt-1 text-sm text-muted-foreground">
            Total: <strong className="text-foreground">{totalArea.toFixed(2)} m²</strong>
          </p>
          {excluded.length > 0 && (
            <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3">
              <p className="text-sm text-muted-foreground">
                Espacios del plano sin identificar. Agrega los que formen parte de la vivienda:
              </p>
              <div className="flex flex-wrap gap-2">
                {excluded.map((room) => (
                  <Button
                    key={room.name}
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      onChange((d) => ({
                        ...d,
                        excluded: d.excluded.filter((r) => r.name !== room.name),
                        input: { ...d.input, rooms: [...d.input.rooms, room] },
                      }))
                    }
                  >
                    <Plus className="size-3.5" />
                    {room.name} · {room.areaM2.toFixed(1)} m²
                  </Button>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <div className="space-y-1">
            <CardTitle className="text-base">Equipos</CardTitle>
            <CardDescription>
              Escribe los watts de la placa. Al elegir un equipo de la lista se llenan sus datos
              típicos.
            </CardDescription>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() =>
              setInput((i) => ({
                equipment: [
                  ...i.equipment,
                  // Usually several of the same room are listed one after another
                  {
                    name: '',
                    room:
                      i.equipment[i.equipment.length - 1]?.room ??
                      (roomNames.length === 1 ? roomNames[0] : ''),
                    kind: 'receptacle',
                    watts: 0,
                  },
                ],
              }))
            }
          >
            <Plus className="size-4" />
            Agregar equipo
          </Button>
        </CardHeader>
        <CardContent className="space-y-2">
          <datalist id="equipment-catalog">
            {catalog.map((entry) => (
              <option key={entry.name} value={entry.name} />
            ))}
          </datalist>
          <datalist id="circuit-labels">
            {labels.map((label) => (
              <option key={label} value={label} />
            ))}
          </datalist>
          <ul className="space-y-2">
            {equipment.map((item, i) => (
              <EquipmentRow
                key={i}
                item={item}
                index={i}
                roomNames={roomNames}
                service={input.service}
                catalog={catalog}
                onChange={setEquipment}
                onRemove={removeEquipment}
                onSaveToCatalog={keepInCatalog}
              />
            ))}
          </ul>
          <p className="pt-1 text-sm text-muted-foreground">
            Total:{' '}
            <strong className="text-foreground">{totalWatts.toLocaleString('en-US')} W</strong> de
            placa
          </p>
        </CardContent>
      </Card>

      {rooms.length > 0 && problems.length > 0 && (
        <ul
          id="form-problems"
          className="list-disc space-y-1 rounded-lg border border-border bg-muted/30 py-3 pr-3 pl-8 text-sm"
        >
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}
      <Button
        type="submit"
        className="w-full"
        disabled={calculating || problems.length > 0}
        aria-describedby={problems.length ? 'form-problems' : undefined}
      >
        {calculating && <Loader2 className="size-4 animate-spin" />}
        {calculating ? 'Calculando...' : 'Calcular'}
      </Button>
    </form>
  );
}
