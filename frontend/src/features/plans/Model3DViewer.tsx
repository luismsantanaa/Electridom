import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { plansApi } from '@/shared/api/plans.api';
import type { Model3D, Model3DFurniture, Model3DLevel } from '@/shared/types/plan.types';
import { toast } from 'sonner';
import { editsFor, type Opening } from './openings';
import OpeningsEditor from './OpeningsEditor';

// ============================================================================
// Props and constants
// ============================================================================

interface Model3DViewerProps {
  planId: string;
  /** Height of the viewer container (match LibreCAD-sized windows) */
  height?: string;
}

const BACKGROUND = 0x0b1220;
const WALL_COLOR = 0xe2e8f0;
const SLAB_COLOR = 0x475569;
const DOOR_COLOR = 0x9a6b3f;
const DOOR_THICKNESS_M = 0.045;
const GLASS_COLOR = 0x7dd3fc;
const GLASS_THICKNESS_M = 0.02;
const STEP_COLOR = 0xb8a58c;
/** Openings the program guessed: they need someone to look at them. */
const ASSUMED_COLOR = 0xf59e0b;
/** After this long, waiting needs an explanation. */
const SLOW_AFTER_MS = 3000;

const FURNITURE_COLORS: Record<Model3DFurniture['kind'], number> = {
  stove: 0x475569,
  sink: 0x94a3b8,
  tub: 0xf8fafc,
  toilet: 0xf8fafc,
  car: 0xb91c1c,
  bed: 0xfde68a,
  other: 0xc08457,
};
const TOUR_MOVE_SECONDS = 1.8;
const TOUR_HOLD_SECONDS = 1.4;

/** Floor colors by detected space type (matches the 2D space palette). */
const SPACE_COLORS: Record<string, number> = {
  sala: 0x60a5fa,
  comedor: 0xf59e0b,
  cocina: 0xf87171,
  dormitorio: 0xa78bfa,
  bano: 0x34d399,
  pasillo: 0x94a3b8,
  balcon: 0x4ade80,
  lavanderia: 0x22d3ee,
  deposito: 0xfacc15,
  oficina: 0xfb7185,
  garaje: 0x64748b,
};
const DEFAULT_SPACE_COLOR = 0xcbd5e1;

// ============================================================================
// Scene helpers
// ============================================================================

interface TourItem {
  name: string;
  target: THREE.Vector3;
  position: THREE.Vector3;
}

interface SceneState {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  levelGroups: THREE.Group[];
  disposables: Array<{ dispose: () => void }>;
  tour: {
    items: TourItem[];
    index: number;
    elapsed: number;
    from: { position: THREE.Vector3; target: THREE.Vector3 };
    running: boolean;
  };
}

function labelTexture(text: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 56px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text.slice(0, 22), canvas.width / 2, canvas.height / 2);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Map plan coordinates (x, y) to the scene: plan X -> world X, plan Y -> world -Z. */
function wallMatrix(x1: number, y1: number, x2: number, y2: number, centerY: number): THREE.Matrix4 {
  const cx = (x1 + x2) / 2;
  const cz = -(y1 + y2) / 2;
  const angle = Math.atan2(y2 - y1, x2 - x1);
  return new THREE.Matrix4()
    .makeTranslation(cx, centerY, cz)
    .multiply(new THREE.Matrix4().makeRotationY(angle));
}

