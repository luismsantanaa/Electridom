import { useEffect, useRef, useCallback, useState } from 'react';
import * as fabric from 'fabric';
import {
  Download,
  Focus,
  ZoomIn,
  ZoomOut,
  Layers,
  Eye,
  EyeOff,
  Loader2,
  MapPin,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { plansApi } from '@shared/api/plans.api';
import type { DrawingData, DrawingEntity, DetectedSpace } from '@shared/types/plan.types';
import { SPACE_TYPE_COLORS, SPACE_TYPE_LABELS } from '@shared/types/plan.types';

// ============================================================================
// Props
// ============================================================================

interface DrawingViewerProps {
  /** Pre-loaded drawing data (skips API fetch) */
  data?: DrawingData | null;
  /** Plan ID to fetch geometry from the backend */
  planId?: string | null;
  /** Uploaded file to parse directly via POST /api/drawings/parse */
  file?: File | null;
  /** Detected spaces to overlay on the drawing */
  spaces?: DetectedSpace[];
  /** Whether to flip Y axis (CAD drawings use Y-up) */
  flipY?: boolean;
  /** Callback when drawing data is loaded */
  onDataLoaded?: (data: DrawingData) => void;
  /** Callback when a space is clicked */
  onSpaceSelect?: (space: DetectedSpace) => void;
  /** Height of the viewer container */
  height?: string;
}

// ============================================================================
// Constants
// ============================================================================

const FIT_PADDING = 0.92;
const MIN_ZOOM_RATIO = 0.05;
const MAX_ZOOM_RATIO = 500;
const BACKGROUND_COLOR = '#1a1a2e';
const DEFAULT_ENTITY_COLOR = '#e0e0e0';
const CIRCLE_SEGMENTS = 96;
const TEXT_FONT_FAMILY = 'Arial, Helvetica, sans-serif';
/** LibreCAD RS_Color::MinColorDistance (percent): colors closer than this to the background are drawn in the foreground color. */
const MIN_COLOR_DISTANCE = 20;
const ARC_SEGMENTS = 64;

// ============================================================================
// LibreCAD-style Coordinate Transformation
// ============================================================================

/**
 * LibreCAD uses this formula to convert CAD coordinates to screen coordinates:
 *
 *   screenX = CAD_X * factor + offsetX
 *   screenY = -CAD_Y * factor + getHeight() - offsetY
 *
 * Where:
 *   - factor = pixels per drawing unit (zoom level)
 *   - offsetX/offsetY = pan offset
 *   - getHeight() = canvas height in pixels
 *   - The negative sign flips Y-axis (CAD: Y-up → Screen: Y-down)
 */

// ============================================================================
// DrawingViewer Component
// ============================================================================

interface WorldBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/**
 * Bounds of the main drawing: the largest group of nearby linework, plus any
 * group that holds at least 10% of its points. Loose symbols far from the plan
 * (for example stray blocks parked beside the sheets) form small separate
 * groups and are left out of the initial fit. Entities on hidden layers are
 * skipped, and text anchors are excluded.
 * Returns null when there is no linework to fit.
 */
function visibleBounds(
  entities: DrawingEntity[],
  layerVisibility: Record<string, boolean>,
): WorldBounds | null {
  const points: Array<[number, number]> = [];
  const add = (x: number | null | undefined, y: number | null | undefined) => {
    if (x == null || y == null || !Number.isFinite(x) || !Number.isFinite(y)) return;
    points.push([x, y]);
  };
  for (const e of entities) {
    if (layerVisibility[e.layer || '0'] === false) continue;
    add(e.x1, e.y1);
    add(e.x2, e.y2);
    add(e.cx, e.cy);
    for (const p of e.points ?? []) add(p[0], p[1]);
  }
  if (points.length < 2) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const diagonal = Math.hypot(maxX - minX, maxY - minY);
  if (diagonal <= 0) return { minX, minY, maxX, maxY };

  // Occupied grid cells, each with its point count.
  const cell = diagonal * 0.016;
  const counts = new Map<string, { i: number; j: number; n: number }>();
  for (const [x, y] of points) {
    const i = Math.floor((x - minX) / cell);
    const j = Math.floor((y - minY) / cell);
    const key = `${i},${j}`;
    const entry = counts.get(key);
    if (entry) entry.n += 1;
    else counts.set(key, { i, j, n: 1 });
  }

  // Group touching cells (8-neighbourhood) with a flood fill.
  const visited = new Set<string>();
  const groups: Array<{ points: number; minI: number; maxI: number; minJ: number; maxJ: number }> = [];
  for (const start of counts.values()) {
    const startKey = `${start.i},${start.j}`;
    if (visited.has(startKey)) continue;
    const group = { points: 0, minI: start.i, maxI: start.i, minJ: start.j, maxJ: start.j };
    const stack = [start];
    visited.add(startKey);
    while (stack.length > 0) {
      const cur = stack.pop()!;
      group.points += cur.n;
      group.minI = Math.min(group.minI, cur.i);
      group.maxI = Math.max(group.maxI, cur.i);
      group.minJ = Math.min(group.minJ, cur.j);
      group.maxJ = Math.max(group.maxJ, cur.j);
      for (let di = -1; di <= 1; di++) {
        for (let dj = -1; dj <= 1; dj++) {
          const key = `${cur.i + di},${cur.j + dj}`;
          const next = counts.get(key);
          if (next && !visited.has(key)) {
            visited.add(key);
            stack.push(next);
          }
        }
      }
    }
    groups.push(group);
  }

  groups.sort((a, b) => b.points - a.points);
  const largest = groups[0].points;
  const main = groups.filter((g) => g.points >= largest * 0.1);

  let mainMinI = Infinity;
  let mainMaxI = -Infinity;
  let mainMinJ = Infinity;
  let mainMaxJ = -Infinity;
  for (const g of main) {
    mainMinI = Math.min(mainMinI, g.minI);
    mainMaxI = Math.max(mainMaxI, g.maxI);
    mainMinJ = Math.min(mainMinJ, g.minJ);
    mainMaxJ = Math.max(mainMaxJ, g.maxJ);
  }
  return {
    minX: minX + mainMinI * cell,
    maxX: minX + (mainMaxI + 1) * cell,
    minY: minY + mainMinJ * cell,
    maxY: minY + (mainMaxJ + 1) * cell,
  };
}

/** Parse "#rrggbb" into RGB components. */
function hexToRgb(hex: string): [number, number, number] {
  const value = parseInt(hex.replace('#', ''), 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

/** Port of LibreCAD RS_Color::colorDistance (result in percent of the RGB range). */
function colorDistance(a: [number, number, number], b: [number, number, number]): number {
  const redMean = Math.trunc((a[0] + b[0]) / 2);
  const dr = b[0] - a[0];
  const dg = b[1] - a[1];
  const db = b[2] - a[2];
  const sum = (dr * dr * (512 + redMean)) / 256 + dg * dg * 4 + (db * db * (767 - redMean)) / 256;
  return Math.round(Math.sqrt(sum) / 7.64834);
}

/**
 * LibreCAD foreground rule: a color that is (almost) the background color is
 * drawn in the contrasting foreground color so it stays visible; other colors
 * keep their own value.
 */
function displayColor(color: string, background: string): string {
  const distance = colorDistance(hexToRgb(color), hexToRgb(background));
  return distance < MIN_COLOR_DISTANCE ? '#ffffff' : color;
}

export default function DrawingViewer({
  data: propData,
  planId,
  file,
  spaces = [],
  flipY = true,
  onDataLoaded,
  onSpaceSelect,
  height = 'min(70vw, 560px)',
}: DrawingViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fabricRef = useRef<fabric.Canvas | null>(null);
  const baseZoomRef = useRef(1);
  const boundsRef = useRef<{ minX: number; minY: number; maxX: number; maxY: number } | null>(null);

  const [drawingData, setDrawingData] = useState<DrawingData | null>(propData ?? null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [zoomPct, setZoomPct] = useState(100);
  const [layerVisibility, setLayerVisibility] = useState<Record<string, boolean>>({});
  const [showLayerPanel, setShowLayerPanel] = useState(false);
  const [showSpacesOverlay, setShowSpacesOverlay] = useState(false);
  const [selectedSpace, setSelectedSpace] = useState<DetectedSpace | null>(null);

  // ---- Fetch drawing data ----
  useEffect(() => {
    if (propData) {
      setDrawingData(propData);
      return;
    }
    if (!planId && !file) return;

    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        let result: DrawingData;

        if (file) {
          const formData = new FormData();
          formData.append('file', file);
          const response = await fetch('/api/drawings/parse', {
            method: 'POST',
            body: formData,
          });
          if (!response.ok) {
            const errBody = await response.json().catch(() => ({}));
            throw new Error(errBody.detail || `HTTP ${response.status}`);
          }
          result = await response.json();
        } else if (planId) {
          result = await plansApi.getGeometry(planId);
        } else {
          return;
        }

        setDrawingData(result);
        onDataLoaded?.(result);

        const visibility: Record<string, boolean> = {};
        result.layers.forEach((l) => {
          visibility[l.name] = l.visible;
        });
        setLayerVisibility(visibility);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load drawing');
      } finally {
        setLoading(false);
      }
    };

    load();
  }, [propData, planId, file, onDataLoaded]);

  // ---- Helper functions (defined before useEffects that use them) ----


  const updateZoomPct = useCallback((absoluteZoom: number) => {
    const base = baseZoomRef.current || 1;
    setZoomPct(Math.max(1, Math.round((absoluteZoom / base) * 100)));
  }, []);

  /**
   * Single zoom entry point. The anchor must be in canvas coordinates
   * (use canvas.getViewportPoint for pointer events). The canvas backing
   * store is never resized here: fabric keeps it sharp via enableRetinaScaling.
   */
  const applyZoom = useCallback((requestedZoom: number, anchor?: fabric.Point) => {
    const canvas = fabricRef.current;
    if (!canvas) return;
    const base = baseZoomRef.current || 1;
    const zoom = Math.max(base * MIN_ZOOM_RATIO, Math.min(base * MAX_ZOOM_RATIO, requestedZoom));
    const point = anchor ?? new fabric.Point(canvas.getWidth() / 2, canvas.getHeight() / 2);
    canvas.zoomToPoint(point, zoom);
    updateZoomPct(zoom);
    canvas.requestRenderAll();
  }, [updateZoomPct]);

  /**
   * LibreCAD-style fit-to-bounds:
   * 1. Calculate uniform factor (pixels per drawing unit)
   * 2. Center the drawing in the viewport
   * 3. Apply Y-flip transformation
   */
  const fitToBounds = useCallback(() => {
    const canvas = fabricRef.current;
    const bounds = boundsRef.current;
    if (!canvas || !bounds) return;

    const bw = bounds.maxX - bounds.minX;
    const bh = bounds.maxY - bounds.minY;
    if (bw < 1e-9 || bh < 1e-9) return;

    const canvasW = canvas.getWidth();
    const canvasH = canvas.getHeight();

    // LibreCAD uses uniform factor (same scale for X and Y)
    const factor = Math.min(canvasW / bw, canvasH / bh) * FIT_PADDING;

    // Calculate offset to center the drawing
    const contentW = bw * factor;
    const contentH = bh * factor;
    const offsetX = (canvasW - contentW) / 2 - bounds.minX * factor;
    const offsetY = (canvasH - contentH) / 2 - bounds.minY * factor;

    baseZoomRef.current = factor;
    canvas.setViewportTransform([factor, 0, 0, factor, offsetX, offsetY]);
    updateZoomPct(factor);
    canvas.renderAll();
  }, [updateZoomPct]);

  /**
   * Transform a CAD Y-coordinate to screen Y-coordinate.
   * LibreCAD formula: screenY = -CAD_Y * factor + getHeight() - offsetY
   * But since we use Fabric.js viewport transform, we just need to flip Y.
   */
  const transformY = useCallback((y: number) => {
    return flipY ? -y : y;
  }, [flipY]);

  const renderDrawing = useCallback(() => {
    const canvas = fabricRef.current;
    if (!canvas || !drawingData) return;

    // Clear existing objects
    canvas.clear();
    canvas.backgroundColor = BACKGROUND_COLOR;

    const { entities, extents } = drawingData;

    // Fit to the visible geometry (LibreCAD zoom-auto); header extents are only a fallback.
    const raw: WorldBounds = visibleBounds(entities, layerVisibility) ?? {
      minX: extents.min[0],
      minY: extents.min[1],
      maxX: extents.max[0],
      maxY: extents.max[1],
    };

    // Calculate bounds with Y-flip applied
    const minY = flipY ? -raw.maxY : raw.minY;
    const maxY = flipY ? -raw.minY : raw.maxY;
    boundsRef.current = {
      minX: raw.minX,
      minY,
      maxX: raw.maxX,
      maxY,
    };

    // Linework is batched into one fabric.Path per color. One canvas object per
    // entity (about 15k in large plans) makes Fabric unresponsive; batching keeps
    // the scene interactive while strokes stay 1px at every zoom level.
    const strokeBatches = new Map<string, string[]>();
    const overlays: fabric.Text[] = [];

    const addSegment = (color: string, segment: string) => {
      if (!segment) return;
      const list = strokeBatches.get(color);
      if (list) {
        list.push(segment);
      } else {
        strokeBatches.set(color, [segment]);
      }
    };

    const pathSegment = (points: number[][], closed: boolean) => {
      if (points.length < 2) return '';
      let d = `M ${points[0][0]} ${transformY(points[0][1])}`;
      for (let i = 1; i < points.length; i++) {
        d += ` L ${points[i][0]} ${transformY(points[i][1])}`;
      }
      return closed ? `${d} Z` : d;
    };

    const sampleArc = (
      cx: number,
      cy: number,
      radius: number,
      startDeg: number,
      endDeg: number,
      steps: number,
    ) => {
      const start = (startDeg * Math.PI) / 180;
      const end = (endDeg * Math.PI) / 180;
      const points: number[][] = [];
      for (let i = 0; i <= steps; i++) {
        const angle = start + ((end - start) * i) / steps;
        points.push([cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)]);
      }
      return points;
    };

    // Render each entity
    for (const entity of entities) {
      const layer = entity.layer || '0';
      if (layerVisibility[layer] === false) continue;

      const color = displayColor(entity.color || DEFAULT_ENTITY_COLOR, BACKGROUND_COLOR);

      switch (entity.type) {
        case 'LINE':
          if (entity.x1 != null && entity.y1 != null && entity.x2 != null && entity.y2 != null) {
            addSegment(color, pathSegment([[entity.x1, entity.y1], [entity.x2, entity.y2]], false));
          }
          break;

        case 'POLYLINE':
          if (entity.points && entity.points.length >= 2) {
            addSegment(color, pathSegment(entity.points, Boolean(entity.closed) && entity.points.length >= 3));
          }
          break;

        case 'CIRCLE':
          if (entity.cx != null && entity.cy != null && entity.radius != null) {
            addSegment(
              color,
              pathSegment(sampleArc(entity.cx, entity.cy, entity.radius, 0, 360, CIRCLE_SEGMENTS), true),
            );
          }
          break;

        case 'ARC':
          if (entity.cx != null && entity.cy != null && entity.radius != null &&
              entity.start_angle != null && entity.end_angle != null) {
            addSegment(
              color,
              pathSegment(
                sampleArc(entity.cx, entity.cy, entity.radius, entity.start_angle, entity.end_angle, ARC_SEGMENTS),
                false,
              ),
            );
          }
          break;

        case 'TEXT':
          if (entity.content && entity.x != null && entity.y != null) {
            overlays.push(new fabric.Text(entity.content, {
              left: entity.x,
              top: transformY(entity.y),
              fontSize: Math.max(0.05, entity.height || 2.5),
              fill: color,
              fontFamily: TEXT_FONT_FAMILY,
              // CAD rotation is counter-clockwise in Y-up space; the Y axis is flipped on screen.
              angle: -(entity.rotation ?? 0),
              selectable: false, evented: false,
              originX: entity.origin_x ?? 'left',
              originY: entity.origin_y ?? 'bottom',
              objectCaching: false,
            }));
          }
          break;

        case 'DIMENSION':
          if (entity.def_x != null && entity.def_y != null && entity.x != null && entity.y != null) {
            addSegment(color, pathSegment([[entity.def_x, entity.def_y], [entity.x, entity.y]], false));
          }
          if (entity.text && entity.x != null && entity.y != null) {
            overlays.push(new fabric.Text(entity.text, {
              left: entity.x,
              top: transformY(entity.y),
              fontSize: Math.max(1.5, (entity.height || 2.5) * 0.8),
              fill: color || '#ffff00',
              fontFamily: 'monospace',
              selectable: false, evented: false,
              originX: 'center', originY: 'center', objectCaching: false,
            }));
          }
          break;
      }
    }

    // One Path per color, then text on top so labels stay readable.
    strokeBatches.forEach((segments, color) => {
      canvas.add(new fabric.Path(segments.join(' '), {
        fill: 'transparent',
        stroke: color,
        strokeWidth: 1,
        strokeUniform: true,
        selectable: false,
        evented: false,
        objectCaching: false,
      }));
    });
    if (overlays.length > 0) {
      canvas.add(...overlays);
    }

    // Render detected spaces overlay
    if (showSpacesOverlay && spaces.length > 0) {
      for (const space of spaces) {
        if (!space.vertices || space.vertices.length < 3) continue;

        const color = SPACE_TYPE_COLORS[space.space_type || 'unknown'] || SPACE_TYPE_COLORS.unknown;
        const points = space.vertices.map((v) => new fabric.Point(v.x, transformY(v.y)));

        const polygon = new fabric.Polygon(points, {
          fill: color, opacity: 0.35, stroke: color, strokeWidth: 1.5,
          strokeUniform: true, objectCaching: false, selectable: false, hoverCursor: 'pointer', evented: true,
        });

        (polygon as fabric.Polygon & { data?: { isSpace: boolean; space: DetectedSpace } }).data = {
          isSpace: true, space,
        };

        polygon.on('mousedown', () => {
          setSelectedSpace(space);
          onSpaceSelect?.(space);
        });
        polygon.on('mouseover', () => { polygon.set('opacity', 0.55); canvas.requestRenderAll(); });
        polygon.on('mouseout', () => { polygon.set('opacity', 0.35); canvas.requestRenderAll(); });

        canvas.add(polygon);

        // Space label
        const centroidX = space.vertices.reduce((sum, v) => sum + v.x, 0) / space.vertices.length;
        const centroidY = space.vertices.reduce((sum, v) => sum + transformY(v.y), 0) / space.vertices.length;

        canvas.add(new fabric.Text(
          SPACE_TYPE_LABELS[space.space_type || 'unknown'] || space.name,
          {
            left: centroidX, top: centroidY,
            fontSize: 3, fill: '#ffffff', fontFamily: 'sans-serif', fontWeight: 'bold',
            selectable: false, evented: false,
            originX: 'center', originY: 'center', objectCaching: false,
            shadow: new fabric.Shadow({ color: '#000000', blur: 2, offsetX: 0, offsetY: 0 }),
          },
        ));
      }
    }

    // Fit to bounds after rendering
    setTimeout(() => fitToBounds(), 50);
  }, [drawingData, layerVisibility, spaces, showSpacesOverlay, flipY, transformY, onSpaceSelect, fitToBounds]);

  // ---- Init Fabric canvas ----
  useEffect(() => {
    if (!canvasRef.current) return;

    const canvas = new fabric.Canvas(canvasRef.current, {
      selection: false,
      preserveObjectStacking: true,
      enableRetinaScaling: true,
      renderOnAddRemove: false,
      backgroundColor: BACKGROUND_COLOR,
    });

    fabricRef.current = canvas;

    // Zoom with mouse wheel, anchored at the cursor position
    canvas.on('mouse:wheel', (opt) => {
      const e = opt.e as WheelEvent;
      e.preventDefault();
      e.stopPropagation();
      applyZoom(canvas.getZoom() * 0.999 ** e.deltaY, canvas.getViewportPoint(e));
    });
    // Pan with middle mouse or shift+left
    let isPanning = false;
    let lastX = 0;
    let lastY = 0;

    canvas.on('mouse:down', (opt) => {
      const e = opt.e as MouseEvent;
      if (e.button === 1 || e.shiftKey) {
        isPanning = true;
        lastX = e.clientX;
        lastY = e.clientY;
        canvas.setCursor('grab');
      }
    });

    canvas.on('mouse:move', (opt) => {
      if (isPanning) {
        const e = opt.e as MouseEvent;
        canvas.setCursor('grabbing');
        const dx = e.clientX - lastX;
        const dy = e.clientY - lastY;
        canvas.relativePan(new fabric.Point(dx, dy));
        lastX = e.clientX;
        lastY = e.clientY;
      }
    });

    canvas.on('mouse:up', () => {
      isPanning = false;
      canvas.setCursor('default');
    });

    return () => {
      canvas.dispose();
      fabricRef.current = null;
    };
  }, [applyZoom]);

  // ---- Responsive resize ----
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const resize = (w: number, h: number) => {
      const canvas = fabricRef.current;
      if (!canvas) return;
      const cw = Math.max(320, Math.floor(w));
      const ch = Math.max(240, Math.floor(h));
      if (canvas.getWidth() === cw && canvas.getHeight() === ch) return;
      canvas.setDimensions({ width: cw, height: ch });
      fitToBounds();
    };

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) resize(width, height);
      }
    });

    observer.observe(container);
    resize(container.clientWidth || 800, container.clientHeight || 400);

    return () => observer.disconnect();
  }, [fitToBounds]);

  // ---- Render drawing entities ----
  useEffect(() => {
    if (!fabricRef.current || !drawingData) return;
    renderDrawing();
  }, [drawingData, layerVisibility, spaces, showSpacesOverlay, renderDrawing]);

  // ---- Actions ----
  const handleFitView = useCallback(() => { fitToBounds(); }, [fitToBounds]);

  const handleZoomIn = useCallback(() => {
    const canvas = fabricRef.current;
    if (!canvas) return;
    applyZoom(canvas.getZoom() * 1.3);
  }, [applyZoom]);

  const handleZoomOut = useCallback(() => {
    const canvas = fabricRef.current;
    if (!canvas) return;
    applyZoom(canvas.getZoom() / 1.3);
  }, [applyZoom]);
  const handleExportPNG = useCallback(() => {
    if (!fabricRef.current) return;
    const dataURL = fabricRef.current.toDataURL({ multiplier: 2 });
    const link = document.createElement('a');
    link.download = 'drawing.png';
    link.href = dataURL;
    link.click();
  }, []);

  const toggleLayer = useCallback((layerName: string) => {
    setLayerVisibility((prev) => ({
      ...prev,
      [layerName]: prev[layerName] === false ? true : false,
    }));
  }, []);

  // ---- Render ----
  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">
            Visor de Planos
            {drawingData && (
              <Badge variant="secondary" className="ml-2 text-xs">
                {drawingData.entity_count} entidades · {drawingData.units}
              </Badge>
            )}
          </CardTitle>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button type="button" variant="outline" size="sm" onClick={handleFitView} title="Ajustar vista">
              <Focus className="size-4" />
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={handleZoomIn} title="Acercar">
              <ZoomIn className="size-4" />
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={handleZoomOut} title="Alejar">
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
            {spaces.length > 0 && (
              <Button
                type="button"
                variant={showSpacesOverlay ? 'default' : 'outline'}
                size="sm"
                onClick={() => setShowSpacesOverlay(!showSpacesOverlay)}
                title="Mostrar/ocultar espacios detectados"
              >
                <MapPin className="size-4" />
              </Button>
            )}
            <Button type="button" variant="outline" size="sm" onClick={handleExportPNG} title="Exportar PNG">
              <Download className="size-4" />
            </Button>
            <Badge variant="secondary" className="tabular-nums">
              {zoomPct}%
            </Badge>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-3">
        {/* Layer panel */}
        {showLayerPanel && drawingData && drawingData.layers.length > 0 && (
          <div className="flex flex-wrap gap-2 rounded-lg border border-border bg-muted/50 p-2">
            {drawingData.layers.map((layer) => (
              <button
                key={layer.name}
                type="button"
                className="flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs transition-colors hover:bg-accent"
                onClick={() => toggleLayer(layer.name)}
              >
                {layerVisibility[layer.name] === false ? (
                  <EyeOff className="size-3 text-muted-foreground" />
                ) : (
                  <Eye className="size-3 text-foreground" />
                )}
                <div className="size-2.5 rounded-sm" style={{ backgroundColor: layer.color }} />
                <span>{layer.name}</span>
              </button>
            ))}
          </div>
        )}

        {/* Loading state */}
        {loading && (
          <div className="flex items-center justify-center gap-2 py-8 text-muted-foreground">
            <Loader2 className="size-5 animate-spin" />
            <span>Cargando plano...</span>
          </div>
        )}

        {/* Error state */}
        {error && (
          <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
            Error: {error}
          </div>
        )}

        {/* Canvas container */}
        <div
          ref={containerRef}
          className="relative w-full overflow-hidden rounded-lg border border-border"
          style={{ height, minHeight: 280 }}
        >
          <canvas ref={canvasRef} className="block" />
        </div>

        {/* Stats */}
        {drawingData && (
          <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
            <span>Versión: <strong>{drawingData.dxf_version}</strong></span>
            <span>Unidades: <strong>{drawingData.units}</strong></span>
            <span>Entidades: <strong>{drawingData.entity_count}</strong></span>
            <span>Capas: <strong>{drawingData.layers.length}</strong></span>
            {spaces.length > 0 && <span>Espacios: <strong>{spaces.length}</strong></span>}
          </div>
        )}

        {/* Selected space info */}
        {selectedSpace && (
          <div className="rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm">
            <div className="font-medium text-foreground">
              {SPACE_TYPE_LABELS[selectedSpace.space_type || 'unknown'] || selectedSpace.name}
            </div>
            <div className="mt-1 text-muted-foreground">
              Área: {selectedSpace.area_m2.toFixed(1)} m² · Perímetro: {selectedSpace.perimeter_m.toFixed(1)} m
            </div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              Confianza: {(selectedSpace.confidence * 100).toFixed(0)}% · Método: {selectedSpace.classification_method}
            </div>
          </div>
        )}

        {/* Space legend */}
        {spaces.length > 0 && showSpacesOverlay && (
          <div className="flex flex-wrap gap-3">
            {Object.entries(SPACE_TYPE_COLORS)
              .filter(([key]) => spaces.some((s) => (s.space_type || 'unknown') === key))
              .map(([type, color]) => (
                <div key={type} className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <div className="size-3 rounded-sm" style={{ backgroundColor: color, opacity: 0.6 }} />
                  <span>{SPACE_TYPE_LABELS[type] || type}</span>
                </div>
              ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}