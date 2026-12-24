import { types } from 'pg';

/**
 * PostgreSQL entrega las columnas NUMERIC como texto ("10.00"), pero las entidades las
 * declaran como number. Sin esto, comparar 10 con "10.00" o buscarlo en una tabla falla.
 */
types.setTypeParser(types.builtins.NUMERIC, (value) => parseFloat(value));
