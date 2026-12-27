import { useState } from 'react';
import { FileSpreadsheet, FileText, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import type { ReportFormat } from '@shared/api/dwelling.api';
import { downloadBlob, fileName, serverMessage } from '@shared/utils/download';
import { Button } from '@/components/ui/button';

interface ReportButtonsProps {
  title: string;
  request: (format: ReportFormat) => Promise<Blob>;
}

export default function ReportButtons({ title, request }: ReportButtonsProps) {
  const [busy, setBusy] = useState<ReportFormat | null>(null);

  const download = async (format: ReportFormat) => {
    setBusy(format);
    try {
      downloadBlob(await request(format), fileName(title, format));
    } catch (error) {
      toast.error(await serverMessage(error, 'No se pudo crear el reporte'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      {(
        [
          ['pdf', 'Reporte PDF', FileText],
          ['xlsx', 'Reporte Excel', FileSpreadsheet],
        ] as const
      ).map(([format, label, Icon]) => (
        <Button
          key={format}
          type="button"
          variant="outline"
          size="sm"
          disabled={busy !== null}
          onClick={() => void download(format)}
        >
          {busy === format ? <Loader2 className="size-4 animate-spin" /> : <Icon className="size-4" />}
          {label}
        </Button>
      ))}
    </>
  );
}
