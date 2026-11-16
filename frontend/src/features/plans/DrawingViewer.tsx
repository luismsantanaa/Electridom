import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { Download, Eye, EyeOff, Focus, Layers, Loader2, ZoomIn, ZoomOut } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { plansApi } from '@shared/api/plans.api';
import type { CadSvgResult, DetectedSpace } from '@shared/types/plan.types';

// ============================================================================
// Props
// ============================================================================

interface DrawingViewerProps {
  /** Plan ID whose stored DXF/DWG is rendered */
  planId?: string | null;
  /** Uploaded DXF/DWG file to render directly */
  file?: File | null;
  /**
   * Detected spaces drawn over the CAD drawing. The server draws the saved spaces;
   * a change here reloads the render so the overlay follows the current spaces.
   */
  spaces?: DetectedSpace[];
  /** Kept for compatibility; CAD drawings always keep their own orientation */
  flipY?: boolean;
  /** Height of the viewer container */
  height?: string;
}

// ============================================================================
// Constants
// ============================================================================

/** Same as the renderer background (plan-service cad_render.BACKGROUND_COLOR). */
const BACKGROUND_COLOR = '#000000';
const MAX_SCALE = 500;
const MIN_SCALE = 1;
const ZOOM_STEP = 1.3;

/**
 * Lines are always 0.75 screen pixels wide (25% thinner than 1px), like LibreCAD's zero-width pens.
 * Text and hatches are geometry, so they keep their real size at every zoom.
 */
const CAD_STYLES = `
.cad-drawing svg { width: 100%; height: 100%; display: block; }
.cad-drawing path, .cad-drawing line, .cad-drawing polyline, .cad-drawing polygon {
  vector-effect: non-scaling-stroke;
  stroke-width: 0.75px !important;
}
`;

interface View {
  scale: number;
  x: number;
  y: number;
}

const FIT_VIEW: View = { scale: 1, x: 0, y: 0 };

// ============================================================================
// DrawingViewer Component
// ============================================================================

