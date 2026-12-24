import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import {
  Download,
  Eye,
  EyeOff,
  Focus,
  Layers,
  Loader2,
  Maximize,
  Minimize,
  Tags,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { plansApi } from '@shared/api/plans.api';
import type { CadBox, CadDrawing, DetectedSpace } from '@shared/types/plan.types';
import { buildRuns, drawCad, drawSpaces, fitView, toSvg, zoomAt } from './cadCanvas';
import type { CadView, Size } from './cadCanvas';

// ============================================================================
// Props and constants
// ============================================================================

interface DrawingViewerProps {
  /** Plan ID whose stored DXF/DWG is drawn */
  planId?: string | null;
  /** Uploaded DXF/DWG file to draw directly */
  file?: File | null;
  /** Detected spaces, shown over the drawing on demand */
  spaces?: DetectedSpace[];
  /** Height of the drawing area when it is not full screen */
  height?: string;
}

/** Same as the renderer background (plan-service cad_render.BACKGROUND_COLOR). */
const BACKGROUND_COLOR = '#000000';
const ZOOM_STEP = 1.3;
/** LibreCAD zooms by 1.137 per wheel notch (120 units). */
const WHEEL_ZOOM = 1.137;
const WHEEL_NOTCH = 120;
/** Value of the sheet selector that frames every sheet at once. */
const ALL_SHEETS = -1;

async function renderFile(file: File): Promise<CadDrawing> {
  const formData = new FormData();
  formData.append('file', file);
  const response = await fetch('/api/drawings/cad', { method: 'POST', body: formData });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.detail || `HTTP ${response.status}`);
  }
  return response.json();
}

// ============================================================================
// DrawingViewer
// ============================================================================

