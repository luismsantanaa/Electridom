# Configuración

Para un servidor real solo se llena `production.env`: ver [PRODUCCION.md](PRODUCCION.md). Esta página describe cada variable.

## Backend (`backend/.env`, a partir de `env.example`)

| Variable | Valor inicial | Para qué |
|---|---|---|
| `DATABASE_HOST`, `_PORT`, `_USERNAME`, `_PASSWORD`, `_NAME` | base local | PostgreSQL. Las migraciones se aplican al arrancar |
| `JWT_SECRET` | — | Firma las sesiones |
| `JWT_EXPIRES_IN` | `900s` | Duración del token de acceso |
| `REFRESH_SALT` | — | Protege los tokens de renovación guardados |
| `REFRESH_TTL` | `30d` | Duración de la sesión |
| `PLAN_SERVICE_URL` | `http://localhost:8000` | Servicio de planos |
| `PLAN_SERVICE_KEY` | clave de desarrollo | La misma en ambos servicios |
| `CORS_ORIGIN` | `*` | Dirección de la aplicación |
| `RATE_LIMIT_TTL`, `RATE_LIMIT_LIMIT` | `60`, `300` | Segundos y solicitudes permitidas por dirección. El inicio de sesión (5), el registro (3) y la renovación (10) tienen su propio límite cada 5 minutos |
| `TRUST_PROXY` | vacío | Proxies delante del backend. Sin él, todos los usuarios detrás de un proxy comparten el límite. Producción ya lo define |
| `METRICS_ENABLED`, `METRICS_TOKEN` | apagado | Métricas para Prometheus |
| `LOG_LEVEL` | `info` | Detalle del registro |

IA para las ideas de circuitos (opcional):

| Variable | Valor inicial | Para qué |
|---|---|---|
| `LLM_PROVIDER` | `ollama` | `ollama` (local) u `openai`. Si falta uno, se usa el otro |
| `OLLAMA_URL`, `OLLAMA_DEFAULT_MODEL` | `http://localhost:11434` | Modelo local |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | —, `gpt-4o-mini` | OpenAI, con costo |
| `AI_DAILY_LIMIT` | `10` | Consultas por usuario al día |

Con `NODE_ENV=production`, el backend no arranca si `JWT_SECRET`, `REFRESH_SALT` o `PLAN_SERVICE_KEY` faltan, son cortas o son de ejemplo; tampoco con la contraseña de base de datos de desarrollo ni `CORS_ORIGIN=*`.

## Servicio de planos (`plan-service/.env`)

| Variable | Para qué |
|---|---|
| `DATABASE_URL`, `REDIS_URL`, `CELERY_BROKER_URL`, `CELERY_RESULT_BACKEND` | Base de datos y cola |
| `MINIO_ENDPOINT`, `MINIO_ACCESS_KEY`, `MINIO_SECRET_KEY`, `MINIO_BUCKET` | Archivos de los planos |
| `PLAN_SERVICE_KEY` | La misma del backend; obligatoria con `APP_ENV=production` |
| `MAX_FILE_SIZE_MB` | Tamaño máximo de un plano (`60`) |
| `OPENAI_API_KEY`, `VISION_ENABLED` | Lectura de medidas en fotos, con permiso del usuario |
| `VISION_DAILY_BUDGET_USD`, `VISION_PLAN_BUDGET_USD` | Gasto máximo por día y por plano |

Las migraciones se aplican con `alembic upgrade head`; `start-dev.ps1` y Docker lo hacen solos.