export default function DrawingViewer({
  planId,
  file,
  spaces = [],
  height = 'min(70vw, 560px)',
}: DrawingViewerProps) {
  const spacesSignature = spaces
    .map((space) => `${space.id}:${space.name ?? ''}:${space.vertices?.length ?? 0}`)
    .join('|');
  const containerRef = useRef<HTMLDivElement>(null);
  const requestRef = useRef(0);
  const dragRef = useRef<{ x: number; y: number } | null>(null);

  const [result, setResult] = useState<CadSvgResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>(FIT_VIEW);
  const [layerVisibility, setLayerVisibility] = useState<Record<string, boolean>>({});
  const [showLayerPanel, setShowLayerPanel] = useState(false);

  // ---- Render request (re-run when the source or hidden layers change) ----
  const load = useCallback(
    async (hiddenLayers: string[]) => {
      if (!planId && !file) return;
      const requestId = ++requestRef.current;
      setLoading(true);
      setError(null);
      try {
        let data: CadSvgResult;
        if (file) {
          const formData = new FormData();
          formData.append('file', file);
          const query = hiddenLayers.length > 0
            ? `?hidden_layers=${encodeURIComponent(hiddenLayers.join(','))}`
            : '';
          const response = await fetch(`/api/drawings/svg${query}`, { method: 'POST', body: formData });
          if (!response.ok) {
            const body = await response.json().catch(() => ({}));
            throw new Error(body.detail || `HTTP ${response.status}`);
          }
          data = await response.json();
        } else {
          data = await plansApi.getDrawingSvg(planId as string, hiddenLayers);
        }
        if (requestId !== requestRef.current) return;
        setResult(data);
        setView(FIT_VIEW);
      } catch (err) {
        if (requestId !== requestRef.current) return;
        setError(err instanceof Error ? err.message : 'Failed to load drawing');
      } finally {
        if (requestId === requestRef.current) setLoading(false);
      }
    },
    [planId, file],
  );

  useEffect(() => {
    setLayerVisibility({});
    void load([]);
  }, [load, spacesSignature]);

  // Initialize layer toggles from the drawing's own layer state.
  useEffect(() => {
    if (!result) return;
    const visibility: Record<string, boolean> = {};
    result.layers.forEach((layer) => {
      visibility[layer.name] = layer.visible;
    });
    setLayerVisibility(visibility);
  }, [result]);

  const toggleLayer = useCallback(
    (name: string) => {
      const next = { ...layerVisibility, [name]: !(layerVisibility[name] ?? true) };
      setLayerVisibility(next);
      const hidden = Object.entries(next)
        .filter(([, visible]) => !visible)
        .map(([layerName]) => layerName);
      void load(hidden);
    },
    [layerVisibility, load],
  );

  // ---- Zoom and pan ----
  const zoomAt = useCallback((factor: number, cx: number, cy: number) => {
    setView((current) => {
      const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, current.scale * factor));
      const ratio = scale / current.scale;
      return {
        scale,
        x: cx - (cx - current.x) * ratio,
        y: cy - (cy - current.y) * ratio,
      };
    });
  }, []);

  const zoomCenter = useCallback(
    (factor: number) => {
      const el = containerRef.current;
      if (!el) return;
      zoomAt(factor, el.clientWidth / 2, el.clientHeight / 2);
    },
    [zoomAt],
  );

  // Wheel zoom must be non-passive to prevent page scrolling.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      zoomAt(Math.pow(0.999, event.deltaY), event.clientX - rect.left, event.clientY - rect.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    dragRef.current = { x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    dragRef.current = { x: event.clientX, y: event.clientY };
    setView((current) => ({ ...current, x: current.x + dx, y: current.y + dy }));
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    dragRef.current = null;
    event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const handleExportSvg = useCallback(() => {
    if (!result) return;
    const blob = new Blob([result.svg], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.download = 'drawing.svg';
    link.href = url;
    link.click();
    URL.revokeObjectURL(url);
  }, [result]);

  const zoomPct = Math.round(view.scale * 100);

  // ---- Render ----
  return (
    <Card>
      <style>{CAD_STYLES}</style>
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">
            Visor de Planos
            {result && (
              <Badge variant="secondary" className="ml-2 text-xs">
                {result.entity_count} entidades · {result.units}
              </Badge>
            )}
          </CardTitle>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button type="button" variant="outline" size="sm" onClick={() => setView(FIT_VIEW)} title="Ajustar vista">
              <Focus className="size-4" />
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => zoomCenter(ZOOM_STEP)} title="Acercar">
              <ZoomIn className="size-4" />
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => zoomCenter(1 / ZOOM_STEP)} title="Alejar">
              <ZoomOut className="size-4" />
            </Button>
            <Button
              type="button"
              variant={showLayerPanel ? 'default' : 'outline'}
              size="sm"
              onClick={() => setShowLayerPanel(!showLayerPanel)}
              title="Capas"
            >
              <Layers className="size-4" />
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={handleExportSvg} title="Exportar SVG" disabled={!result}>
              <Download className="size-4" />
            </Button>
            <Badge variant="secondary" className="tabular-nums">
              {zoomPct}%
            </Badge>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-3">
        {showLayerPanel && result && result.layers.length > 0 && (
          <div className="flex max-h-40 flex-wrap gap-2 overflow-y-auto rounded-lg border border-border bg-muted/50 p-2">
            {result.layers.map((layer) => {
              const visible = layerVisibility[layer.name] ?? layer.visible;
              return (
                <button
                  key={layer.name}
                  type="button"
                  className="flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs transition-colors hover:bg-accent"
                  onClick={() => toggleLayer(layer.name)}
                >
                  {visible ? <Eye className="size-3 text-foreground" /> : <EyeOff className="size-3 text-muted-foreground" />}
                  <div className="size-2.5 rounded-sm" style={{ backgroundColor: layer.color }} />
                  <span>{layer.name}</span>
                </button>
              );
            })}
          </div>
        )}

        {loading && (
          <div className="flex items-center justify-center gap-2 py-4 text-muted-foreground">
            <Loader2 className="size-5 animate-spin" />
            <span>Cargando plano...</span>
          </div>
        )}

        {error && (
          <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
            Error: {error}
          </div>
        )}

        <div
          ref={containerRef}
          className="relative w-full cursor-grab touch-none overflow-hidden rounded-lg border border-border active:cursor-grabbing"
          style={{ height, minHeight: 280, backgroundColor: BACKGROUND_COLOR }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          {result && (
            <div
              className="cad-drawing absolute inset-0 origin-top-left"
              style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
              // The SVG is generated by our plan-service renderer from the user's own plan file.
              dangerouslySetInnerHTML={{ __html: result.svg }}
            />
          )}
        </div>

        {result && (
          <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
            <span>Versión: <strong>{result.dxf_version}</strong></span>
            <span>Unidades: <strong>{result.units}</strong></span>
            <span>Entidades: <strong>{result.entity_count}</strong></span>
            <span>Capas: <strong>{result.layers.length}</strong></span>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
