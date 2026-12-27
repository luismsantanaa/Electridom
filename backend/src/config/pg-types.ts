import { defaults, types } from 'pg';

/**
 * PostgreSQL entrega las columnas NUMERIC como texto ("10.00"), pero las entidades las
 * declaran como number. Sin esto, comparar 10 con "10.00" o buscarlo en una tabla falla.
 */
types.setTypeParser(types.builtins.NUMERIC, (value) => parseFloat(value));

/**
 * Las columnas TIMESTAMP no guardan zona horaria y la base de datos las llena en UTC,
 * pero el driver las lee y escribe en la hora local del servidor. Fuera de UTC, eso
 * corre las fechas (4 horas en República Dominicana). Lectura y escritura van juntas:
 * si solo se cambia una, las sesiones vencerían a destiempo.
 */
const parseTimestampTz = types.getTypeParser(types.builtins.TIMESTAMPTZ);
types.setTypeParser(types.builtins.TIMESTAMP, (value) =>
  parseTimestampTz(value.endsWith('infinity') ? value : `${value}+00`),
);
defaults.parseInputDatesAsUTC = true;
