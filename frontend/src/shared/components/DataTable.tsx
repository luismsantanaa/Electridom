import type { ReactNode } from 'react';

export interface Column {
  label: string;
  numeric?: boolean;
}

interface DataTableProps {
  columns: Column[];
  rows: ReactNode[][];
  footer?: ReactNode[];
  /** Row to point out, by its position. */
  highlighted?: number;
  rowId?: (row: number) => string;
}

export default function DataTable({
  columns,
  rows,
  footer,
  highlighted,
  rowId,
}: DataTableProps) {
  const align = (index: number) =>
    columns[index].numeric ? 'px-3 py-2.5 text-right tabular-nums' : 'px-3 py-2.5 text-left';
  return (
    <div className="relative overflow-x-auto rounded-lg border border-border">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border bg-muted/50">
            {columns.map((column, index) => (
              <th key={column.label} scope="col" className={`${align(index)} font-medium`}>
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((cells, row) => (
            <tr
              key={row}
              id={rowId?.(row)}
              className={`border-b border-border/60 last:border-0 ${
                highlighted === row ? 'bg-primary/10' : 'hover:bg-muted/30'
              }`}
            >
              {cells.map((cell, index) => (
                <td key={index} className={align(index)}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {footer && (
          <tfoot>
            <tr className="border-t border-border bg-muted/50 font-medium">
              {footer.map((cell, index) => (
                <td key={index} className={align(index)}>
                  {cell}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
