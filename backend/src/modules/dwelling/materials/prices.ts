import type { MaterialLine } from './bill-of-materials';

export interface PriceRange {
  low: number;
  high: number;
}

/** Day the reference prices were read, and where. */
export const PRICES_READ_ON = '2026-12-27';
export const PRICE_SOURCES = [
  'ferreteriacima.com.do',
  'licoferreteria.com',
  'altegris.com.do',
] as const;

/**
 * Prices in Dominican pesos published by those stores: the lowest and the highest of
 * equivalent products. What none of them published has no price here: it is never guessed.
 */
const REFERENCE: Readonly<Record<string, readonly [number, number]>> = {
  // THHN copper, per foot
  'cable-14': [9.2, 13],
  'cable-12': [17.8, 20],
  'cable-10': [21, 32],
  'cable-8': [36.3, 53],
  'cable-6': [61, 67.4],
  'cable-4': [126.1, 126.1],
  'cable-2': [184.95, 184.95],
  'cable-1/0': [295, 295],
  'cable-2/0': [375, 375],
  'cable-3/0': [485, 485],
  'cable-4/0': [615, 615],
  // Plug-in, General Electric type
  'breaker-15-1p': [506.69, 605],
  'breaker-20-1p': [506.69, 555],
  'breaker-30-1p': [505, 605],
  'breaker-40-1p': [571.36, 647],
  'breaker-50-1p': [538.21, 687],
  'breaker-60-1p': [899, 930.21],
  'breaker-15-2p': [1159.83, 1334],
  'breaker-20-2p': [1116.51, 1430],
  'breaker-30-2p': [1131.9, 1334],
  'breaker-40-2p': [1482, 1482],
  'breaker-50-2p': [873.46, 1482],
  'breaker-60-2p': [1510.48, 1510.48],
  'breaker-60-2p-main': [1510.48, 1510.48],
  'breaker-100-2p-main': [3519.46, 3519.46],
  // PVC SCH-40, tubes of 19 feet
  'conduit-1/2': [315, 315],
  'conduit-3/4': [388, 388],
  'conduit-1': [570, 570],
  'conduit-1-1/2': [944, 944],
  'coupling-1/2': [10, 10],
  'coupling-3/4': [14, 14],
  'coupling-1': [23, 23],
  'coupling-1-1/2': [65, 65],
  'elbow-1/2': [10, 10],
  'elbow-3/4': [15, 15],
  'elbow-1': [22, 22],
  'elbow-1-1/2': [51, 51],
  'panel-6': [3885, 3885],
  'box-2x4': [33, 59],
  'box-octagonal': [40, 66],
  'receptacle-15a': [71, 213],
  'receptacle-20a': [194, 247],
  switch: [121, 275],
  plate: [10.07, 49.56],
  light: [338, 567],
  'rod-clamp': [79.34, 171],
};

export function referencePrice(code: string): PriceRange | null {
  const price = REFERENCE[code];
  return price ? { low: price[0], high: price[1] } : null;
}

export interface PricedLine extends MaterialLine {
  /** Of one unit; null when nobody has given a price. */
  low: number | null;
  high: number | null;
}

export interface PricedBill {
  lines: PricedLine[];
  low: number;
  high: number;
  /** Lines left out of the total for lack of a price. */
  missing: number;
}

/** Prices of the user first, then the reference ones. */
export function priceBill(
  lines: MaterialLine[],
  own: Readonly<Record<string, number>>,
): PricedBill {
  const priced = lines.map((line): PricedLine => {
    const mine = own[line.code];
    const range =
      mine === undefined
        ? referencePrice(line.code)
        : { low: mine, high: mine };
    return { ...line, low: range?.low ?? null, high: range?.high ?? null };
  });
  const total = (end: 'low' | 'high') =>
    Math.round(
      priced.reduce((sum, l) => sum + (l[end] ?? 0) * l.quantity, 0) * 100,
    ) / 100;
  return {
    lines: priced,
    low: total('low'),
    high: total('high'),
    missing: priced.filter((l) => l.low === null).length,
  };
}