function buildLevel(level: Model3DLevel, model: Model3D, disposables: Array<{ dispose: () => void }>): THREE.Group {
  const group = new THREE.Group();
  group.name = `level-${level.level}`;
  const elev = level.elevation;
  const height = level.ceiling_height;
  const wallThickness = model.standards.wall_thickness_m;
  const slab = model.standards.slab_thickness_m;

  // Slab under the floor.
  const slabGeometry = new THREE.BoxGeometry(level.width, slab, level.depth);
  slabGeometry.translate(level.width / 2, elev - slab / 2, -level.depth / 2);
  // Semi-transparent so the colored rooms of lower levels stay visible in the all-levels view.
  const slabMaterial = new THREE.MeshStandardMaterial({
    color: SLAB_COLOR,
    roughness: 0.95,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
  });
  const slabMesh = new THREE.Mesh(slabGeometry, slabMaterial);
  slabMesh.name = 'slab';
  group.add(slabMesh);
  disposables.push(slabGeometry, slabMaterial);

  // Walls: one geometry per wall, merged into one mesh for speed.
  const wallGeometries: THREE.BufferGeometry[] = [];
  for (const wall of level.walls) {
    const length = Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1);
    if (length < 0.05) continue;
    const geometry = new THREE.BoxGeometry(length, height, wall.thickness ?? wallThickness);
    geometry.applyMatrix4(wallMatrix(wall.x1, wall.y1, wall.x2, wall.y2, elev + height / 2));
    wallGeometries.push(geometry);
  }
  if (wallGeometries.length > 0) {
    const merged = mergeGeometries(wallGeometries, false);
    wallGeometries.forEach((g) => g.dispose());
    if (merged) {
      const material = new THREE.MeshStandardMaterial({ color: WALL_COLOR, roughness: 0.85 });
      const mesh = new THREE.Mesh(merged, material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      disposables.push(merged, material);
    }
  }

  // Doors: the wall above the opening, and the leaf standing open.
  const doorMaterials = {
    lintel: new THREE.MeshStandardMaterial({ color: WALL_COLOR, roughness: 0.85 }),
    leaf: new THREE.MeshStandardMaterial({ color: DOOR_COLOR, roughness: 0.7 }),
    assumed: new THREE.MeshStandardMaterial({ color: ASSUMED_COLOR, roughness: 0.85 }),
    glass: new THREE.MeshStandardMaterial({
      color: GLASS_COLOR,
      roughness: 0.1,
      transparent: true,
      opacity: 0.45,
    }),
    step: new THREE.MeshStandardMaterial({ color: STEP_COLOR, roughness: 0.9 }),
  };
  disposables.push(...Object.values(doorMaterials));
  const addPanel = (
    from: [number, number],
    to: [number, number],
    bottom: number,
    top: number,
    thickness: number,
    material: THREE.Material,
  ) => {
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
    if (length < 0.05 || top <= bottom) return;
    const geometry = new THREE.BoxGeometry(length, top - bottom, thickness);
    geometry.applyMatrix4(wallMatrix(from[0], from[1], to[0], to[1], elev + (bottom + top) / 2));
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = !material.transparent;
    mesh.receiveShadow = true;
    group.add(mesh);
    disposables.push(geometry);
  };
  for (const door of level.doors) {
    addPanel(
      door.hinge,
      door.closed_end,
      door.height,
      height,
      wallThickness,
      door.assumed ? doorMaterials.assumed : doorMaterials.lintel,
    );
    addPanel(door.hinge, door.leaf_end, 0, door.height, DOOR_THICKNESS_M, doorMaterials.leaf);
  }

  // Windows: the wall below and above, and the glass between them.
  for (const window of level.windows) {
    const { start, end, sill, thickness } = window;
    const top = sill + window.height;
    addPanel(start, end, 0, sill, thickness, doorMaterials.lintel);
    addPanel(start, end, top, height, thickness, doorMaterials.lintel);
    addPanel(start, end, sill, top, GLASS_THICKNESS_M, doorMaterials.glass);
  }

  // Stairs: each step is a block from the floor.
  for (const stairs of model.stairs.filter((s) => s.level === level.level)) {
    for (const { corners, top } of stairs.steps) {
      const [a, b, c, d] = corners;
      addPanel(
        [(a[0] + d[0]) / 2, (a[1] + d[1]) / 2],
        [(b[0] + c[0]) / 2, (b[1] + c[1]) / 2],
        0,
        top,
        Math.hypot(d[0] - a[0], d[1] - a[1]),
        doorMaterials.step,
      );
    }
  }

  // Furniture: one simple box per piece.
  for (const item of level.furniture) {
    const [a, b, c, d] = item.corners;
    const middle = (p: [number, number], q: [number, number]): [number, number] => [
      (p[0] + q[0]) / 2,
      (p[1] + q[1]) / 2,
    ];
    const material = new THREE.MeshStandardMaterial({
      color: FURNITURE_COLORS[item.kind],
      roughness: 0.8,
    });
    disposables.push(material);
    const depth = Math.hypot(d[0] - a[0], d[1] - a[1]);
    addPanel(middle(a, d), middle(b, c), 0, item.height, depth, material);
  }

  // Spaces: colored floor per room, with a name label.
  for (const space of level.spaces) {
    if (space.points.length < 3) continue;
    const shape = new THREE.Shape(space.points.map(([x, y]) => new THREE.Vector2(x, y)));
    const floorGeometry = new THREE.ShapeGeometry(shape);
    floorGeometry.rotateX(-Math.PI / 2);
    floorGeometry.translate(0, elev + 0.01, 0);
    const color = SPACE_COLORS[space.space_type] ?? DEFAULT_SPACE_COLOR;
    const floorMaterial = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.9,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
    });
    const floor = new THREE.Mesh(floorGeometry, floorMaterial);
    floor.receiveShadow = true;
    group.add(floor);
    disposables.push(floorGeometry, floorMaterial);

    const cx = space.points.reduce((sum, p) => sum + p[0], 0) / space.points.length;
    const cy = space.points.reduce((sum, p) => sum + p[1], 0) / space.points.length;
    const texture = labelTexture(space.name);
    const spriteMaterial = new THREE.SpriteMaterial({ map: texture, depthTest: true });
    const sprite = new THREE.Sprite(spriteMaterial);
    sprite.position.set(cx, elev + 1.2, -cy);
    sprite.scale.set(1.8, 0.45, 1);
    sprite.name = 'space-label';
    sprite.visible = false;
    group.add(sprite);
    disposables.push(texture, spriteMaterial);

    // Width and depth of the room, as an architect writes them
    const wide = Math.max(...space.points.map((p) => p[0])) - Math.min(...space.points.map((p) => p[0]));
    const deep = Math.max(...space.points.map((p) => p[1])) - Math.min(...space.points.map((p) => p[1]));
    const sizeTexture = labelTexture(`${wide.toFixed(2)} × ${deep.toFixed(2)} m`);
    const sizeMaterial = new THREE.SpriteMaterial({ map: sizeTexture, depthTest: false });
    const size = new THREE.Sprite(sizeMaterial);
    size.position.set(cx, elev + 0.6, -cy);
    size.scale.set(1.8, 0.45, 1);
    size.name = 'space-size';
    size.visible = false;
    group.add(size);
    disposables.push(sizeTexture, sizeMaterial);
  }

  return group;
}

