import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { toast } from 'sonner';
import { dwellingApi } from '@shared/api/dwelling.api';
import type { MaterialLine, Materials } from '@shared/types/dwelling.types';
import { serverMessage } from '@shared/utils/download';
import DataTable from '@shared/components/DataTable';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

interface MaterialListProps {
  materials: Materials;
  onPrice: (code: string, price: number | null) => void;
}

const money = (value: number, digits = 0) =>
  value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });

const range = (low: number, high: number, digits = 0) =>
  low === high ? money(low, digits) : `${money(low, digits)} a ${money(high, digits)}`;

const priceOf = ({ own, reference }: MaterialLine) =>
  own === null ? reference : { low: own, high: own };

const UNITS: Record<MaterialLine['unit'], [string, string]> = {
  unidad: ['unidad', 'unidades'],
  pie: ['pie', 'pies'],
  tubo: ['tubo', 'tubos'],
};

interface PriceFieldProps {
  line: MaterialLine;
  saving: boolean;
  onSave: (price: number | null) => void;
}

/** Saved with its button, with Enter or on leaving the field, and it says so. */
function PriceField({ line, saving, onSave }: PriceFieldProps) {
  const [text, setText] = useState(line.own === null ? '' : String(line.own));
  const price = text.trim() === '' ? null : Number(text);
  const changed = price !== line.own && (price === null || price >= 0);
  const save = () => {
    if (changed && !saving) onSave(price);
  };
  return (
    <div className="flex items-center gap-2">
      <Input
        type="number"
        min={0}
        step="any"
        className="h-8 w-28"
        value={text}
        aria-label={`Tu precio de ${line.name}`}
        onChange={(e) => setText(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => e.key === 'Enter' && save()}
      />
      <span className="w-20">
        {changed || saving ? (
          <Button
            type="button"
            size="sm"
            className="h-8"
            disabled={saving}
            aria-label={`Guardar el precio de ${line.name}`}
            // Without this, leaving the field would save it before the click
            onMouseDown={(e) => e.preventDefault()}
            onClick={save}
          >
            Guardar
          </Button>
        ) : (
          line.own !== null && (
            <span className="flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400">
              <Check className="size-3.5" aria-hidden />
              Guardado
            </span>
          )
        )}
      </span>
    </div>
  );
}

export default function MaterialList({ materials, onPrice }: MaterialListProps) {
  const { lines, assumptions, pricesReadOn, priceSources } = materials;
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: ({ code, price }: { code: string; price: number | null }) =>
      dwellingApi.setMaterialPrice(code, price),
    onSuccess: (_, { code, price }) => {
      onPrice(code, price);
      toast.success(price === null ? 'Se usará el precio de referencia' : 'Precio guardado');
      // The other versions use the same prices
      void queryClient.invalidateQueries({ queryKey: ['projects', 'version'] });
    },
    onError: async (error) =>
      toast.error(await serverMessage(error, 'No se pudo guardar el precio')),
  });

  const total = (list: MaterialLine[], end: 'low' | 'high') =>
    list.reduce((sum, l) => sum + (priceOf(l)?.[end] ?? 0) * l.quantity, 0);
  const missing = lines.filter((l) => !priceOf(l));
  const groups = [...new Set(lines.map((l) => l.group))];

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <p className="text-sm text-muted-foreground">Costo estimado de los materiales</p>
        <p className="text-2xl font-bold tabular-nums">
          RD$ {range(total(lines, 'low'), total(lines, 'high'))}
        </p>
        {missing.length > 0 && (
          <p className="text-sm text-amber-700 dark:text-amber-400">
            {missing.length === 1
              ? 'Falta 1 material sin precio, que no está en el total.'
              : `Faltan ${missing.length} materiales sin precio, que no están en el total.`}{' '}
            Escribe el que te cobren.
          </p>
        )}
        <p className="max-w-prose text-sm text-muted-foreground">
          Escribe tu precio y pulsa Guardar: queda en tu cuenta y se usa en todos tus proyectos.
          Bórralo y guarda para volver al de referencia.
        </p>
      </div>

      {groups.map((group) => {
        const own = lines.filter((l) => l.group === group);
        return (
          <section key={group} className="space-y-2">
            <h3 className="font-semibold">{group}</h3>
            <DataTable
              columns={[
                { label: 'Material' },
                { label: 'Cantidad', numeric: true },
                { label: 'Referencia (RD$)', numeric: true },
                { label: 'Tu precio (RD$)' },
                { label: 'Subtotal (RD$)', numeric: true },
              ]}
              rows={own.map((line) => {
                const price = priceOf(line);
                return [
                  <>
                    {line.name}
                    {line.note && (
                      <span className="block text-xs text-muted-foreground">{line.note}</span>
                    )}
                  </>,
                  `${money(line.quantity)} ${UNITS[line.unit][line.quantity === 1 ? 0 : 1]}`,
                  line.reference
                    ? range(line.reference.low, line.reference.high, 2)
                    : 'Sin precio',
                  <PriceField
                    // A saved price starts the field again
                    key={line.own}
                    line={line}
                    saving={save.isPending && save.variables.code === line.code}
                    onSave={(price) => save.mutate({ code: line.code, price })}
                  />,
                  price
                    ? range(price.low * line.quantity, price.high * line.quantity)
                    : '—',
                ];
              })}
              footer={['Subtotal', '', '', '', range(total(own, 'low'), total(own, 'high'))]}
            />
          </section>
        );
      })}

      <div className="space-y-2 text-sm text-muted-foreground">
        <h3 className="font-semibold text-foreground">Cómo se estimó</h3>
        <ul className="max-w-prose list-disc space-y-1 pl-5">
          {assumptions.map((text) => (
            <li key={text}>{text}</li>
          ))}
          <li>
            Precios de referencia publicados el {pricesReadOn} por {priceSources.join(', ')}.
            Pueden cambiar.
          </li>
        </ul>
      </div>
    </div>
  );
}
