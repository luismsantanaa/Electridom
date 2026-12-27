import { useState, type MouseEvent } from 'react';
import { Loader2, Trash2 } from 'lucide-react';
import type { Model3D } from '@shared/types/plan.types';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { boxOf, DEFAULTS, type Opening, openingsOf, placeOn, resize, widthOf } from './openings';

type Tool = 'select' | 'door' | 'window';

interface OpeningsEditorProps {
  model: Model3D;
  saving: boolean;
  onSave: (before: Opening[], now: Opening[]) => void;
  onClose: () => void;
}

const HINTS: Record<Tool, string> = {
  select: 'Haz clic en una puerta o ventana para cambiarla o quitarla.',
  door: 'Haz clic en el muro donde va la puerta.',
  window: 'Haz clic en el muro donde va la ventana.',
};
const NAMES = { door: 'Puerta', window: 'Ventana' };
const COLORS = { door: '#16a34a', window: '#2563eb' };

export default function OpeningsEditor({ model, saving, onSave, onClose }: OpeningsEditorProps) {
  const [before] = useState(() => openingsOf(model));
  const [openings, setOpenings] = useState(before);
  const [index, setIndex] = useState(0);
  const [tool, setTool] = useState<Tool>('select');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [message, setMessage] = useState('');

  const level = model.levels[index];
  const box = boxOf(level);
  const thickness = model.standards.wall_thickness_m;
  const here = openings.filter((o) => o.level === level.level);
  const selected = here.find((o) => o.id === selectedId);

  const change = (update: (opening: Opening) => Opening) =>
    setOpenings((old) =>
      old.map((o) => {
        if (o.id !== selectedId) return o;
        // One read from the plan is replaced by one of the user when it changes
        const own = o.read ? { ...o, id: `user-${crypto.randomUUID()}`, read: false } : o;
        if (o.read) setSelectedId(own.id);
        return update(own);
      }),
    );

  const add = (event: MouseEvent<SVGSVGElement>) => {
    if (tool === 'select') {
      setSelectedId(null);
      return;
    }
    const svg = event.currentTarget;
    const matrix = svg.getScreenCTM?.();
    if (!matrix) return;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    const { width, sill, height } = DEFAULTS[tool];
    // On the drawing Y points down, and up on the plan
    const place = placeOn(level.walls, [point.x, 2 * box.y + box.height - point.y], width);
    if (!place) {
      setMessage('Ahí no hay un muro. Haz clic más cerca de uno.');
      return;
    }
    const id = `user-${crypto.randomUUID()}`;
    setOpenings((old) => [
      ...old,
      { id, kind: tool, level: level.level, ...place, sill, height, read: false },
    ]);
    setSelectedId(id);
    setMessage('');
  };

  const y = (value: number) => 2 * box.y + box.height - value;
  const field = (
    id: string,
    label: string,
    value: number,
    limits: { min: number; max: number },
    apply: (value: number) => void,
  ) => (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        key={selected?.id}
        type="number"
        step={0.05}
        min={limits.min}
        max={limits.max}
        defaultValue={Number(value.toFixed(2))}
        className="w-28"
        onChange={(event) => {
          const typed = Number(event.target.value);
          if (event.target.value && typed >= limits.min && typed <= limits.max) apply(typed);
        }}
      />
    </div>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[95vh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Puertas y ventanas</DialogTitle>
          <DialogDescription>{message || HINTS[tool]}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-3">
          {model.levels.length > 1 && (
            <Tabs
              value={String(index)}
              onValueChange={(value) => {
                setIndex(Number(value));
                setSelectedId(null);
              }}
            >
              <TabsList>
                {model.levels.map((l, i) => (
                  <TabsTrigger key={l.level} value={String(i)}>
                    Nivel {l.level}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          )}
          {(
            [
              ['select', 'Elegir'],
              ['door', 'Agregar puerta'],
              ['window', 'Agregar ventana'],
            ] as const
          ).map(([value, label]) => (
            <Button
              key={value}
              type="button"
              size="sm"
              variant={tool === value ? 'default' : 'outline'}
              aria-pressed={tool === value}
              onClick={() => {
                setTool(value);
                setMessage('');
              }}
            >
              {label}
            </Button>
          ))}
        </div>

        <svg
          viewBox={`${box.x} ${box.y} ${box.width} ${box.height}`}
          className={`h-[52vh] w-full rounded-lg border border-border bg-white ${tool === 'select' ? '' : 'cursor-crosshair'}`}
          role="group"
          aria-label={`Planta del nivel ${level.level}`}
          onClick={add}
        >
          {level.spaces.map((space, i) => (
            <polygon
              key={i}
              points={space.points.map(([px, py]) => `${px},${y(py)}`).join(' ')}
              fill="#f1f5f9"
            />
          ))}
          {level.walls.map((w, i) => (
            <line
              key={i}
              x1={w.x1}
              y1={y(w.y1)}
              x2={w.x2}
              y2={y(w.y2)}
              stroke="#475569"
              strokeWidth={w.thickness ?? thickness}
            />
          ))}
          {here.map((o) => (
            <line
              key={o.id}
              x1={o.start[0]}
              y1={y(o.start[1])}
              x2={o.end[0]}
              y2={y(o.end[1])}
              stroke={o.id === selectedId ? '#ea580c' : COLORS[o.kind]}
              strokeWidth={0.28}
              className="cursor-pointer focus-visible:opacity-60"
              role="button"
              tabIndex={0}
              aria-label={`${NAMES[o.kind]} de ${widthOf(o).toFixed(2)} m`}
              onClick={(event) => {
                event.stopPropagation();
                setTool('select');
                setSelectedId(o.id);
              }}
              onKeyDown={(event) => event.key === 'Enter' && setSelectedId(o.id)}
            />
          ))}
        </svg>

        {selected ? (
          <div className="flex flex-wrap items-end gap-3">
            <p className="w-full text-sm font-medium">{NAMES[selected.kind]}</p>
            {field('opening-width', 'Ancho (m)', widthOf(selected), { min: 0.3, max: 8 }, (width) =>
              change((o) => resize(o, width)),
            )}
            {selected.kind === 'window' &&
              field('opening-sill', 'Antepecho (m)', selected.sill, { min: 0, max: 5 }, (sill) =>
                change((o) => ({ ...o, sill })),
              )}
            {field('opening-height', 'Alto (m)', selected.height, { min: 0.2, max: 5 }, (height) =>
              change((o) => ({ ...o, height })),
            )}
            <Button
              type="button"
              variant="outline"
              className="text-destructive"
              onClick={() => {
                setOpenings((old) => old.filter((o) => o.id !== selected.id));
                setSelectedId(null);
              }}
            >
              <Trash2 className="size-4" />
              Quitar
            </Button>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            {here.filter((o) => o.kind === 'door').length} puertas (verde) y{' '}
            {here.filter((o) => o.kind === 'window').length} ventanas (azul) en este nivel.
          </p>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button type="button" onClick={() => onSave(before, openings)} disabled={saving || openings === before}>
            {saving && <Loader2 className="size-4 animate-spin" />}
            Guardar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