/** The slab covers the whole sheet, so only what stands on it counts. */
function buildingBox(levels: THREE.Object3D[]): THREE.Box3 {
  const box = new THREE.Box3();
  for (const level of levels) {
    for (const part of level.children) {
      if (part instanceof THREE.Mesh && part.name !== 'slab') box.expandByObject(part);
    }
  }
  return box;
}

function frameLevels(levels: THREE.Object3D[], state: SceneState): void {
  const box = buildingBox(levels);
  if (box.isEmpty()) return;
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const radius = Math.max(size.x, size.z, 4);
  const distance = radius * 1.05 + 4;
  state.controls.target.copy(center);
  state.camera.position.set(center.x + distance * 0.7, center.y + distance * 0.8, center.z + distance);
  state.controls.update();
}

function tourViewFor(space: Model3DLevel['spaces'][number], elevation: number, levelName: string): TourItem {
  const xs = space.points.map((p) => p[0]);
  const ys = space.points.map((p) => p[1]);
  const width = Math.max(...xs) - Math.min(...xs);
  const depth = Math.max(...ys) - Math.min(...ys);
  const cx = (Math.max(...xs) + Math.min(...xs)) / 2;
  const cy = (Math.max(...ys) + Math.min(...ys)) / 2;
  const target = new THREE.Vector3(cx, elevation + 1.0, -cy);
  const distance = Math.max(width, depth) * 1.3 + 4;
  const offset = new THREE.Vector3(1, 0.7, 1.2).normalize().multiplyScalar(distance);
  return {
    name: `${levelName} · ${space.name}`,
    target,
    position: target.clone().add(offset),
  };
}

