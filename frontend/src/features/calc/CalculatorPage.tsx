import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Check, ChevronLeft, ChevronRight } from 'lucide-react';
import RoomsForm, { type RoomPlaces } from './RoomsForm';
import DemandForm from './DemandForm';
import CircuitsForm from './CircuitsForm';
import FeederForm from './FeederForm';
import GroundingForm from './GroundingForm';
import ResultsView from './ResultsView';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { plansApi } from '@shared/api/plans.api';
import { planRooms } from '@shared/utils/plan-rooms';
import type {
  RoomsResponse,
  DemandResponse,
  CircuitsResponse,
  FeederResponse,
  GroundingResponse,
  ReportSteps,
} from '@shared/types/calc.types';

const steps = [
  { key: 'rooms', label: 'Habitaciones', code: 'CE-01' },
  { key: 'demand', label: 'Demanda', code: 'CE-02' },
  { key: 'circuits', label: 'Circuitos', code: 'CE-03' },
  { key: 'feeder', label: 'Alimentador', code: 'CE-04' },
  { key: 'grounding', label: 'Puesta a Tierra', code: 'CE-05' },
  { key: 'results', label: 'Resultados', code: 'Fin' },
];

const REQUEST_KEYS = [
  'roomsData',
  'demandData',
  'circuitsData',
  'feederData',
  'groundingData',
] as const;

