import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ImagePlus,
  Loader2,
  Scan,
  Move,
  RotateCw,
  Ruler,
  ScanSearch,
  ScanText,
  Slice,
  SquareDashed,
  X,
} from 'lucide-react';
import type {
  DetectedSpace,
  PhotoDimensions,
  PhotoSettings,
  PhotoSheets,
  Point,
  SheetKind,
  WrittenNumber,
} from '@shared/types/plan.types';
import {
  areaBetween,
  isMarked,
  parseMeters,
  numberState,
  straighten,
  turnMarks,
  typeDimension,
} from '@shared/utils/photo-marks';
import DimensionReview from './DimensionReview';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type Tool = 'move' | 'reference' | 'area' | 'divider' | 'dimension';
type Box = { x: number; y: number; width: number; height: number };

interface PhotoReaderProps {
  /** Open the tool that straightens a photo taken at an angle. */
  onStraighten?: () => void;
  imageUrl: string | null;
  width: number;
  height: number;
  settings: PhotoSettings;
  spaces: DetectedSpace[];
  metersPerPixel: number | null;
  sheets?: PhotoSheets | null;
  dimensions?: PhotoDimensions | null;
  /** Second sheet, with the size of the first one. */
  secondUrl?: string | null;
  onAddSheet?: (file: File) => Promise<void>;
  onRemoveSheet?: () => Promise<void>;
  /** Saves the marks and reads the picture again. */
  onRead: (settings: PhotoSettings) => Promise<void>;
}

const TOOLS: { tool: Tool; label: string; icon: typeof Ruler; hint: string }[] = [
  { tool: 'move', label: 'Mover', icon: Move, hint: 'Arrastra para mover y usa la rueda para acercar.' },
  {
    tool: 'reference',
    label: 'Medida conocida',
    icon: Ruler,
    hint: 'Marca los dos extremos de una distancia que conozcas. Cuanto más larga, más exactas las áreas.',
  },
  {
    tool: 'area',
    label: 'Planta',
    icon: SquareDashed,
    hint: 'Marca dos esquinas opuestas para encerrar una planta. La primera es el nivel 1.',
  },
  {
    tool: 'divider',
    label: 'Separar espacios',
    icon: Slice,
    hint: 'Marca los dos extremos de una línea donde termina un espacio abierto y empieza otro.',
  },
];

const DIMENSION_TOOL = {
  tool: 'dimension' as const,
  label: 'Cotas',
  icon: ScanText,
  hint: 'Toca un número del plano para escribir su valor. Verde: comprobada. Amarillo: por revisar. Azul: escrita por ti.',
};

const NUMBER_COLORS = {
  checked: '#059669',
  doubtful: '#d97706',
  typed: '#2563eb',
  unread: '#94a3b8',
};

const SHEET_LABELS: Record<SheetKind, string> = {
  spaces: 'Lámina de espacios',
  dimensions: 'Lámina de medidas',
  other: 'Otra lámina',
};

/** Pointer travel, in screen pixels, that makes a drag and not a click. */
const DRAG_PX = 4;
const MAX_ZOOM = 12;

function nextTool(marks: PhotoSettings): Tool {
  if (!marks.reference) return 'reference';
  return marks.areas.length ? 'move' : 'area';
}

