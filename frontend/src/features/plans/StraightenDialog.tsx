import { useEffect, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { plansApi } from '@shared/api/plans.api';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

type Corner = [number, number];

interface StraightenDialogProps {
  planId: string;
  /** The photo was straightened before: it can go back to the one that was uploaded. */
  straightened: boolean;
  onStraighten: (corners: Corner[]) => void;
  onRestore: () => void;
  onClose: () => void;
}

const START: Corner[] = [
  [0.15, 0.15],
  [0.85, 0.15],
  [0.85, 0.85],
  [0.15, 0.85],
];
const NAMES = ['arriba a la izquierda', 'arriba a la derecha', 'abajo a la derecha', 'abajo a la izquierda'];
const STEP = 0.004;
const inside = (value: number) => Math.min(1, Math.max(0, value));

export default function StraightenDialog({
  planId,
  straightened,
  onStraighten,
  onRestore,
  onClose,
}: StraightenDialogProps) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [corners, setCorners] = useState(START);
  const [dragged, setDragged] = useState<number | null>(null);

  useEffect(() => {
    let current: string | null = null;
    let closed = false;
    plansApi
      .getDownloadObjectUrl(planId, true)
      .then((address) => {
        if (closed) URL.revokeObjectURL(address);
        else setUrl((current = address));
      })
      .catch(() => setFailed(true));
    return () => {
      closed = true;
      if (current) URL.revokeObjectURL(current);
    };
  }, [planId]);

  const move = (index: number, corner: Corner) =>
    setCorners((old) => old.map((c, i) => (i === index ? [inside(corner[0]), inside(corner[1])] : c)));

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (dragged === null) return;
    const box = event.currentTarget.getBoundingClientRect();
    move(dragged, [
      (event.clientX - box.left) / box.width,
      (event.clientY - box.top) / box.height,
    ]);
  };

  const onKeyDown = (index: number, event: KeyboardEvent) => {
    const steps: Record<string, Corner> = {
      ArrowLeft: [-STEP, 0],
      ArrowRight: [STEP, 0],
      ArrowUp: [0, -STEP],
      ArrowDown: [0, STEP],
    };
    const step = steps[event.key];
    if (!step) return;
    event.preventDefault();
    const times = event.shiftKey ? 10 : 1;
    move(index, [corners[index][0] + step[0] * times, corners[index][1] + step[1] * times]);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[95vh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Enderezar la foto</DialogTitle>
          <DialogDescription>
            Pon los cuatro puntos en las esquinas de algo que sea un rectángulo: el marco de la
            lámina o la casa completa. Las marcas que ya hiciste sobre la foto se pierden.
          </DialogDescription>
        </DialogHeader>
        {failed && <p className="text-sm text-destructive">No se pudo cargar la foto.</p>}
        {!url && !failed && <Loader2 className="mx-auto my-16 size-8 animate-spin text-primary" />}
        {url && (
          <div
            className="relative mx-auto w-fit touch-none select-none"
            onPointerMove={onPointerMove}
            onPointerUp={() => setDragged(null)}
            onPointerLeave={() => setDragged(null)}
          >
            <img src={url} alt="Foto original del plano" className="max-h-[60vh]" draggable={false} />
            <svg
              viewBox="0 0 1 1"
              preserveAspectRatio="none"
              className="pointer-events-none absolute inset-0 size-full"
              aria-hidden
            >
              <polygon
                points={corners.map((c) => c.join(',')).join(' ')}
                fill="#2563eb"
                fillOpacity={0.12}
                stroke="#2563eb"
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
              />
            </svg>
            {corners.map(([x, y], index) => (
              <button
                key={index}
                type="button"
                aria-label={`Esquina ${NAMES[index]}. Muévela con las flechas`}
                className="absolute size-6 -translate-x-1/2 -translate-y-1/2 cursor-grab rounded-full border-2 border-blue-600 bg-white/60 focus-visible:ring-4 focus-visible:ring-blue-400 focus-visible:outline-none"
                style={{ left: `${x * 100}%`, top: `${y * 100}%` }}
                onPointerDown={(event) => {
                  event.preventDefault();
                  event.currentTarget.focus();
                  setDragged(index);
                }}
                onKeyDown={(event) => onKeyDown(index, event)}
              />
            ))}
          </div>
        )}
        <DialogFooter>
          {straightened && (
            <Button type="button" variant="ghost" className="sm:mr-auto" onClick={onRestore}>
              Volver a la foto original
            </Button>
          )}
          <Button type="button" variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="button" disabled={!url} onClick={() => onStraighten(corners)}>
            Enderezar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
