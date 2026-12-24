import { FileWarning, Zap } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type {
  RoomsResponse,
  DemandResponse,
  CircuitsResponse,
  FeederResponse,
  GroundingConductor,
  GroundingResponse,
  ReportSteps,
} from '@shared/types/calc.types';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import ReportDownload from './ReportDownload';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';

function isComplete(steps: Partial<ReportSteps>): steps is ReportSteps {
  return !!(
    steps.roomsData &&
    steps.demandData &&
    steps.circuitsData &&
    steps.feederData &&
    steps.groundingData
  );
}

interface ResultsViewProps {
  rooms: RoomsResponse | null;
  demand: DemandResponse | null;
  circuits: CircuitsResponse | null;
  feeder: FeederResponse | null;
  grounding: GroundingResponse | null;
  requests?: Partial<ReportSteps>;
  projectId?: number;
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-muted/60 p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 text-lg font-bold tabular-nums tracking-tight text-foreground">
        {value}
      </div>
    </div>
  );
}

function GroundingConductorLine({
  label,
  conductor,
}: {
  label: string;
  conductor: GroundingConductor;
}) {
  return (
    <div>
      {label}:{' '}
      <strong className="text-foreground">
        {conductor.section_mm2} mm² ({conductor.calibre_awg} AWG) {conductor.material}
      </strong>
    </div>
  );
}

export default function ResultsView({
  rooms,
  demand,
  circuits,
  feeder,
  grounding,
  requests,
  projectId,
}: ResultsViewProps) {
  const navigate = useNavigate();
  const hasAny = !!(rooms || demand || circuits || feeder || grounding);

  if (!hasAny) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center justify-center gap-3 py-12 text-center">
          <div className="rounded-full bg-muted p-3">
            <FileWarning className="size-6 text-muted-foreground" />
          </div>
          <p className="text-sm text-muted-foreground">
            Completa los cálculos para ver los resultados aquí.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {rooms && (
        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <CardTitle className="text-base">Habitaciones</CardTitle>
            <Badge variant="secondary">CE-01</Badge>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Stat label="Carga total" value={`${rooms.totales.carga_total_va.toLocaleString()} VA`} />
              <Stat
                label="Diversificada"
                value={`${rooms.totales.carga_diversificada_va.toLocaleString()} VA`}
              />
              <Stat label="Corriente" value={`${rooms.totales.corriente_total_a.toFixed(2)} A`} />
              <Stat label="Ambientes" value={String(rooms.environments.length)} />
            </div>
          </CardContent>
        </Card>
      )}

      {demand && (
        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <CardTitle className="text-base">Demanda</CardTitle>
            <Badge variant="secondary">CE-02</Badge>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Stat
                label="Original"
                value={`${demand.totales_diversificados.carga_total_original_va.toLocaleString()} VA`}
              />
              <Stat
                label="Diversificada"
                value={`${demand.totales_diversificados.carga_total_diversificada_va.toLocaleString()} VA`}
              />
              <Stat
                label="Factor"
                value={`${(demand.totales_diversificados.factor_diversificacion_efectivo * 100).toFixed(1)}%`}
              />
              <Stat
                label="Ahorro"
                value={`${demand.totales_diversificados.porcentaje_ahorro.toFixed(1)}%`}
              />
            </div>
          </CardContent>
        </Card>
      )}

      {circuits && (
        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <CardTitle className="text-base">Circuitos</CardTitle>
            <Badge variant="secondary">CE-03</Badge>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Stat label="Total circuitos" value={String(circuits.resumen.total_circuitos)} />
              <Stat
                label="Carga total"
                value={`${circuits.resumen.carga_total_va.toLocaleString()} VA`}
              />
              <Stat
                label="Corriente total"
                value={`${circuits.resumen.corriente_total_a.toFixed(2)} A`}
              />
            </div>
          </CardContent>
        </Card>
      )}

      {feeder && (
        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <CardTitle className="text-base">Alimentador</CardTitle>
            <Badge variant="secondary">CE-04</Badge>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Stat label="Sección" value={`${feeder.feeder.section_mm2} mm²`} />
              <Stat label="Material" value={feeder.feeder.material} />
              <Stat
                label="Caída alimentador"
                value={`${feeder.feeder.caida_tension_alimentador_pct.toFixed(2)}%`}
              />
              <Stat
                label={`Caída total (máx. ${feeder.resumen.limite_caida_total_pct}%)`}
                value={`${feeder.feeder.caida_tension_total_max_pct.toFixed(2)}%`}
              />
            </div>
            {feeder.resumen.estado_general === 'ERROR' && (
              <Alert variant="destructive" className="mt-3">
                <AlertDescription>
                  {feeder.resumen.circuitos_fuera_limite > 0
                    ? `${feeder.resumen.circuitos_fuera_limite} circuito(s) superan el ${feeder.resumen.limite_caida_ramal_pct}% de caída permitido.`
                    : `La caída total supera el ${feeder.resumen.limite_caida_total_pct}% permitido.`}
                </AlertDescription>
              </Alert>
            )}
          </CardContent>
        </Card>
      )}

      {grounding && (
        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <CardTitle className="text-base">Puesta a Tierra</CardTitle>
            <Badge variant="secondary">CE-05</Badge>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
              <div className="space-y-2 text-sm">
                <h4 className="font-medium text-foreground">Electrodo</h4>
                <Separator />
                <div className="space-y-1 text-muted-foreground">
                  <div>
                    Tipo: <strong className="text-foreground">{grounding.sistema_tierra.tipo_electrodo}</strong>
                  </div>
                  <div>
                    Cantidad:{' '}
                    <strong className="text-foreground">{grounding.sistema_tierra.numero_electrodos}</strong>
                  </div>
                  <div>
                    Longitud:{' '}
                    <strong className="text-foreground">
                      {grounding.sistema_tierra.longitud_electrodo_m} m
                    </strong>
                  </div>
                  <div>
                    Resistencia máxima:{' '}
                    <strong className="text-foreground">
                      {grounding.sistema_tierra.resistencia_maxima_ohm} Ω
                    </strong>
                  </div>
                </div>
              </div>
              <div className="space-y-2 text-sm">
                <h4 className="font-medium text-foreground">Conductores</h4>
                <Separator />
                <div className="space-y-1 text-muted-foreground">
                  <GroundingConductorLine
                    label="Al electrodo (GEC)"
                    conductor={grounding.conductor_tierra}
                  />
                  <GroundingConductorLine
                    label="De protección (EGC)"
                    conductor={grounding.conductor_proteccion}
                  />
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {requests && isComplete(requests) && <ReportDownload steps={requests} />}

      {/* Unifilar Advanced Export CTA */}
      {circuits && circuits.circuitos_ramales.length > 0 && (
        <Card className="border-primary/20 bg-primary/5">
          <CardContent className="flex flex-col items-center gap-3 py-6 sm:flex-row sm:justify-between">
            <div className="flex items-center gap-3 text-center sm:text-left">
              <div className="rounded-full bg-primary/10 p-2.5">
                <Zap className="size-5 text-primary" />
              </div>
              <div>
                <p className="font-medium text-foreground">
                  Diagrama Unifilar Avanzado
                </p>
                <p className="text-sm text-muted-foreground">
                  Visualiza y exporta el diagrama unifilar con balance de fases
                  en PDF o JSON.
                </p>
              </div>
            </div>
            <Button
              onClick={() =>
                navigate(`/unifilar${projectId ? `?projectId=${projectId}` : ''}`)
              }
            >
              <Zap className="mr-2 size-4" />
              Ver Diagrama
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
