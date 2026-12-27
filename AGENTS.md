# AGENTS.md - Calculadora Eléctrica RD

## MCP Tools - Uso Obligatorio

**IMPORTANTE**: Usa los siguientes MCP tools según su funcionalidad cuando sea necesario:

- **codegraph**: Para explorar y entender la estructura del código, dependencias, y relaciones entre archivos. Úsalo antes de hacer cambios significativos.
- **context7**: Para obtener documentación actualizada sobre librerías y frameworks (React, NestJS, FastAPI, etc.). Úsalo cuando necesites verificar APIs o patrones.
- **engram**: Para guardar y recuperar contexto del proyecto, decisiones arquitectónicas, y estado actual. Úsalo para mantener memoria entre sesiones.
- **playwright**: Para testing E2E del frontend React. Úsalo cuando necesites verificar flujos de usuario completos.

## Estructura del Monorepo

```
CalculadoraElectricaRD/
├── backend/                    # NestJS 11 + TypeScript + PostgreSQL
├── frontend/                   # React 19 + Vite + TypeScript
├── plan-service/               # Python 3.12 + FastAPI
├── shared/                     # Código compartido (types, utils, configs)
├── scripts/                    # Init DB Docker (init-multiple-databases.sh)
├── infrastructure/             # Infraestructura y scripts
│   ├── docker/                 # Docker Compose y configuración
│   └── scripts/                # Scripts de desarrollo (start/stop-dev)
└── docs/                       # Documentación
```

## Comandos de Desarrollo

### Backend (NestJS)

```bash
cd backend
npm install
npm run migration:run    # Ejecutar migraciones PostgreSQL
npm run start:dev       # Servidor desarrollo (puerto 3000)
npm run test:unit       # Tests unitarios
npm run test:e2e        # Tests E2E (requiere DB)
```

### Frontend (React 19 + Vite)

```bash
cd frontend
npm install
npm run dev              # Servidor desarrollo (puerto 4200, proxy a :3000)
npm run build            # Build producción
npm run lint             # Linting
npm run test             # Tests Vitest
```

### Plan Service (Python FastAPI)

```bash
cd plan-service
pip install -r requirements/dev.txt
uvicorn app.main:app --reload --port 8000
pytest tests/ --cov=app
ruff check app/ tests/
```

## Docker Compose

### Servicios Principales

- **PostgreSQL 16 + PostGIS**: Puerto 5432
- **Redis**: Puerto 6379 (Celery broker)
- **MinIO**: Puerto 9000 (API), 9001 (Console)
- **Plan Service**: Puerto 8000
- **Celery Worker**: Procesamiento asíncrono

### Comandos Útiles

```bash
docker compose -f infrastructure/docker/docker-compose.yml up -d    # Iniciar todos los servicios
docker compose -f infrastructure/docker/docker-compose.yml logs -f  # Ver logs
docker compose -f infrastructure/docker/docker-compose.yml down -v  # Detener y remover volúmenes
```

### Scripts de Desarrollo

```powershell
.\infrastructure\scripts\start-dev.ps1    # Iniciar backend, frontend y plan-service
.\infrastructure\scripts\stop-dev.ps1     # Detener todos los servicios
```

## URLs de Desarrollo

- **Frontend React**: http://localhost:4200
- **Backend API**: http://localhost:3000
- **API Docs**: http://localhost:3000/api/docs
- **Plan Service**: http://localhost:8000
- **Plan Service Docs**: http://localhost:8000/docs
- **MinIO Console**: http://localhost:9001
- **Adminer (PostgreSQL)**: http://localhost:8081
- **Prometheus**: http://localhost:9090

## Variables de Entorno Críticas

### Backend (.env)

```env
DATABASE_HOST=localhost
DATABASE_PORT=5432
DATABASE_USERNAME=electridom
DATABASE_PASSWORD=electridom
DATABASE_NAME=electridom
JWT_SECRET=your-secret-key
OPENAI_API_KEY=your-openai-key
PLAN_SERVICE_URL=http://localhost:8000
```

### Plan Service (plan-service/.env)

```env
DATABASE_URL=postgresql+asyncpg://electridom:electridom@localhost:5432/electridom_plans
REDIS_URL=redis://localhost:6379/0
MINIO_ENDPOINT=localhost:9000
MINIO_ACCESS_KEY=electridom
MINIO_SECRET_KEY=electridom123
```

## Estado Actual del Proyecto (Diciembre 2026)

El detalle, las cifras y los pendientes están en `ESTADO_PROYECTO.md`. Lo que hay que saber antes de cambiar código:

- **Un solo motor de cálculo**: `backend/src/modules/dwelling/engine/`. Los valores del NEC 2023 están únicamente en `nec-2023.ts`, cada uno con su artículo. Si cambia el resultado de una misma entrada, sube `ENGINE_VERSION`.
- **Debe servir para cualquier vivienda**, no solo para la de ejemplo.
- **Las versiones guardadas no se recalculan.** Las del motor anterior no tienen `input` ni `result`.
- **Base de datos**: solo migraciones (`backend/src/database/migrations`), que se aplican al iniciar el backend. No hay seeds que cargar.
- **Precios de materiales**: solo los publicados, con fecha y fuente. Si no hay precio, se muestra «Sin precio»; nunca se inventa.
- **El repositorio es público**: no guardar planos ni datos de viviendas reales (`escenarios/` está ignorado).

