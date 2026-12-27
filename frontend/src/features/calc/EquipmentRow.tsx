import { memo, useState } from 'react';
import { BookmarkPlus, ChevronDown, Trash2 } from 'lucide-react';
import type { CatalogItem, Equipment, Service } from '@shared/types/dwelling.types';
import { CONNECTION_LABELS, EQUIPMENT_LABELS, options } from '@shared/utils/dwelling-labels';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import Pick from './Pick';

const KINDS = options(EQUIPMENT_LABELS);

interface EquipmentRowProps {
  item: Equipment;
  index: number;
  roomNames: string[];
  service: Service;
  catalog: CatalogItem[];
  onChange: (index: number, change: Partial<Equipment>) => void;
  onRemove: (index: number) => void;
  onSaveToCatalog: (item: Equipment) => void;
}

const numberOrNothing = (text: string) => (text === '' ? undefined : Number(text));

function EquipmentRow({
  item,
  index,
  roomNames,
  service,
  catalog,
  onChange,
  onRemove,
  onSaveToCatalog,
}: EquipmentRowProps) {
  const [open, setOpen] = useState(false);
  const n = index + 1;
  const connections = options(CONNECTION_LABELS).filter(
    ({ value }) =>
      value === '120' ||
      value === item.connection ||
      (value === '240' ? service !== '120' : service === '120/208'),
  );

  const rename = (name: string) => {
    const known = catalog.find((entry) => entry.name === name);
    onChange(
      index,
      known
        ? {
            name,
            kind: known.kind,
            watts: known.watts,
            connection: service === '120' ? '120' : known.connection,
            averageWatts: known.averageWatts,
            hoursPerDay: known.hoursPerDay,
          }
        : { name },
    );
  };

  const field = (
    key: 'powerFactor' | 'averageWatts' | 'hoursPerDay',
    label: string,
    limits: { min: number; max?: number; step?: number },
    placeholder?: string,
  ) => (
    <div className="space-y-1">
      <Label htmlFor={`equipment-${index}-${key}`} className="text-xs text-muted-foreground">
        {label}
      </Label>
      <Input
        id={`equipment-${index}-${key}`}
        type="number"
        value={item[key] ?? ''}
        placeholder={placeholder}
        step={limits.step ?? 'any'}
        min={limits.min}
        max={limits.max}
        onChange={(e) => onChange(index, { [key]: numberOrNothing(e.target.value) })}
      />
    </div>
  );

  return (
    <li className="rounded-lg border border-border/60 p-2">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-[minmax(9rem,2fr)_minmax(8rem,1.5fr)_minmax(8rem,1.3fr)_4.5rem_6rem_7rem_auto]">
        <Input
          list="equipment-catalog"
          placeholder="Equipo"
          value={item.name}
          onChange={(e) => rename(e.target.value)}
          className="col-span-2 lg:col-span-1"
          aria-label={`Equipo ${n}`}
        />
        <Pick
          label={`Ambiente del equipo ${n}`}
          value={roomNames.includes(item.room) ? item.room : ''}
          options={roomNames.map((name) => ({ value: name, label: name }))}
          onChange={(room) => onChange(index, { room })}
          placeholder="Ambiente"
        />
        <Pick
          label={`Tipo del equipo ${n}`}
          value={item.kind}
          options={KINDS}
          onChange={(kind) => onChange(index, { kind })}
        />
        <Input
          type="number"
          min={1}
          max={200}
          step={1}
          value={item.quantity ?? 1}
          onChange={(e) => onChange(index, { quantity: Number(e.target.value) || undefined })}
          aria-label={`Cantidad del equipo ${n}`}
        />
        <Input
          type="number"
          min={0}
          step="any"
          placeholder="Watts"
          value={item.watts || ''}
          onChange={(e) => onChange(index, { watts: Number(e.target.value) })}
          aria-label={`Watts del equipo ${n}`}
        />
        <Pick
          label={`Conexión del equipo ${n}`}
          value={item.connection ?? '120'}
          options={connections}
          onChange={(connection) => onChange(index, { connection })}
        />
        <div className="col-span-2 flex justify-end lg:col-span-1">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-expanded={open}
            aria-label={`Más datos del equipo ${n}`}
            onClick={() => setOpen(!open)}
          >
            <ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => onRemove(index)}
            aria-label={`Eliminar equipo ${n}`}
            className="text-destructive hover:text-destructive"
          >
            <Trash2 className="size-4" />
          </Button>
        </div>
      </div>

      {open && (
        <div className="mt-3 grid grid-cols-2 items-end gap-3 border-t border-border/60 pt-3 md:grid-cols-5">
          {field('averageWatts', 'Consumo real (W)', { min: 0 }, 'Igual a la placa')}
          {field('hoursPerDay', 'Horas por día', { min: 0, max: 24 })}
          {field('powerFactor', 'Factor de potencia', { min: 0.1, max: 1, step: 0.01 }, 'Automático')}
          <div className="space-y-1">
            <Label htmlFor={`equipment-${index}-circuit`} className="text-xs text-muted-foreground">
              Circuito
            </Label>
            <Input
              id={`equipment-${index}-circuit`}
              list="circuit-labels"
              maxLength={60}
              placeholder="Automático"
              value={item.circuit ?? ''}
              onChange={(e) => onChange(index, { circuit: e.target.value || undefined })}
            />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={item.continuous ?? false}
                onCheckedChange={(checked) =>
                  onChange(index, { continuous: checked === true || undefined })
                }
              />
              Más de 3 horas seguidas
            </label>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!item.name.trim() || !item.watts}
              onClick={() => onSaveToCatalog(item)}
            >
              <BookmarkPlus className="size-4" />
              Guardar en mi catálogo
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}

export default memo(EquipmentRow);
