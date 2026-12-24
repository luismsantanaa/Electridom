import { FileSpreadsheet, FileText, Loader2 } from 'lucide-react';
import { useReport } from './useCalculations';
import type { ReportSteps } from '@shared/types/calc.types';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

const FORMATS = {
  pdf: { field: 'pdfBase64', mime: 'application/pdf' },
  xlsx: {
    field: 'excelBase64',
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  },
} as const;

type Format = keyof typeof FORMATS;

function saveFile(base64: string, mime: string, name: string) {
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

export default function ReportDownload({ steps }: { steps: ReportSteps }) {
  const mutation = useReport();
  const { voltage_v, phases } = steps.demandData.totales;

  const download = async (format: Format) => {
    const { field, mime } = FORMATS[format];
    try {
      // One request brings both files
      const files =
        mutation.data ??
        (await mutation.mutateAsync({
          ...steps,
          installationType: steps.groundingData.parameters.tipo_instalacion,
          electricalSystem: `${phases === 3 ? 'Trifásico' : 'Monofásico'} ${voltage_v} V`,
        }));
      saveFile(files[field], mime, `reporte-electrico.${format}`);
    } catch {
      // Shown through mutation.isError
    }
  };

  return (
    <Card>
      <CardContent className="space-y-3 py-6">
        <div className="flex flex-col items-center gap-3 sm:flex-row sm:justify-between">
          <div className="text-center sm:text-left">
            <p className="font-medium text-foreground">Reporte técnico</p>
            <p className="text-sm text-muted-foreground">
              Todos los cálculos, en un documento o en una hoja de cálculo.
            </p>
          </div>
          <div className="flex gap-2">
            <Button
              variant="outline"
              disabled={mutation.isPending}
              onClick={() => download('pdf')}
            >
              {mutation.isPending ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <FileText className="size-4" />
              )}
              Descargar PDF
            </Button>
            <Button
              variant="outline"
              disabled={mutation.isPending}
              onClick={() => download('xlsx')}
            >
              <FileSpreadsheet className="size-4" />
              Descargar Excel
            </Button>
          </div>
        </div>
        {mutation.isError && (
          <Alert variant="destructive">
            <AlertDescription>No se pudo generar el reporte. Intenta de nuevo.</AlertDescription>
          </Alert>
        )}
      </CardContent>
    </Card>
  );
}