**Pendiente:**
- Validación de un ingeniero electricista
- Pruebas de usabilidad con usuarios reales (no-code)
- El límite de intentos de inicio de sesión no actúa (`@Throttle` usa segundos y la librería espera milisegundos)
- [OPCIONAL/FUTURO] Entrenar modelo YOLOv8 con dataset etiquetado (solo si se procesan muchas imágenes escaneadas de baja calidad)

### Formatos de plano

| Formato | Lectura |
|---------|---------|
| PDF | Vectorial, raster o mixto |
| DXF | ezdxf + Shapely |
| DWG | Se debe convertir antes |
| PNG, JPG, JPEG, WEBP, TIFF | OpenCV, con lectura de cotas por IA opcional |

## Testing Strategy

### Backend

```bash
# Tests unitarios (rápidos, sin DB)
npm run test:unit

# Tests E2E (requiere PostgreSQL corriendo)
npm run setup:test-db-complete
npm run test:e2e

# Coverage (mínimos en jest.config.js)
npm run test:unit:coverage
```

### Plan Service

```bash
# Tests con coverage
pytest tests/ --cov=app --cov-report=term-missing

# Linting
ruff check app/ tests/

# Type checking (opcional, strict mode)
mypy app/ --ignore-missing-imports
```

### Frontend

```bash
# Linting
npm run lint

# Build verification
npm run build

# Tests (Vitest)
npm run test

# Tests con coverage
npm run test:coverage
```

## Convenciones de Código

### Backend (NestJS)

- Usar DTOs con class-validator para validación
- Services para lógica de negocio, Controllers para HTTP
- TypeORM entities con decoradores
- JWT firmado con `JWT_SECRET`; toda ruta exige sesión salvo las marcadas con `@Public()`

### Frontend (React)

- Functional components con hooks
- TypeScript estricto
- Tailwind CSS para estilos
- Zustand para state management global
- React Query para server state
- Proxy config para API calls en desarrollo

### Plan Service (Python)

- FastAPI con Pydantic v2 para schemas
- SQLAlchemy async para DB
- Celery para tareas asíncronas
- Type hints obligatorios (mypy strict)

## CI/CD Pipeline

El pipeline corre en GitHub Actions para branches `main` y `develop`:

1. **Backend Test**: Lint, unitarias con cobertura, E2E y build (Node.js 22.x, 24.x)
2. **Frontend Test**: Lint, tests y build (Node.js 22.x, 24.x)
3. **Plan Service Test**: Lint, tipos, tests e imagen Docker (Python 3.12)
4. **Whole Application**: levanta producción, la recorre en un navegador y prueba el respaldo
5. **Security Check**: dependencias con fallos conocidos

La publicación de imágenes (`publish.yml`) es manual.

## Flujo Git: ramas, merge y limpieza

**Al terminar un feature o tarea**, el agente debe cerrar el ciclo de ramas (no dejar ramas locales huérfanas):

1. **Commit** solo cuando el usuario lo pida (ver reglas de commit del usuario).
2. Si el trabajo está en una **rama feature** (no en `main`):
   - Asegurar que `main` está actualizado: `git checkout main` → `git pull` (si hay remote).
   - **Merge** de la feature a `main`: `git merge --no-ff <feature-branch>` (o fast-forward si el usuario prefiere).
   - Resolver conflictos si aparecen; no abortar el merge sin avisar.
3. **Eliminar** la rama local ya mergeada: `git branch -d <feature-branch>`.
4. Si la rama existía en remote y el usuario pidió limpiar remote: `git push origin --delete <feature-branch>` (solo con permiso explícito).
5. Si el trabajo ya se hizo **directamente en `main`**, no hay merge ni borrado de ramas; solo el commit.

**No hacer** sin petición explícita del usuario: `push`, `push --force`, borrar ramas remotas, ni rebase interactivo.

Ver también: `.cursor/rules/git-branch-lifecycle.mdc`.

## Notas Importantes

- El proyecto completó la migración V2 en Julio 2026
- Frontend migrado de Angular 20 a React 19
- Base de datos migrada de MariaDB a PostgreSQL 16
- Plan Service es el microservicio Python para procesamiento de planos PDF/DXF
- Usar `engram` para guardar decisiones arquitectónicas importantes
- Consultar `context7` antes de usar APIs de librerías para verificar sintaxis actual
- Usar `codegraph` para entender dependencias antes de refactorizar
- Usar `playwright` para testing E2E del frontend cuando sea necesario
- Preferir IronBee DevTools (browser) para verificación UI en lugar de Playwright MCP genérico cuando esté habilitado

## Documentación Adicional

- `ESTADO_PROYECTO.md`: Estado detallado del proyecto
- `docs/plan_ejecucion_migracion_v2.md`: Plan de migración V2 (completado)
- `docs/db_migration_audit.md`: Auditoría de migración DB
- `UserHistories/`: Historias de usuario y especificaciones
