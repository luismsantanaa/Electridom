export interface Point {
  x: number;
  y: number;
}

/** Clear width and length; each one comes from a dimension of the plan or from its walls. */
export interface SpaceMeasurements {
  width_m: number;
  length_m: number;
  width_source: 'dimension' | 'geometry';
  length_source: 'dimension' | 'geometry';
  confidence: number;
}

/** Floor of a space and the origin of its sheet, which is common to every floor. */
export interface SpaceLocation {
  level: number;
  origin_x: number;
  origin_y: number;
}

export interface DetectedSpace {
  id: string;
  name: string;
  space_type: string | null;
  area_m2: number;
  perimeter_m: number;
  vertices: Point[];
  confidence: number;
  classification_method: string;
  /** Missing in PDF and image plans, and in plans processed before it existed. */
  measurements?: SpaceMeasurements | null;
  /** Only in DXF plans and marked pictures. */
  location?: SpaceLocation | null;
  is_verified: boolean;
}

export interface PhotoLine {
  start: Point;
  end: Point;
}

export interface PhotoArea {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** What the user marks on the picture of a plan, in pixels of the corrected picture. */
export interface PhotoSettings {
  quarter_turns: number;
  /** A distance the user knows: it gives the scale. */
  reference: (PhotoLine & { meters: number }) | null;
  /** One floor plan each, from level 1 up. */
  areas: PhotoArea[];
  dividers: PhotoLine[];
  /** Values the user typed for the numbers of the plan. */
  dimensions: PhotoDimension[];
  /** The user lets an external service read the numbers. */
  read_dimensions: boolean;
}

export interface PhotoDimension {
  axis: 'horizontal' | 'vertical';
  x: number;
  y: number;
  value_m: number;
}

/** A number written on the plan, in pixels of the corrected picture. */
export interface WrittenNumber {
  axis: 'horizontal' | 'vertical';
  x: number;
  y: number;
  value_m: number | null;
  source: 'ai' | 'user' | null;
  /** Checked when a line of that length was found on the plan. */
  status: 'checked' | 'doubtful' | 'unread';
}

export interface PhotoDimensions {
  status: string;
  digit_height_px: number;
  readable: boolean;
  numbers: WrittenNumber[];
}

export type SheetKind = 'spaces' | 'dimensions' | 'other';

/** The photos of a plan, and what each one shows. */
export interface PhotoSheets {
  kind: SheetKind;
  filename: string;
  second: { kind: SheetKind | null; filename: string } | null;
  /** Whether both show the same walls. Null until they are compared. */
  match: boolean | null;
}

export interface PlanUploadResponse {
  plan_id: string;
  storage_key: string;
  original_filename: string;
  file_type: string;
  processing_status: string;
}

export interface ProcessingStatusResponse {
  plan_id: string;
  processing_status: 'pending' | 'processing' | 'completed' | 'failed';
  celery_task_id?: string;
  error_message?: string | null;
  spaces_detected?: number | null;
}

export interface PlanResultResponse {
  plan_id: string;
  file_type: string;
  processing_status: string;
  spaces: DetectedSpace[];
  statistics: {
    total_spaces: number;
    total_area_m2: number;
    classified_spaces: number;
    unclassified_spaces: number;
    average_confidence: number;
  };
  /** Only in picture plans. */
  photo?: PhotoSettings | null;
  sheets?: PhotoSheets | null;
  dimensions?: PhotoDimensions | null;
  has_model_3d?: boolean;
  /** The user marked its corners to straighten it. */
  straightened?: boolean;
  metadata?: {
    is_photo?: boolean | null;
    scale_source?: 'dimensions' | 'reference' | null;
    meters_per_pixel?: number | null;
    image_width_px?: number | null;
    image_height_px?: number | null;
  };
}

export interface PlanListItem {
  id: string;
  project_id: string | null;
  file_type: string;
  original_filename: string;
  processing_status: string;
  space_count: number;
  created_at: string;
}

export interface PlanListResponse {
  items: PlanListItem[];
  total: number;
  page: number;
  page_size: number;
}

export interface SpaceUpdateRequest {
  name?: string;
  space_type?: string;
  vertices?: Point[];
  is_verified?: boolean;
}

export const SPACE_TYPE_COLORS: Record<string, string> = {
  bedroom: '#4A90D9',
  dormitorio: '#4A90D9',
  bathroom: '#50C878',
  bano: '#50C878',
  baño: '#50C878',
  kitchen: '#FF6B6B',
  cocina: '#FF6B6B',
  living_room: '#FFD93D',
  sala: '#FFD93D',
  dining_room: '#FFD93D',
  comedor: '#FFD93D',
  hallway: '#95E1D3',
  pasillo: '#95E1D3',
  garage: '#A8A8A8',
  garaje: '#A8A8A8',
  office: '#C3AED6',
  oficina: '#C3AED6',
  laundry: '#F38181',
  lavanderia: '#F38181',
  storage: '#AA96DA',
  almacen: '#AA96DA',
  balcony: '#87CEEB',
  balcon: '#87CEEB',
  balcón: '#87CEEB',
  stairs: '#DDA0DD',
  escalera: '#DDA0DD',
  deposito: '#AA96DA',
  escaleras: '#DDA0DD',
  otro: '#B0B0B0',
  unknown: '#D3D3D3',
};

export const SPACE_TYPE_LABELS: Record<string, string> = {
  bedroom: 'Dormitorio',
  dormitorio: 'Dormitorio',
  bathroom: 'Baño',
  bano: 'Baño',
  baño: 'Baño',
  kitchen: 'Cocina',
  cocina: 'Cocina',
  living_room: 'Sala',
  sala: 'Sala',
  dining_room: 'Comedor',
  comedor: 'Comedor',
  hallway: 'Pasillo',
  pasillo: 'Pasillo',
  garage: 'Garaje',
  garaje: 'Garaje',
  office: 'Oficina',
  oficina: 'Oficina',
  laundry: 'Lavandería',
  lavanderia: 'Lavandería',
  storage: 'Almacén',
  almacen: 'Almacén',
  balcony: 'Balcón',
  balcon: 'Balcón',
  balcón: 'Balcón',
  stairs: 'Escaleras',
  escalera: 'Escalera',
  deposito: 'Depósito',
  escaleras: 'Escaleras',
  otro: 'Otro',
  unknown: 'Sin clasificar',
};

// ============================================================================
// Drawing Visualization Types (DXF/DWG/PDF)
// ============================================================================

export interface DrawingEntity {
  type: string;
  layer?: string;
  color?: string;
  // LINE
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  // CIRCLE
  cx?: number;
  cy?: number;
  radius?: number;
  // ARC
  start_angle?: number;
  end_angle?: number;
  // POLYLINE
  points?: number[][];
  closed?: boolean;
  // TEXT / DIMENSION
  content?: string;
  origin_x?: 'left' | 'center' | 'right';
  origin_y?: 'top' | 'center' | 'bottom';
  text?: string;
  x?: number;
  y?: number;
  height?: number;
  // ELLIPSE (rendered as POLYLINE from backend)
  rx?: number;
  ry?: number;
  rotation?: number;
  // SPLINE (rendered as POLYLINE from backend)
  control_points?: number[][];
  degree?: number;
  // HATCH (rendered as closed POLYLINE from backend)
  boundaries?: number[][][];
  fill_color?: string;
  // DIMENSION
  def_x?: number;
  def_y?: number;
  // INSERT
  name?: string;
  scale_x?: number;
  scale_y?: number;
}

export interface DrawingLayer {
  name: string;
  color: string;
  visible: boolean;
}

/** [x0, y0, x1, y1] in view coordinates; Y points down. */
export type CadBox = [number, number, number, number];

/** [layer index, color index, 1 when filled, SVG path data, x0, y0, x1, y1] */
export type CadItem = [number, number, 0 | 1, string, number, number, number, number];

export interface CadSheet {
  name: string;
  box: CadBox;
}

/**
 * A DXF/DWG resolved to plain geometry. View coordinates are integers; the drawing
 * position of a view point is `origin[0] + x * unit, origin[1] - y * unit`.
 */
export interface CadDrawing {
  items: CadItem[];
  colors: string[];
  layers: DrawingLayer[];
  sheets: CadSheet[];
  box: CadBox;
  origin: [number, number];
  unit: number;
  units: string;
  dxf_version: string;
  entity_count: number;
}

export interface DrawingData {
  layers: DrawingLayer[];
  entities: DrawingEntity[];
  extents: { min: number[]; max: number[] };
  units: string;
  dxf_version: string;
  entity_count: number;
}


export interface Model3DWall {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** Only in photo plans; the others use the standard one. */
  thickness?: number;
}

/** A door in level coordinates. The leaf is drawn open, from the hinge to `leaf_end`. */
export interface Model3DDoor {
  id: string;
  /** Not read from the plan, but guessed from a gap. */
  assumed?: boolean;
  by_user?: boolean;
  hinge: [number, number];
  closed_end: [number, number];
  leaf_end: [number, number];
  height: number;
}

export interface Model3DWindow {
  id: string;
  start: [number, number];
  end: [number, number];
  sill: number;
  height: number;
  thickness: number;
  by_user?: boolean;
}

/** One step: the rectangle it covers and how high it reaches from its floor. */
export interface Model3DStep {
  corners: [number, number][];
  top: number;
}

export interface Model3DStairs {
  level: number;
  name: string;
  steps: Model3DStep[];
}

/** A door or window the user added, in meters of its floor. */
export interface AddedOpening {
  id: string;
  kind: 'door' | 'window';
  level: number;
  start: [number, number];
  end: [number, number];
  sill: number;
  height: number;
}

export interface OpeningEdits {
  added: AddedOpening[];
  /** Openings read from the plan that do not exist. */
  removed: string[];
}

/** A piece of furniture: a box standing on a rectangle, in level coordinates. */
export interface Model3DFurniture {
  kind: 'stove' | 'sink' | 'tub' | 'toilet' | 'car' | 'bed' | 'other';
  corners: [number, number][];
  height: number;
}

export interface Model3DSpace {
  name: string;
  space_type: string;
  points: [number, number][];
}

export interface Model3DLevel {
  index: number;
  level: number;
  title: string;
  elevation: number;
  ceiling_height: number;
  width: number;
  depth: number;
  walls: Model3DWall[];
  doors: Model3DDoor[];
  windows: Model3DWindow[];
  furniture: Model3DFurniture[];
  spaces: Model3DSpace[];
}

export interface Model3D {
  units: string;
  standards: {
    ceiling_height_m: number;
    slab_thickness_m: number;
    wall_thickness_m: number;
    source: string;
  };
  levels: Model3DLevel[];
  stairs: Model3DStairs[];
  limitations: string[];
}