function easeInOut(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

// ============================================================================
// Component
// ============================================================================

export default function Model3DViewer({ planId, height = 'min(88vh, 960px)' }: Model3DViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef<SceneState | null>(null);
  const selectedRef = useRef<number | 'all'>('all');

  const [model, setModel] = useState<Model3D | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | 'all'>('all');
  const [tourRunning, setTourRunning] = useState(false);
  const [tourLabel, setTourLabel] = useState('');
  const [showLabels, setShowLabels] = useState(false);
  const [showSizes, setShowSizes] = useState(false);
  /** Part of the height that is shown, to look inside from above. */
  const [cut, setCut] = useState(100);
  const [slow, setSlow] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [version, setVersion] = useState(0);

  // ---- Load the model -----------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setModel(null);
    setSelected('all');
    setSlow(false);
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    plansApi
      .getModel3D(planId)
      .then((data) => {
        if (cancelled) return;
        if (data.levels.length) setModel(data);
        else setError('Este plano no tiene espacios detectados: sin ellos no hay modelo 3D.');
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'No se pudo generar el modelo 3D');
      })
      .finally(() => {
        clearTimeout(timer);
        if (!cancelled) setLoading(false);
      });
    return () => {
      clearTimeout(timer);
      cancelled = true;
    };
  }, [planId, version]);

  // ---- Build the three.js scene once per model ----------------------------
  useEffect(() => {
    const container = containerRef.current;
    if (!model || !container) return;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.localClippingEnabled = true;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(BACKGROUND);

    const camera = new THREE.PerspectiveCamera(45, container.clientWidth / container.clientHeight, 0.1, 2000);
    camera.position.set(30, 30, 30);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.49;

    scene.add(new THREE.HemisphereLight(0xffffff, 0x334155, 1.4));
    const sun = new THREE.DirectionalLight(0xffffff, 1.2);
    sun.position.set(25, 45, 20);
    scene.add(sun, sun.target);

    const disposables: Array<{ dispose: () => void }> = [];
    const levelGroups = model.levels.map((level) => {
      const group = buildLevel(level, model, disposables);
      scene.add(group);
      return group;
    });

    const grid = new THREE.GridHelper(120, 60, 0x334155, 0x1e293b);
    grid.position.y = -0.16;
    scene.add(grid);
    disposables.push(grid.geometry as THREE.BufferGeometry);

    const state: SceneState = {
      renderer,
      scene,
      camera,
      controls,
      levelGroups,
      disposables,
      tour: { items: [], index: 0, elapsed: 0, from: { position: camera.position.clone(), target: controls.target.clone() }, running: false },
    };
    stateRef.current = state;
    frameLevels(levelGroups, state);
    // The light covers the building and nothing else, so its shadows are sharp
    const bounds = buildingBox(levelGroups);
    if (!bounds.isEmpty()) {
      const middle = bounds.getCenter(new THREE.Vector3());
      const reach = bounds.getSize(new THREE.Vector3()).length() / 2;
      sun.target.position.copy(middle);
      sun.position.copy(middle).add(new THREE.Vector3(0.5, 1, 0.4).multiplyScalar(reach * 1.5));
      Object.assign(sun.shadow.camera, {
        left: -reach,
        right: reach,
        top: reach,
        bottom: -reach,
        near: 0.1,
        far: reach * 4,
      });
      sun.shadow.mapSize.set(2048, 2048);
      sun.shadow.bias = -0.0006;
      sun.castShadow = true;
    }

    // Resize with the container.
    const observer = new ResizeObserver(() => {
      const width = container.clientWidth;
      const height = container.clientHeight;
      if (width === 0 || height === 0) return;
      renderer.setSize(width, height);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    });
    observer.observe(container);

    // Render loop, with the tour camera animation.
    const clock = new THREE.Clock();
    renderer.setAnimationLoop(() => {
      const delta = clock.getDelta();
      const tour = state.tour;
      if (tour.running && tour.items.length > 0) {
        tour.elapsed += delta;
        const item = tour.items[tour.index];
        const t = Math.min(tour.elapsed / TOUR_MOVE_SECONDS, 1);
        const e = easeInOut(t);
        camera.position.lerpVectors(tour.from.position, item.position, e);
        controls.target.lerpVectors(tour.from.target, item.target, e);
        camera.lookAt(controls.target);
        if (t >= 1 && tour.elapsed >= TOUR_MOVE_SECONDS + TOUR_HOLD_SECONDS) {
          tour.index = (tour.index + 1) % tour.items.length;
          tour.elapsed = 0;
          tour.from = { position: camera.position.clone(), target: controls.target.clone() };
          setTourLabel(tour.items[tour.index].name);
        }
      } else {
        controls.update();
      }
      renderer.render(scene, camera);
    });

    return () => {
      observer.disconnect();
      renderer.setAnimationLoop(null);
      controls.dispose();
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
      renderer.domElement.remove();
      stateRef.current = null;
    };
  }, [model]);

  // ---- Level visibility and framing ---------------------------------------
  useEffect(() => {
    selectedRef.current = selected;
    const state = stateRef.current;
    if (!state || !model) return;
    state.levelGroups.forEach((group, index) => {
      group.visible = selected === 'all' || selected === index;
    });
    state.tour.running = false;
    setTourRunning(false);
    const visible = state.levelGroups.filter((_, index) => selected === 'all' || selected === index);
    frameLevels(visible, state);
  }, [selected, model]);

  // ---- Space name labels (hidden by default to keep the plan readable) ----
  useEffect(() => {
    const state = stateRef.current;
    if (!state) return;
    state.scene.traverse((object) => {
      if (object.name === 'space-label') object.visible = showLabels;
      if (object.name === 'space-size') object.visible = showSizes;
    });
  }, [showLabels, showSizes, model]);

  // ---- Cut: hides what is above a height of the chosen floor --------------
  useEffect(() => {
    const state = stateRef.current;
    if (!state || !model) return;
    const level = selected === 'all' ? model.levels[model.levels.length - 1] : model.levels[selected];
    const height = level.elevation + (level.ceiling_height * cut) / 100 + 0.01;
    state.renderer.clippingPlanes =
      cut < 100 ? [new THREE.Plane(new THREE.Vector3(0, -1, 0), height)] : [];
  }, [cut, selected, model]);

  const saveOpenings = async (before: Opening[], now: Opening[]) => {
    setSaving(true);
    try {
      const saved = await plansApi.getOpenings(planId);
      await plansApi.saveOpenings(planId, editsFor(before, now, saved));
      setEditing(false);
      setVersion((v) => v + 1);
      toast.success('Puertas y ventanas guardadas');
    } catch {
      toast.error('No se pudieron guardar las puertas y ventanas');
    } finally {
      setSaving(false);
    }
  };

  // ---- Tour ----------------------------------------------------------------
  const startTour = useCallback(() => {
    const state = stateRef.current;
    if (!state || !model) return;
    const items: TourItem[] = [];
    model.levels.forEach((level, index) => {
      if (selectedRef.current !== 'all' && selectedRef.current !== index) return;
      const levelName = level.level ? `Nivel ${level.level}` : level.title;
      level.spaces.forEach((space) => items.push(tourViewFor(space, level.elevation, levelName)));
    });
    if (items.length === 0) return;
    state.tour = {
      items,
      index: 0,
      elapsed: 0,
      from: { position: state.camera.position.clone(), target: state.controls.target.clone() },
      running: true,
    };
    state.controls.enabled = false;
    setTourLabel(items[0].name);
    setTourRunning(true);
  }, [model]);

  const stopTour = useCallback(() => {
    const state = stateRef.current;
    if (state) {
      state.tour.running = false;
      state.controls.enabled = true;
    }
    setTourRunning(false);
    setTourLabel('');
  }, []);

  // ---- Render --------------------------------------------------------------
  const hasAssumed = model?.levels.some((level) => level.doors.some((d) => d.assumed)) ?? false;
  const levelCount = model?.levels.length ?? 0;
  const spaceCount = model?.levels.reduce((sum, level) => sum + level.spaces.length, 0) ?? 0;

  return (
    <div className="relative w-full overflow-hidden rounded-xl border border-border bg-[#0b1220]" style={{ height }}>
      <div ref={containerRef} className="absolute inset-0" />

      {loading && (
        <div className="absolute inset-0 flex items-center justify-center text-sm text-slate-300">
          <p className="max-w-sm px-6 text-center">
            Generando modelo 3D…
            {slow && (
              <span className="mt-2 block text-slate-400">
                La primera vez puede tardar hasta dos minutos en un plano grande. Después abre al
                momento.
              </span>
            )}
          </p>
        </div>
      )}
      {error && (
        <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-red-300">
          {error}
        </div>
      )}

      {model && (
        <>
          {/* Top bar: level selector and tour */}
          <div className="absolute left-3 right-3 top-3 flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap gap-1 rounded-lg bg-slate-900/80 p-1 backdrop-blur">
              <button
                type="button"
                onClick={() => setSelected('all')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium ${selected === 'all' ? 'bg-orange-500 text-white' : 'text-slate-200 hover:bg-slate-700'}`}
              >
                Todos los niveles
              </button>
              {model.levels.map((level, index) => (
                <button
                  key={level.level}
                  type="button"
                  onClick={() => setSelected(index)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium ${selected === index ? 'bg-orange-500 text-white' : 'text-slate-200 hover:bg-slate-700'}`}
                  title={`Elevación ${level.elevation.toFixed(2)} m`}
                >
                  Nivel {level.level}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={tourRunning ? stopTour : startTour}
              disabled={spaceCount === 0}
              className="rounded-lg bg-slate-900/80 px-3 py-2 text-xs font-medium text-slate-100 backdrop-blur hover:bg-slate-700 disabled:opacity-50"
            >
              {tourRunning ? 'Detener recorrido' : 'Recorrido por espacios'}
            </button>

            <button
              type="button"
              onClick={() => setShowLabels((value) => !value)}
              className="rounded-lg bg-slate-900/80 px-3 py-2 text-xs font-medium text-slate-100 backdrop-blur hover:bg-slate-700"
            >
              {showLabels ? 'Ocultar nombres' : 'Mostrar nombres'}
            </button>

            <button
              type="button"
              onClick={() => setShowSizes((value) => !value)}
              className="rounded-lg bg-slate-900/80 px-3 py-2 text-xs font-medium text-slate-100 backdrop-blur hover:bg-slate-700"
            >
              {showSizes ? 'Ocultar medidas' : 'Mostrar medidas'}
            </button>

            <button
              type="button"
              onClick={() => setEditing(true)}
              className="rounded-lg bg-slate-900/80 px-3 py-2 text-xs font-medium text-slate-100 backdrop-blur hover:bg-slate-700"
            >
              Puertas y ventanas
            </button>

            <label className="flex items-center gap-2 rounded-lg bg-slate-900/80 px-3 py-2 text-xs font-medium text-slate-100 backdrop-blur">
              Corte
              <input
                type="range"
                min={15}
                max={100}
                value={cut}
                onChange={(event) => setCut(Number(event.target.value))}
                className="w-24 accent-orange-500"
                aria-label="Altura del corte"
              />
            </label>

            {tourRunning && (
              <span className="rounded-lg bg-orange-500/90 px-3 py-2 text-xs font-medium text-white">{tourLabel}</span>
            )}
          </div>

          {/* Bottom bar: standards and notes */}
          <div className="absolute bottom-3 left-3 right-3 flex flex-wrap items-end justify-between gap-2 text-[11px] text-slate-300">
            <div className="rounded-lg bg-slate-900/80 px-3 py-2 backdrop-blur">
              <div className="font-semibold text-slate-100">
                {levelCount} {levelCount === 1 ? 'nivel' : 'niveles'} · {spaceCount} espacios
              </div>
              <div>
                Altura libre {model.standards.ceiling_height_m.toFixed(2)} m · losa {model.standards.slab_thickness_m.toFixed(2)} m · muros {model.standards.wall_thickness_m.toFixed(2)} m
              </div>
              <div className="text-slate-400">
                {model.stairs.length === 0
                  ? 'Escaleras: no identificadas en el plano'
                  : `Escaleras: ${model.stairs.length}, con el sentido de subida supuesto`}
                {hasAssumed && ' · En naranja, puertas supuestas'}
              </div>
            </div>
            <div className="rounded-lg bg-slate-900/80 px-3 py-2 text-slate-400 backdrop-blur">
              Arrastrar: girar · Rueda: zoom · Clic derecho: mover
            </div>
          </div>
        </>
      )}
      {editing && model && (
        <OpeningsEditor
          model={model}
          saving={saving}
          onSave={(before, now) => void saveOpenings(before, now)}
          onClose={() => setEditing(false)}
        />
      )}
    </div>
  );
}