export default function CalculatorPage() {
  const [step, setStep] = useState(0);
  const [roomsResult, setRoomsResult] = useState<RoomsResponse | null>(null);
  const [demandResult, setDemandResult] = useState<DemandResponse | null>(null);
  const [circuitsResult, setCircuitsResult] = useState<CircuitsResponse | null>(null);
  const [feederResult, setFeederResult] = useState<FeederResponse | null>(null);
  const [groundingResult, setGroundingResult] = useState<GroundingResponse | null>(null);

  const [searchParams] = useSearchParams();
  const planId = searchParams.get('planId');
  const plan = useQuery({
    queryKey: ['plan-rooms', planId],
    queryFn: async () => planRooms((await plansApi.getResult(planId!)).spaces),
    enabled: !!planId,
    // Never replace the form while the user is filling it in
    staleTime: Infinity,
    gcTime: 0,
  });
  const [places, setPlaces] = useState<RoomPlaces>({});
  const [requests, setRequests] = useState<Partial<ReportSteps>>({});

  // Later steps are built on earlier ones, so recalculating a step discards them
  const completeStep = (done: number, request: Partial<ReportSteps>) => {
    const setters = [
      setRoomsResult,
      setDemandResult,
      setCircuitsResult,
      setFeederResult,
      setGroundingResult,
    ];
    setters.slice(done + 1).forEach((clear) => clear(null));
    const keep = REQUEST_KEYS.slice(0, done);
    setRequests((prev) => ({
      ...Object.fromEntries(keep.map((key) => [key, prev[key]])),
      ...request,
    }));
    goNext();
  };

  const voltage = roomsResult?.totales.voltage_v || 120;
  const phases = roomsResult?.totales.phases || 1;
  const totalVA = demandResult?.totales_diversificados.carga_total_diversificada_va || 0;
  const totalA = demandResult?.totales_diversificados.corriente_total_diversificada_a || 0;

  const completed = [
    !!roomsResult,
    !!demandResult,
    !!circuitsResult,
    !!feederResult,
    !!groundingResult,
    !!(roomsResult || demandResult || circuitsResult || feederResult || groundingResult),
  ];

  const progressPct = ((step + 1) / steps.length) * 100;

  const goNext = () => setStep((s) => Math.min(steps.length - 1, s + 1));

  return (
    <div className="space-y-6 motion-safe:animate-[fadeIn_200ms_ease-out]">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">
          Calculadora Eléctrica
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Flujo NEC 2023 — paso {step + 1} de {steps.length}: {steps[step].label}
        </p>
      </div>

      {/* Progress bar */}
      <div
        className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuenow={step + 1}
        aria-valuemin={1}
        aria-valuemax={steps.length}
        aria-label="Progreso del cálculo"
      >
        <div
          className="h-full rounded-full bg-primary transition-all duration-300 motion-reduce:transition-none"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      {/* Step tabs */}
      <nav
        className="flex gap-1 overflow-x-auto rounded-lg border border-border bg-muted/50 p-1"
        aria-label="Pasos de la calculadora"
      >
        {steps.map((s, i) => {
          const isActive = step === i;
          const isDone = completed[i] && i < step;
          return (
            <button
              key={s.key}
              type="button"
              onClick={() => setStep(i)}
              className={cn(
                'flex min-w-0 shrink-0 items-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors duration-150',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                isActive
                  ? 'bg-card text-primary shadow-sm'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <span
                className={cn(
                  'flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold',
                  isActive && 'bg-primary text-primary-foreground',
                  isDone && !isActive && 'bg-primary/15 text-primary',
                  !isActive && !isDone && 'bg-muted-foreground/15 text-muted-foreground',
                )}
              >
                {isDone ? <Check className="size-3" aria-hidden /> : i + 1}
              </span>
              <span className="hidden sm:inline">{s.code}</span>
              <span className="truncate">{s.label}</span>
            </button>
          );
        })}
      </nav>

      {step === 0 && planId && (
        <Alert variant={plan.isError ? 'destructive' : 'default'}>
          <AlertDescription>
            {plan.isError
              ? 'No se pudieron cargar los espacios del plano. Puedes escribirlos a mano.'
              : plan.data
                ? `${plan.data.surfaces.length} ambientes cargados del plano. Revisa sus áreas y agrega los consumos.`
                : 'Cargando los espacios del plano…'}
          </AlertDescription>
        </Alert>
      )}

      {/* Step content */}
      <div
        key={step}
        className="motion-safe:animate-[fadeIn_200ms_ease-out]"
      >
        {step === 0 && !plan.isLoading && (
          <RoomsForm
            initial={
              requests.roomsData ??
              (plan.data && { surfaces: plan.data.surfaces, consumptions: [] })
            }
            excluded={plan.data?.excluded}
            places={{ ...plan.data?.places, ...places }}
            onComplete={(data, request, onPlan) => {
              setPlaces(onPlan);
              setRoomsResult(data);
              completeStep(0, { roomsData: request });
            }}
          />
        )}
        {step === 1 && (
          <DemandForm
            roomsResult={roomsResult}
            onComplete={(data, request) => {
              setDemandResult(data);
              completeStep(1, { demandData: request });
            }}
          />
        )}
        {step === 2 && (
          <CircuitsForm
            roomsResult={roomsResult}
            demandResult={demandResult}
            onComplete={(data, request) => {
              setCircuitsResult(data);
              completeStep(2, { circuitsData: request });
            }}
          />
        )}
        {step === 3 && (
          <FeederForm
            demandResult={demandResult}
            circuitsResult={circuitsResult}
            places={places}
            voltage={voltage}
            phases={phases}
            onComplete={(data, request) => {
              setFeederResult(data);
              completeStep(3, { feederData: request });
            }}
          />
        )}
        {step === 4 && (
          <GroundingForm
            feederResult={feederResult}
            voltage={voltage}
            phases={phases}
            totalVA={totalVA}
            totalA={totalA}
            onComplete={(data, request) => {
              setGroundingResult(data);
              completeStep(4, { groundingData: request });
            }}
          />
        )}
        {step === 5 && (
          <ResultsView
            rooms={roomsResult}
            demand={demandResult}
            circuits={circuitsResult}
            feeder={feederResult}
            grounding={groundingResult}
            requests={requests}
          />
        )}
      </div>

      {/* Navigation */}
      <div className="flex justify-between gap-3 border-t border-border pt-4">
        <Button
          type="button"
          variant="outline"
          onClick={() => setStep(Math.max(0, step - 1))}
          disabled={step === 0}
        >
          <ChevronLeft className="size-4" />
          Anterior
        </Button>
        <Button
          type="button"
          onClick={() => setStep(Math.min(steps.length - 1, step + 1))}
          disabled={step === steps.length - 1}
        >
          Siguiente
          <ChevronRight className="size-4" />
        </Button>
      </div>
    </div>
  );
}