/** Draws a CAD plan the way LibreCAD does: thin lines at every zoom on a black sheet. */
export default function DrawingViewer({
  planId,
  file,
  spaces = [],
  // The rest of the window, below the page header and the toolbar.
  height = 'calc(100vh - 20rem)',
}: DrawingViewerProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<{ x: number; y: number } | null>(null);

  const [drawing, setDrawing] = useState<CadDrawing | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const [sheet, setSheet] = useState(0);
  // null means "fitted": the view then follows the size of the viewer.
  const [customView, setCustomView] = useState<CadView | null>(null);
  const [hiddenLayers, setHiddenLayers] = useState<ReadonlySet<string>>(new Set());
  const [showLayerPanel, setShowLayerPanel] = useState(false);
  const [showSpaces, setShowSpaces] = useState(false);
  const [fullScreen, setFullScreen] = useState(false);

  // ---- Load the geometry once per plan ----
  useEffect(() => {
    if (!planId && !file) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setDrawing(null);
    (file ? renderFile(file) : plansApi.getCadDrawing(planId as string))
      .then((data) => {
        if (cancelled) return;
        setDrawing(data);
        setHiddenLayers(new Set(data.layers.filter((l) => !l.visible).map((l) => l.name)));
        setSheet(0);
        setCustomView(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'No se pudo cargar el plano');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [planId, file]);

  // ---- Follow the size of the drawing area ----
  useEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    const update = () => setSize({ width: area.clientWidth, height: area.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(area);
    return () => observer.disconnect();
  }, []);

  // ---- Full screen ----
  // The viewer fills the window by itself. The browser's own full screen is an extra on
  // top: some embedded browsers ignore the request without reporting it.
  useEffect(() => {
    if (!fullScreen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setFullScreen(false);
    };
    const onChange = () => {
      if (!document.fullscreenElement) setFullScreen(false);
    };
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('fullscreenchange', onChange);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('fullscreenchange', onChange);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
    };
  }, [fullScreen]);

  // ---- Current view ----
  const whole = drawing?.box ?? null;
  const sheetBox: CadBox | null = drawing?.sheets[sheet]?.box ?? whole;
  const fitted = useMemo(
    () => (sheetBox && size.width > 0 ? fitView(sheetBox, size) : null),
    [sheetBox, size],
  );
  const view = customView ?? fitted;

  const runs = useMemo(() => buildRuns(drawing?.items ?? []), [drawing]);

  // ---- Draw ----
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !drawing || !view || size.width === 0) return;
    const frame = requestAnimationFrame(() => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const ratio = window.devicePixelRatio || 1;
      const width = Math.round(size.width * ratio);
      const pixelHeight = Math.round(size.height * ratio);
      if (canvas.width !== width || canvas.height !== pixelHeight) {
        canvas.width = width;
        canvas.height = pixelHeight;
      }
      drawCad(ctx, drawing, runs, hiddenLayers, view, size, ratio, BACKGROUND_COLOR);
      if (showSpaces) drawSpaces(ctx, drawing, spaces, view, ratio);
    });
    return () => cancelAnimationFrame(frame);
  }, [drawing, runs, hiddenLayers, view, size, showSpaces, spaces]);

  // ---- Zoom and pan ----
  const zoomBy = useCallback(
    (factor: number, cx: number, cy: number) => {
      if (!whole || !fitted) return;
      setCustomView((current) => zoomAt(current ?? fitted, factor, cx, cy, whole, size));
    },
    [whole, fitted, size],
  );
  const zoomCenter = (factor: number) => zoomBy(factor, size.width / 2, size.height / 2);

  // The wheel listener must be non-passive to keep the page from scrolling.
  useEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = area.getBoundingClientRect();
      const factor = Math.pow(WHEEL_ZOOM, -event.deltaY / WHEEL_NOTCH);
      zoomBy(factor, event.clientX - rect.left, event.clientY - rect.top);
    };
    area.addEventListener('wheel', onWheel, { passive: false });
    return () => area.removeEventListener('wheel', onWheel);
  }, [zoomBy]);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    dragRef.current = { x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || !fitted) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    dragRef.current = { x: event.clientX, y: event.clientY };
    setCustomView((current) => {
      const from = current ?? fitted;
      return { ...from, x: from.x + dx, y: from.y + dy };
    });
  };
  const onPointerUp = () => {
    dragRef.current = null;
  };

  // ---- Actions ----
  const toggleLayer = (name: string) =>
    setHiddenLayers((current) => {
      const next = new Set(current);
      if (!next.delete(name)) next.add(name);
      return next;
    });

  const toggleFullScreen = () => {
    if (!fullScreen) rootRef.current?.requestFullscreen?.().catch(() => undefined);
    setFullScreen(!fullScreen);
  };

  const handleExportSvg = () => {
    if (!drawing || !sheetBox) return;
    const svg = toSvg(drawing, hiddenLayers, sheetBox, BACKGROUND_COLOR);
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    const link = document.createElement('a');
    link.download = 'drawing.svg';
    link.href = url;
    link.click();
    URL.revokeObjectURL(url);
  };

  const zoomPct = view && fitted ? Math.round((view.scale / fitted.scale) * 100) : 100;

  // ---- Render ----
  return (
    <div
      ref={rootRef}
      className={cn(
        'flex flex-col overflow-hidden rounded-xl border border-border bg-card text-card-foreground',
        fullScreen && 'fixed inset-0 z-50 rounded-none border-0',
      )}
    >
      <div className="flex flex-wrap items-center gap-1.5 border-b border-border p-2">
        {drawing && drawing.sheets.length > 1 && (
          <select
            aria-label="Hoja del plano"
            className="h-8 min-w-0 max-w-full flex-1 rounded-md border border-input bg-background px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:max-w-80"
            value={sheet}
            onChange={(event) => {
              setSheet(Number(event.target.value));
              setCustomView(null);
            }}
          >
            {drawing.sheets.map((item, index) => (
              <option key={item.name} value={index}>
                {item.name}
              </option>
            ))}
            <option value={ALL_SHEETS}>Todas las hojas</option>
          </select>
        )}

        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {spaces.length > 0 && (
            <Button
              type="button"
              variant={showSpaces ? 'default' : 'outline'}
              size="sm"
              aria-pressed={showSpaces}
              onClick={() => setShowSpaces((value) => !value)}
              title="Espacios detectados"
            >
              <Tags className="size-4" />
            </Button>
          )}
          <Button
            type="button"
            variant={showLayerPanel ? 'default' : 'outline'}
            size="sm"
            aria-pressed={showLayerPanel}
            onClick={() => setShowLayerPanel((value) => !value)}
            title="Capas"
          >
            <Layers className="size-4" />
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => zoomCenter(1 / ZOOM_STEP)} title="Alejar">
            <ZoomOut className="size-4" />
          </Button>
          <Badge variant="secondary" className="tabular-nums">
            {zoomPct}%
          </Badge>
          <Button type="button" variant="outline" size="sm" onClick={() => zoomCenter(ZOOM_STEP)} title="Acercar">
            <ZoomIn className="size-4" />
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => setCustomView(null)} title="Ajustar vista">
            <Focus className="size-4" />
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={handleExportSvg} title="Exportar SVG" disabled={!drawing}>
            <Download className="size-4" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={toggleFullScreen}
            title={fullScreen ? 'Salir de pantalla completa' : 'Pantalla completa'}
          >
            {fullScreen ? <Minimize className="size-4" /> : <Maximize className="size-4" />}
          </Button>
        </div>
      </div>

      {showLayerPanel && drawing && (
        <div className="flex max-h-40 flex-wrap gap-2 overflow-y-auto border-b border-border bg-muted/50 p-2">
          {drawing.layers.map((layer) => {
            const visible = !hiddenLayers.has(layer.name);
            return (
              <button
                key={layer.name}
                type="button"
                aria-pressed={visible}
                className={cn(
                  'flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs transition-colors hover:bg-accent',
                  !visible && 'opacity-60',
                )}
                onClick={() => toggleLayer(layer.name)}
              >
                {visible ? (
                  <Eye className="size-3 text-foreground" />
                ) : (
                  <EyeOff className="size-3 text-muted-foreground" />
                )}
                <span className="size-2.5 rounded-sm" style={{ backgroundColor: layer.color }} />
                <span>{layer.name}</span>
              </button>
            );
          })}
        </div>
      )}

      {error && (
        <div role="alert" className="border-b border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
          Error: {error}
        </div>
      )}

      <div
        ref={areaRef}
        className={cn(
          'cad-drawing relative w-full cursor-grab touch-none overflow-hidden active:cursor-grabbing',
          fullScreen && 'min-h-0 flex-1',
        )}
        style={{
          backgroundColor: BACKGROUND_COLOR,
          ...(fullScreen ? {} : { height, minHeight: 320 }),
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <canvas ref={canvasRef} className="absolute inset-0 size-full" role="img" aria-label="Plano" />
        {loading && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm text-slate-300">
            <Loader2 className="size-6 animate-spin" />
            <span>Cargando plano…</span>
            <span className="text-xs text-slate-400">La primera vez puede tardar cerca de un minuto</span>
          </div>
        )}
      </div>

      {drawing && (
        <div className="flex flex-wrap gap-4 border-t border-border px-3 py-2 text-xs text-muted-foreground">
          <span>Versión: <strong>{drawing.dxf_version}</strong></span>
          <span>Unidades: <strong>{drawing.units}</strong></span>
          <span>Entidades: <strong>{drawing.entity_count}</strong></span>
          <span>Capas: <strong>{drawing.layers.length}</strong></span>
        </div>
      )}
    </div>
  );
}