export default function PhotoReader({
  imageUrl,
  width,
  height,
  settings,
  spaces,
  metersPerPixel,
  sheets,
  dimensions,
  secondUrl,
  onAddSheet,
  onRemoveSheet,
  onRead,
  onStraighten,
}: PhotoReaderProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [marks, setMarks] = useState(settings);
  const [metersText, setMetersText] = useState(
    settings.reference ? String(settings.reference.meters) : '',
  );
  const [line, setLine] = useState<{ start: Point; end: Point } | null>(settings.reference);
  const [tool, setTool] = useState<Tool>(() => nextTool(settings));
  const [first, setFirst] = useState<Point | null>(null);
  const [pointer, setPointer] = useState<Point | null>(null);
  const [view, setView] = useState<Box>({ x: 0, y: 0, width, height });
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const hasDimensions = sheets?.second?.kind === 'dimensions';
  const [showSecond, setShowSecond] = useState(
    () => hasDimensions && nextTool(settings) === 'reference',
  );
  const shownUrl = showSecond && secondUrl ? secondUrl : imageUrl;
  const drag = useRef<{ x: number; y: number; view: Box; moved: boolean } | null>(null);

  const [selected, setSelected] = useState<WrittenNumber | null>(null);
  const numbers = dimensions?.numbers ?? [];
  const tools = numbers.length ? [...TOOLS, DIMENSION_TOOL] : TOOLS;

  const meters = parseMeters(metersText);
  const draft: PhotoSettings = {
    ...marks,
    reference: line && meters ? { ...line, meters } : null,
  };
  const changed = JSON.stringify(draft) !== JSON.stringify(settings);
  // Marks keep their thickness on screen at any zoom
  const unit = view.width / 900;

  const toImage = (clientX: number, clientY: number): Point => {
    const box = svgRef.current!.getBoundingClientRect();
    const scale = Math.max(view.width / box.width, view.height / box.height);
    return {
      x: view.x + view.width / 2 + (clientX - box.left - box.width / 2) * scale,
      y: view.y + view.height / 2 + (clientY - box.top - box.height / 2) * scale,
    };
  };
  const toImageRef = useRef(toImage);
  useEffect(() => {
    toImageRef.current = toImage;
  });

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    // React attaches wheel listeners as passive, and those cannot stop the page scroll
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const at = toImageRef.current(event.clientX, event.clientY);
      setView((old) => {
        const next = Math.min(
          width,
          Math.max(width / MAX_ZOOM, old.width * 1.0015 ** event.deltaY),
        );
        const factor = next / old.width;
        return {
          x: at.x - (at.x - old.x) * factor,
          y: at.y - (at.y - old.y) * factor,
          width: next,
          height: old.height * factor,
        };
      });
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [width]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setFirst(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const choose = (next: Tool) => {
    setTool(next);
    setFirst(null);
    setSelected(null);
    // A known length is on the sheet with the dimensions; the rest, on the other one
    if (hasDimensions && next !== 'move') setShowSecond(next === 'reference' || next === 'dimension');
  };

  const mark = (point: Point) => {
    if (tool === 'move') return;
    if (tool === 'dimension') {
      const far = (n: WrittenNumber) => Math.hypot(n.x - point.x, n.y - point.y);
      const closest = numbers.reduce((a, b) => (far(b) < far(a) ? b : a));
      setSelected(far(closest) <= Math.max(12 * unit, width * 0.012) ? closest : null);
      return;
    }
    const at = {
      x: Math.min(width, Math.max(0, point.x)),
      y: Math.min(height, Math.max(0, point.y)),
    };
    if (!first) {
      setFirst(at);
      return;
    }
    const end = tool === 'area' ? at : straighten(first, at);
    if (Math.hypot(end.x - first.x, end.y - first.y) < 3 * unit) return;
    if (tool === 'area') {
      const area = areaBetween(first, end);
      if (area.right - area.left < 3 * unit || area.bottom - area.top < 3 * unit) return;
      setMarks((old) => ({ ...old, areas: [...old.areas, area] }));
    } else if (tool === 'divider') {
      setMarks((old) => ({ ...old, dividers: [...old.dividers, { start: first, end }] }));
    } else {
      setLine({ start: first, end });
      setMetersText('');
    }
    setFirst(null);
  };

  const save = async (action: () => Promise<void> | undefined) => {
    setSaving(true);
    try {
      await action();
    } finally {
      setSaving(false);
    }
  };
  const read = (next: PhotoSettings) => save(() => onRead(next));

  const remove = (key: 'areas' | 'dividers', index: number) =>
    setMarks((old) => ({ ...old, [key]: old[key].filter((_, i) => i !== index) }));

  const outlines = useMemo(() => {
    if (!metersPerPixel) return [];
    return spaces
      .filter((space) => space.vertices.length > 2)
      .map((space) => {
        const points = space.vertices.map((v) => [v.x / metersPerPixel, v.y / metersPerPixel]);
        const xs = points.map(([x]) => x);
        const ys = points.map(([, y]) => y);
        return {
          space,
          points: points.map((p) => p.join(',')).join(' '),
          x: (Math.min(...xs) + Math.max(...xs)) / 2,
          y: (Math.min(...ys) + Math.max(...ys)) / 2,
        };
      });
  }, [spaces, metersPerPixel]);

  const preview = first && pointer && (tool === 'area' ? pointer : straighten(first, pointer));
  const missing = isMarked(draft)
    ? null
    : !line
    ? 'Falta marcar una medida conocida.'
    : !meters
      ? 'Escribe cuántos metros mide la línea marcada.'
      : !marks.areas.length
        ? 'Falta encerrar al menos una planta.'
        : null;

  return (
    <Card>
      <CardContent className="space-y-3 pt-4">
        <div className="flex flex-wrap items-center gap-2">
          {tools.map(({ tool: value, label, icon: Icon }) => (
            <Button
              key={value}
              type="button"
              size="sm"
              variant={tool === value ? 'default' : 'outline'}
              aria-pressed={tool === value}
              onClick={() => choose(value)}
            >
              <Icon className="size-4" />
              {label}
            </Button>
          ))}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={saving}
            onClick={() => void read(turnMarks(draft, height))}
          >
            <RotateCw className="size-4" />
            Girar
          </Button>
          <Button
            type="button"
            size="sm"
            className="ml-auto"
            disabled={saving || !isMarked(draft) || (!changed && spaces.length > 0)}
            onClick={() => void read(draft)}
          >
            {saving ? <Loader2 className="size-4 animate-spin" /> : <ScanSearch className="size-4" />}
            Leer espacios
          </Button>
        </div>

        {sheets && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {[sheets, ...(sheets.second ? [sheets.second] : [])].map((sheet, index) => (
              <Button
                key={index}
                type="button"
                size="sm"
                variant={showSecond === (index === 1) ? 'secondary' : 'ghost'}
                aria-pressed={showSecond === (index === 1)}
                title={sheet.filename}
                onClick={() => setShowSecond(index === 1)}
              >
                {SHEET_LABELS[sheet.kind ?? 'other']}
              </Button>
            ))}
            {sheets.second ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={saving}
                onClick={() => void save(() => onRemoveSheet?.())}
              >
                <X className="size-4" />
                Quitar la segunda
              </Button>
            ) : (
              <>
                <input
                  ref={fileRef}
                  type="file"
                  className="sr-only"
                  aria-label="Segunda lámina"
                  accept=".png,.jpg,.jpeg,.webp,.tiff"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void save(() => onAddSheet?.(file));
                    event.target.value = '';
                  }}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={saving}
                  onClick={() => fileRef.current?.click()}
                >
                  <ImagePlus className="size-4" />
                  Agregar otra lámina
                </Button>
              </>
            )}
            <span className="text-muted-foreground">
              {!sheets.second &&
                'Con la lámina de medidas y la de espacios se leen mejor las paredes.'}
              {sheets.second && sheets.match === true && 'Las paredes coinciden en ambas láminas.'}
              {sheets.second &&
                sheets.match === false &&
                'Las láminas no coinciden: se usó solo la primera.'}
            </span>
            {onStraighten && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="ml-auto"
                disabled={saving}
                onClick={onStraighten}
              >
                <Scan className="size-4" />
                Enderezar foto
              </Button>
            )}
          </div>
        )}

        <p className="text-sm text-muted-foreground">
          {first ? 'Marca el segundo punto. Esc para cancelar.' : tools.find((t) => t.tool === tool)?.hint}
        </p>

        {line && (
          <div className="flex flex-wrap items-center gap-2">
            <Label htmlFor="photo-meters">La línea marcada mide</Label>
            <Input
              id="photo-meters"
              inputMode="decimal"
              autoFocus={!metersText}
              className="h-8 w-24"
              placeholder="5.74"
              value={metersText}
              onChange={(event) => setMetersText(event.target.value)}
            />
            <span className="text-sm text-muted-foreground">metros</span>
          </div>
        )}

        {tool === 'dimension' && dimensions && (
          <DimensionReview
            dimensions={dimensions}
            imageUrl={hasDimensions && secondUrl ? secondUrl : imageUrl}
            width={width}
            height={height}
            typed={marks.dimensions}
            selected={selected}
            allowed={marks.read_dimensions}
            saving={saving}
            onType={(number, value) => {
              setMarks((old) => ({
                ...old,
                dimensions: typeDimension(old.dimensions, number, value, width),
              }));
              setSelected(null);
            }}
            onAllow={() => void read({ ...draft, read_dimensions: true })}
          />
        )}

        <div className="relative h-[min(75vw,680px)] min-h-[320px] w-full overflow-hidden rounded-lg border border-border bg-muted">
          <svg
            ref={svgRef}
            role="img"
            aria-label="Foto del plano"
            className={`size-full touch-none ${tool === 'move' ? 'cursor-grab' : 'cursor-crosshair'}`}
            viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`}
            onPointerDown={(event) => {
              drag.current = { x: event.clientX, y: event.clientY, view, moved: false };
              event.currentTarget.setPointerCapture?.(event.pointerId);
            }}
            onPointerMove={(event) => {
              setPointer(toImage(event.clientX, event.clientY));
              const from = drag.current;
              if (!from) return;
              const dx = event.clientX - from.x;
              const dy = event.clientY - from.y;
              if (!from.moved && Math.hypot(dx, dy) < DRAG_PX) return;
              from.moved = true;
              const box = event.currentTarget.getBoundingClientRect();
              const scale = Math.max(view.width / box.width, view.height / box.height);
              setView({ ...from.view, x: from.view.x - dx * scale, y: from.view.y - dy * scale });
            }}
            onPointerUp={(event) => {
              const moved = drag.current?.moved;
              drag.current = null;
              if (!moved) mark(toImage(event.clientX, event.clientY));
            }}
            onPointerCancel={() => {
              drag.current = null;
            }}
          >
            {shownUrl && <image href={shownUrl} width={width} height={height} />}
            {outlines.map(({ space, points, x, y }) => (
              <g key={space.id}>
                <polygon
                  points={points}
                  fill="#2563eb"
                  fillOpacity={0.18}
                  stroke="#2563eb"
                  strokeWidth={1.5 * unit}
                />
                <text x={x} y={y} textAnchor="middle" fontSize={11 * unit} fill="#1e3a8a">
                  <tspan x={x}>{space.name}</tspan>
                  <tspan x={x} dy="1.2em">
                    {space.area_m2.toFixed(1)} m²
                  </tspan>
                </text>
              </g>
            ))}
            {marks.areas.map((area, index) => (
              <g key={`area-${index}`}>
                <rect
                  x={area.left}
                  y={area.top}
                  width={area.right - area.left}
                  height={area.bottom - area.top}
                  fill="none"
                  stroke="#059669"
                  strokeDasharray={`${6 * unit} ${4 * unit}`}
                  strokeWidth={2 * unit}
                />
                <text x={area.left} y={area.top - 5 * unit} fontSize={13 * unit} fill="#047857">
                  Nivel {index + 1}
                </text>
              </g>
            ))}
            {marks.dividers.map(({ start, end }, index) => (
              <line
                key={`divider-${index}`}
                x1={start.x}
                y1={start.y}
                x2={end.x}
                y2={end.y}
                stroke="#dc2626"
                strokeWidth={2.5 * unit}
              />
            ))}
            {line && (
              <g stroke="#c026d3" strokeWidth={2.5 * unit}>
                <line x1={line.start.x} y1={line.start.y} x2={line.end.x} y2={line.end.y} />
                {[line.start, line.end].map((p, index) => (
                  <circle key={index} cx={p.x} cy={p.y} r={4 * unit} fill="#fff" />
                ))}
              </g>
            )}
            {tool === 'dimension' &&
              numbers.map((number) => {
                const color = NUMBER_COLORS[numberState(number, marks.dimensions, width)];
                const wide = number.axis === 'horizontal';
                return (
                  <rect
                    key={`${number.axis}-${number.x}-${number.y}`}
                    x={number.x - width * (wide ? 0.013 : 0.005)}
                    y={number.y - width * (wide ? 0.005 : 0.013)}
                    width={width * (wide ? 0.026 : 0.01)}
                    height={width * (wide ? 0.01 : 0.026)}
                    fill={color}
                    fillOpacity={0.12}
                    stroke={color}
                    strokeWidth={(number === selected ? 3 : 1.2) * unit}
                  />
                );
              })}
            {first && (
              <g stroke="#f59e0b" strokeWidth={2 * unit} fill="none">
                <circle cx={first.x} cy={first.y} r={4 * unit} />
                {preview &&
                  (tool === 'area' ? (
                    <rect
                      x={Math.min(first.x, preview.x)}
                      y={Math.min(first.y, preview.y)}
                      width={Math.abs(first.x - preview.x)}
                      height={Math.abs(first.y - preview.y)}
                    />
                  ) : (
                    <line x1={first.x} y1={first.y} x2={preview.x} y2={preview.y} />
                  ))}
              </g>
            )}
          </svg>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-sm">
          {marks.areas.map((_, index) => (
            <Button
              key={`area-${index}`}
              type="button"
              size="sm"
              variant="secondary"
              aria-label={`Quitar nivel ${index + 1}`}
              onClick={() => remove('areas', index)}
            >
              Nivel {index + 1}
              <X className="size-3.5" />
            </Button>
          ))}
          {marks.dividers.map((_, index) => (
            <Button
              key={`divider-${index}`}
              type="button"
              size="sm"
              variant="secondary"
              aria-label={`Quitar división ${index + 1}`}
              onClick={() => remove('dividers', index)}
            >
              División {index + 1}
              <X className="size-3.5" />
            </Button>
          ))}
          {(missing || changed) && (
            <span className="text-muted-foreground">
              {missing ?? 'Pulsa «Leer espacios» para aplicar los cambios.'}
            </span>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          Se lee mejor una lámina sin muebles ni cotas dentro de los cuartos, como la de
          tomacorrientes. Las paredes inclinadas hay que marcarlas con «Separar espacios».
        </p>
      </CardContent>
    </Card>
  );
}
