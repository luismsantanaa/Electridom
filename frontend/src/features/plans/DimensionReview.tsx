import { useState } from 'react';
import { Loader2, ScanText } from 'lucide-react';
import type { PhotoDimension, PhotoDimensions, WrittenNumber } from '@shared/types/plan.types';
import { READING_MESSAGES, numberState, parseMeters, sameNumber } from '@shared/utils/photo-marks';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

interface DimensionReviewProps {
  dimensions: PhotoDimensions;
  /** Sheet where the numbers are, with the size of the main picture. */
  imageUrl: string | null;
  width: number;
  height: number;
  typed: PhotoDimension[];
  selected: WrittenNumber | null;
  allowed: boolean;
  saving: boolean;
  onType: (number: WrittenNumber, value: number) => void;
  onAllow: () => void;
}

/** Most doubts are solved with a few; a longer list only hides the picture. */
const SHOWN = 8;

/** Enlarged picture of a number, always upright. */
function NumberCrop({
  number,
  imageUrl,
  width,
  height,
}: Pick<DimensionReviewProps, 'imageUrl' | 'width' | 'height'> & { number: WrittenNumber }) {
  const half = width * 0.017;
  const turn = number.axis === 'vertical' ? `rotate(90 ${number.x} ${number.y})` : undefined;
  return (
    <svg
      className="h-12 w-28 shrink-0 rounded border border-border bg-white"
      viewBox={`${number.x - half} ${number.y - half * 0.43} ${half * 2} ${half * 0.86}`}
      aria-hidden
    >
      {imageUrl && <image href={imageUrl} width={width} height={height} transform={turn} />}
    </svg>
  );
}

function NumberRow({
  number,
  value,
  onType,
  ...crop
}: Pick<DimensionReviewProps, 'imageUrl' | 'width' | 'height' | 'onType'> & {
  number: WrittenNumber;
  value: number | null;
}) {
  const [text, setText] = useState(value === null ? '' : String(value));
  const meters = parseMeters(text, 0.04);
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (meters !== null) onType(number, meters);
      }}
    >
      <NumberCrop number={number} {...crop} />
      <Input
        className="h-8 w-20"
        inputMode="decimal"
        aria-label="Valor de la cota en metros"
        placeholder="0.00"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <Button type="submit" size="sm" variant="secondary" disabled={meters === null}>
        Usar
      </Button>
    </form>
  );
}

export default function DimensionReview({
  dimensions,
  imageUrl,
  width,
  height,
  typed,
  selected,
  allowed,
  saving,
  onType,
  onAllow,
}: DimensionReviewProps) {
  const [asking, setAsking] = useState(false);
  const { numbers } = dimensions;
  const typedValue = (number: WrittenNumber) =>
    typed.find((own) => sameNumber(own, number, width))?.value_m ?? null;
  const checked = numbers.filter((n) => n.status === 'checked').length;
  const doubtful = numbers.filter((n) => numberState(n, typed, width) === 'doubtful');
  const crop = { imageUrl, width, height, onType };

  return (
    <div className="space-y-3 rounded-lg border border-border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="font-medium">Cotas del plano</span>
        <span className="text-muted-foreground">
          {checked} comprobadas · {doubtful.length} por revisar · {typed.length} escritas por ti
        </span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="ml-auto"
          disabled={saving || allowed || !dimensions.readable}
          onClick={() => setAsking(true)}
        >
          {saving ? <Loader2 className="size-4 animate-spin" /> : <ScanText className="size-4" />}
          Leer cotas con IA
        </Button>
      </div>

      {!dimensions.readable ? (
        <p className="text-muted-foreground">
          Los números de esta foto miden {dimensions.digit_height_px.toFixed(1)} píxeles y hacen
          falta 6 para leerlos solos. Sube la foto original del teléfono, sin pasarla por WhatsApp,
          o escribe tú las cotas: toca un número en el plano.
        </p>
      ) : (
        <p className="text-muted-foreground">
          {READING_MESSAGES[dimensions.status] ?? 'Toca un número en el plano para escribir su valor.'}
        </p>
      )}

      {selected && (
        <div className="space-y-1">
          <p>Cota seleccionada</p>
          <NumberRow
            key={`${selected.x}-${selected.y}`}
            number={selected}
            value={typedValue(selected) ?? selected.value_m}
            {...crop}
          />
        </div>
      )}

      {doubtful.length > 0 && (
        <div className="space-y-1">
          <p>Estas no coinciden con el dibujo. Corrige las que estén mal:</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {doubtful.slice(0, SHOWN).map((number) => (
              <NumberRow
                key={`${number.axis}-${number.x}-${number.y}`}
                number={number}
                value={number.value_m}
                {...crop}
              />
            ))}
          </div>
          {doubtful.length > SHOWN && (
            <p className="text-muted-foreground">
              Hay {doubtful.length - SHOWN} más, en amarillo sobre el plano.
            </p>
          )}
        </div>
      )}

      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>¿Enviar los números a un servicio externo?</DialogTitle>
            <DialogDescription>
              Para leer las cotas se envían a OpenAI recortes pequeños alrededor de cada número. No
              se envía el plano completo ni el cajetín con nombres y cédulas.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setAsking(false)}>
              Cancelar
            </Button>
            <Button
              type="button"
              onClick={() => {
                setAsking(false);
                onAllow();
              }}
            >
              Enviar y leer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
