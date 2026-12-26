import type {
  PhotoArea,
  PhotoDimension,
  PhotoSettings,
  Point,
  WrittenNumber,
} from '@shared/types/plan.types';

export const IMAGE_TYPES = new Set(['png', 'jpg', 'jpeg', 'webp', 'tiff']);

/** Lines closer than this to an axis were meant to be straight. */
const SNAP_DEGREES = 4;

/** Typed values that are enough to find the scale without a known length. */
export const MIN_TYPED = 5;

/** Whether a picture can be read: its floors are known and something gives the scale. */
export const isMarked = ({ reference, areas, dimensions, read_dimensions }: PhotoSettings) =>
  areas.length > 0 &&
  (reference !== null || read_dimensions || dimensions.length >= MIN_TYPED);

/** How the reading of the numbers went, for the user. */
export const READING_MESSAGES: Record<string, string> = {
  not_asked: 'La IA puede leerlas por ti, o toca un número en el plano para escribir su valor.',
  done: 'Leídas con IA. Toca un número en el plano para corregirlo.',
  partial: 'Algunas cotas no se pudieron leer. Toca un número en el plano para escribirlo.',
  failed: 'El servicio de lectura no respondió. Puedes escribir las cotas o intentarlo más tarde.',
  daily_limit: 'Se alcanzó el límite de lecturas de hoy. Puedes escribir las cotas a mano.',
  plan_limit: 'Este plano alcanzó su límite de lectura. Puedes escribir las cotas a mano.',
  no_key: 'La lectura con IA no está configurada. Puedes escribir las cotas a mano.',
  disabled: 'La lectura con IA está apagada. Puedes escribir las cotas a mano.',
  budget_unknown: 'La lectura con IA no está disponible ahora. Puedes escribir las cotas a mano.',
};

type Place = Pick<PhotoDimension, 'axis' | 'x' | 'y'>;

export const sameNumber = (a: Place, b: Place, width: number) =>
  a.axis === b.axis && Math.abs(a.x - b.x) + Math.abs(a.y - b.y) <= width * 0.007;

/**
 * Color group of a number. A typed value that does not fit the plan is still a doubt, once
 * the plan was read with it.
 */
export function numberState(
  number: WrittenNumber,
  typed: PhotoDimension[],
  width: number,
): WrittenNumber['status'] | 'typed' {
  const own = typed.find((value) => sameNumber(value, number, width));
  if (!own) return number.status;
  return own.value_m === number.value_m && number.status === 'doubtful' ? 'doubtful' : 'typed';
}

/** The typed values with a new one, which replaces the previous for that number. */
export function typeDimension(
  typed: PhotoDimension[],
  { axis, x, y }: Place,
  value_m: number,
  width: number,
): PhotoDimension[] {
  const others = typed.filter((own) => !sameNumber(own, { axis, x, y }, width));
  return [...others, { axis, x, y, value_m }];
}

/** Second point of a line, moved to the horizontal or vertical when it almost is. */
export function straighten(start: Point, end: Point): Point {
  const dx = Math.abs(end.x - start.x);
  const dy = Math.abs(end.y - start.y);
  const limit = Math.tan((SNAP_DEGREES * Math.PI) / 180);
  if (dy <= dx * limit) return { x: end.x, y: start.y };
  if (dx <= dy * limit) return { x: start.x, y: end.y };
  return end;
}

export const areaBetween = (a: Point, b: Point): PhotoArea => ({
  left: Math.min(a.x, b.x),
  top: Math.min(a.y, b.y),
  right: Math.max(a.x, b.x),
  bottom: Math.max(a.y, b.y),
});

/** Marks after turning the picture a quarter clockwise; `height` is the one before it. */
export function turnMarks(marks: PhotoSettings, height: number): PhotoSettings {
  const turn = ({ x, y }: Point): Point => ({ x: height - y, y: x });
  return {
    ...marks,
    dimensions: marks.dimensions.map((own) => ({
      ...own,
      ...turn(own),
      axis: own.axis === 'horizontal' ? 'vertical' : 'horizontal',
    })),
    quarter_turns: (marks.quarter_turns + 1) % 4,
    reference: marks.reference && {
      ...marks.reference,
      start: turn(marks.reference.start),
      end: turn(marks.reference.end),
    },
    areas: marks.areas.map((a) =>
      areaBetween(turn({ x: a.left, y: a.top }), turn({ x: a.right, y: a.bottom })),
    ),
    dividers: marks.dividers.map((d) => ({ start: turn(d.start), end: turn(d.end) })),
  };
}

/** A length as the user writes it, with comma or point. Null when it is not valid. */
export function parseMeters(text: string, smallest = 0.1): number | null {
  const value = Number(text.trim().replace(',', '.'));
  return Number.isFinite(value) && value > smallest && value <= 200 ? value : null;
}
