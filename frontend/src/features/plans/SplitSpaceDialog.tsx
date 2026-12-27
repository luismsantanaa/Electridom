import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { DetectedSpace } from '@shared/types/plan.types';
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
import { boundsOf, shareBefore, type Axis } from './space-geometry';

interface SplitSpaceDialogProps {
  space: DetectedSpace;
  /** Drawings have Y pointing up; pictures, down. */
  flipY: boolean;
  saving: boolean;
  onSplit: (line: {
    start: [number, number];
    end: [number, number];
    names: [string, string];
  }) => void;
  onClose: () => void;
}

export default function SplitSpaceDialog({
  space,
  flipY,
  saving,
  onSplit,
  onClose,
}: SplitSpaceDialogProps) {
  const base = space.name?.trim() || 'Espacio';
  const [axis, setAxis] = useState<Axis>('x');
  const [percent, setPercent] = useState(50);
  const [names, setNames] = useState<[string, string]>([`${base} A`, `${base} B`]);

  const { left, bottom, right, top } = boundsOf(space.vertices);
  const [width, height] = [right - left, top - bottom];
  // On screen the position grows to the right or downwards
  const fraction = axis === 'y' && flipY ? 1 - percent / 100 : percent / 100;
  const at = axis === 'x' ? left + width * fraction : bottom + height * fraction;
  const before = shareBefore(space.vertices, axis, at);
  const first = axis === 'y' && flipY ? 1 - before : before;
  const screenY = (y: number) => (flipY ? top - y : y - bottom);
  const unit = Math.max(width, height) / 100;

  const submit = () => {
    const line: { start: [number, number]; end: [number, number] } =
      axis === 'x' ? { start: [at, bottom], end: [at, top] } : { start: [left, at], end: [right, at] };
    // The server names first the part at one side of the line; send them in its order
    const [one, two] = names.map((n) => n.trim());
    onSplit({ ...line, names: axis === 'x' || flipY ? [two, one] : [one, two] });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Dividir {base}</DialogTitle>
          <DialogDescription>Mueve la línea hasta donde se separan los dos espacios.</DialogDescription>
        </DialogHeader>
        <Tabs value={axis} onValueChange={(value) => setAxis(value as Axis)}>
          <TabsList>
            <TabsTrigger value="x">Izquierda y derecha</TabsTrigger>
            <TabsTrigger value="y">Arriba y abajo</TabsTrigger>
          </TabsList>
        </Tabs>
        <svg
          viewBox={`${-2 * unit} ${-2 * unit} ${width + 4 * unit} ${height + 4 * unit}`}
          className="mx-auto max-h-64 w-full"
          role="img"
          aria-label={`Contorno de ${base} con la línea que lo divide`}
        >
          <polygon
            points={space.vertices.map((v) => `${v.x - left},${screenY(v.y)}`).join(' ')}
            className="fill-primary/15 stroke-primary"
            strokeWidth={unit}
          />
          {axis === 'x' ? (
            <line x1={at - left} x2={at - left} y1={0} y2={height} className="stroke-destructive" strokeWidth={1.2 * unit} />
          ) : (
            <line x1={0} x2={width} y1={screenY(at)} y2={screenY(at)} className="stroke-destructive" strokeWidth={1.2 * unit} />
          )}
        </svg>
        <div className="space-y-2">
          <Label htmlFor="split-position">Posición de la línea</Label>
          <input
            id="split-position"
            type="range"
            min={3}
            max={97}
            value={percent}
            onChange={(e) => setPercent(Number(e.target.value))}
            className="w-full accent-primary"
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          {[first, 1 - first].map((share, index) => (
            <div key={index} className="space-y-1">
              <Label htmlFor={`split-name-${index}`}>
                {(axis === 'x' ? ['Izquierda', 'Derecha'] : ['Arriba', 'Abajo'])[index]}:{' '}
                {(share * space.area_m2).toFixed(2)} m²
              </Label>
              <Input
                id={`split-name-${index}`}
                value={names[index]}
                maxLength={255}
                onChange={(e) =>
                  setNames((old) => (index ? [old[0], e.target.value] : [e.target.value, old[1]]))
                }
              />
            </div>
          ))}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button type="button" onClick={submit} disabled={saving || names.some((n) => !n.trim())}>
            {saving && <Loader2 className="size-4 animate-spin" />}
            Dividir
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
