import { useRef, useState } from 'react';
import { Download, FileSpreadsheet, Loader2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import {
  buildRoomsExcel,
  readRoomsExcel,
  type ExcelProblem,
  type ExcelReading,
  type RoomsData,
} from '@shared/utils/rooms-excel';
import { downloadBlob } from '@shared/utils/download';
import { wholeNumber } from '@shared/utils/dwelling-labels';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

interface RoomsExcelProps {
  /** What is on the form now: the file starts with it. */
  current: RoomsData;
  onLoad: (data: RoomsData) => void;
}

const MAX_SIZE = 5 * 1024 * 1024;
const FILE_NAME = 'espacios-y-consumos.xlsx';

const count = (amount: number, one: string, many: string) =>
  `${amount} ${amount === 1 ? one : many}`;

const place = ({ sheet, row }: ExcelProblem) => (row ? `${sheet}, fila ${row}` : sheet);

export default function RoomsExcel({ current, onLoad }: RoomsExcelProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<'download' | 'read' | null>(null);
  const [reading, setReading] = useState<(ExcelReading & { file: string }) | null>(null);

  const download = async () => {
    setBusy('download');
    try {
      downloadBlob(await buildRoomsExcel(current), FILE_NAME);
    } catch {
      toast.error('No se pudo crear el archivo de Excel');
    } finally {
      setBusy(null);
    }
  };

  const read = async (file: File) => {
    if (file.size > MAX_SIZE) {
      toast.error('El archivo es demasiado grande (máximo 5 MB)');
      return;
    }
    setBusy('read');
    try {
      setReading({ ...(await readRoomsExcel(await file.arrayBuffer())), file: file.name });
    } catch {
      toast.error('No se pudo leer el archivo. Guárdalo como libro de Excel (.xlsx).');
    } finally {
      setBusy(null);
    }
  };

  const nothing = !reading?.rooms.length;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <FileSpreadsheet className="size-4" />
          Cargar desde Excel
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          {current.rooms.length
            ? 'La plantilla ya trae los ambientes de esta página. Agrega los equipos y súbela.'
            : 'Descarga la plantilla, llena los espacios y los equipos, y súbela.'}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy !== null}
            onClick={() => void download()}
          >
            {busy === 'download' ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Download className="size-4" />
            )}
            Descargar plantilla
          </Button>
          <input
            ref={inputRef}
            type="file"
            accept=".xlsx"
            className="sr-only"
            aria-label="Archivo de Excel"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void read(file);
              event.target.value = '';
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy !== null}
            onClick={() => inputRef.current?.click()}
          >
            {busy === 'read' ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Upload className="size-4" />
            )}
            Subir archivo
          </Button>
        </div>
      </CardContent>

      <Dialog open={reading !== null} onOpenChange={(open) => !open && setReading(null)}>
        {reading && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{nothing ? 'No hay ambientes que cargar' : 'Revisa antes de cargar'}</DialogTitle>
              <DialogDescription>
                {reading.file}: {count(reading.rooms.length, 'ambiente', 'ambientes')} (
                {reading.rooms.reduce((sum, r) => sum + r.areaM2, 0).toFixed(2)} m²) y{' '}
                {count(reading.equipment.length, 'equipo', 'equipos')} (
                {wholeNumber(reading.equipment.reduce((sum, e) => sum + e.watts * (e.quantity ?? 1), 0))} W).
              </DialogDescription>
            </DialogHeader>

            {reading.problems.length > 0 && (
              <div className="space-y-2 text-sm">
                <p className="font-medium text-destructive">
                  {count(reading.problems.length, 'fila', 'filas')} con problemas, que no se{' '}
                  {reading.problems.length === 1 ? 'cargará' : 'cargarán'}:
                </p>
                <ul className="max-h-60 space-y-1 overflow-y-auto">
                  {reading.problems.map((problem, index) => (
                    <li key={index}>
                      <span className="font-medium">{place(problem)}:</span> {problem.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {!nothing && (
              <p className="text-sm text-muted-foreground">
                Reemplaza los ambientes y equipos que hay ahora en la página.
              </p>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setReading(null)}>
                {nothing ? 'Cerrar' : 'Cancelar'}
              </Button>
              {!nothing && (
                <Button
                  type="button"
                  onClick={() => {
                    const { rooms, equipment } = reading;
                    onLoad({ rooms, equipment });
                    setReading(null);
                    toast.success('Datos cargados desde Excel');
                  }}
                >
                  {reading.problems.length ? 'Cargar las filas correctas' : 'Cargar'}
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </Card>
  );
}
