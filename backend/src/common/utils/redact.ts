export const REDACTED = '[REDACTED]';

const SENSITIVE_KEY =
  /pass(word|phrase)|contrase|token|secret|api[-_]?key|private|authorization|cookie/i;
const MAX_TEXT = 200;
const MAX_ITEMS = 20;
const MAX_DEPTH = 6;

/** Rutas que pino debe ocultar en los logs automáticos de cada petición. */
export const PINO_REDACT = {
  paths: [
    'req.headers.authorization',
    'req.headers.cookie',
    'req.headers["x-api-key"]',
    'res.headers["set-cookie"]',
  ],
  censor: REDACTED,
};

/** Copia apta para el log: sin secretos, a cualquier nivel, y sin textos enormes. */
export function redact(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') {
    return value.length > MAX_TEXT
      ? `${value.slice(0, MAX_TEXT)}… (${value.length} caracteres)`
      : value;
  }
  if (value === null || typeof value !== 'object') return value;
  if (Buffer.isBuffer(value)) return `[Buffer ${value.length} bytes]`;
  if (depth >= MAX_DEPTH) return '[…]';
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_ITEMS).map((v) => redact(v, depth + 1));
    return value.length > MAX_ITEMS
      ? [...items, `… ${value.length - MAX_ITEMS} más`]
      : items;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, v]) => [
      key,
      SENSITIVE_KEY.test(key) && v ? REDACTED : redact(v, depth + 1),
    ]),
  );
}
