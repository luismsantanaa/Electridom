# 🚀 Calculadora Eléctrica RD - Electridom

Sistema completo para calcular la instalación eléctrica de cualquier vivienda con el NEC 2023, con reconocimiento automático de espacios desde planos PDF/DXF/imagen.

## 📊 Estado del Proyecto

**Funciona completo para viviendas; falta la validación de un ingeniero electricista - Diciembre 2026**

### Arquitectura Actual

```
CalculadoraElectricaRD/
├── backend/                    # NestJS 11 + TypeScript + PostgreSQL
├── frontend/                   # React 19 + Vite + TypeScript
├── plan-service/               # Python 3.12 + FastAPI (reconocimiento de planos)
├── shared/                     # Código compartido (types, utils, configs)
├── infrastructure/             # Infraestructura y scripts
│   ├── docker/                 # Docker Compose y configuración
│   └── scripts/                # Scripts de desarrollo
└── docs/                       # Documentación
```

### Componentes Principales

- ✅ **Backend NestJS**: Motor de cálculos eléctricos, API RESTful, autenticación JWT
- ✅ **Frontend React 19**: Interfaz moderna con Vite, visualización interactiva
- ✅ **Plan Service Python**: Reconocimiento automático de espacios desde planos PDF/DXF
- ✅ **Base de Datos**: PostgreSQL 16 + PostGIS (migrado desde MariaDB)
- ✅ **Procesamiento Asíncrono**: Celery + Redis
- ✅ **Almacenamiento**: MinIO (S3-compatible)
- ✅ **AI/ML**: OpenAI Vision API como fallback para planos complejos

## 🎯 Funcionalidades

### Cálculo eléctrico (NEC 2023)

- Un solo motor para cualquier casa o apartamento, con servicio de 120, 120/240 o 120/208 V
- Demanda, circuitos, breakers, conductores, caída de tensión, GFCI/AFCI, puesta a tierra y balance de fases
- Cada valor indica su artículo; un administrador o ingeniero puede cambiarlo
- Diagrama unifilar y reportes en PDF y Excel, siempre con los mismos datos
- Proyectos privados con versiones que se reabren y se comparan
- Ideas de una IA para agrupar circuitos (opcional), revisadas por el motor

### Planos

- DXF, PDF y fotos (PNG, JPG, WEBP, TIFF): encuentra espacios, medidas, puertas y ventanas
- Se corrigen, unen y dividen espacios, y se enderezan fotos
- Modelo 3D con ventanas, puertas y escaleras
- Los espacios pasan a la Calculadora con un clic

## 🐳 Despliegue con Docker

### Prerrequisitos

- Docker Desktop
- Docker Compose v2

### Instalación Rápida

```bash
# Clonar repositorio
git clone <repository-url>
cd CalculadoraElectricaRD

# Levantar todos los servicios (solo para desarrollo: sus claves son públicas)
docker compose -f infrastructure/docker/docker-compose.yml up -d

# Ver logs
docker compose -f infrastructure/docker/docker-compose.yml logs -f
```

### URLs de Acceso

- **Aplicación:** http://localhost:8082 (con Docker) o http://localhost:4200 (en desarrollo)
- **Backend API:** http://localhost:3000
- **API Docs (Swagger):** http://localhost:3000/api/docs
- **Plan Service:** http://localhost:8000
- **Plan Service Docs:** http://localhost:8000/docs
- **MinIO Console:** http://localhost:9001
- **PostgreSQL Adminer:** http://localhost:8081
- **Prometheus:** http://localhost:9090
- **Grafana:** http://localhost:3002

### Servicios Docker

- PostgreSQL 16 + PostGIS (puerto 5432)
- Redis (puerto 6379)
- MinIO (puertos 9000, 9001)
- Plan Service (puerto 8000)
- Celery Worker
- Backend NestJS (puerto 3000)
- Frontend React (puerto 8082)

## 🛠️ Desarrollo Local

### Backend (NestJS)

```bash
cd backend

# Instalar dependencias
npm install

# Configurar variables de entorno
cp env.example .env

# Iniciar en desarrollo (aplica las migraciones al arrancar)
npm run start:dev

# Tests
npm run test:unit
npm run test:e2e
```

Quien se registra es `cliente`. Para nombrar un administrador o ingeniero, que pueden cambiar las reglas:

```bash
npm run user:role -- persona@ejemplo.do admin
```

### Frontend (React 19 + Vite)

```bash
cd frontend

# Instalar dependencias
npm install

# Iniciar servidor de desarrollo (puerto 4200)
npm run dev

# Build producción
npm run build

# Tests
npm run test

# Linting
npm run lint
```

### Plan Service (Python FastAPI)

```bash
cd plan-service

# Crear entorno virtual
python -m venv .venv
source .venv/bin/activate  # Linux/Mac
# o: .venv\Scripts\activate  # Windows

# Instalar dependencias
pip install -r requirements/dev.txt

# Configurar variables de entorno
cp .env.example .env

# Ejecutar migraciones
alembic upgrade head

# Iniciar en desarrollo
uvicorn app.main:app --reload --port 8000

# Tests
pytest tests/ --cov=app

# Linting
ruff check app/ tests/
```

## 🔧 Configuración

### Variables de Entorno

#### Backend (.env)

```env
# Database
DATABASE_HOST=localhost
DATABASE_PORT=5432
DATABASE_USERNAME=electridom
DATABASE_PASSWORD=electridom
DATABASE_NAME=electridom

# JWT
JWT_SECRET=your-secret-key
JWT_EXPIRES_IN=900s

# OpenAI
OPENAI_API_KEY=your-openai-api-key
OPENAI_MODEL=gpt-4o-mini

# Plan Service
PLAN_SERVICE_URL=http://localhost:8000
PLAN_SERVICE_KEY=la-misma-que-en-plan-service   # opcional en desarrollo
AI_DAILY_LIMIT=10

# Application
NODE_ENV=development
PORT=3000
CORS_ORIGIN=http://localhost:4200
```

#### Plan Service (.env)

```env
# Database
DATABASE_URL=postgresql+asyncpg://electridom:electridom@localhost:5432/electridom_plans

# Redis (Celery broker)
REDIS_URL=redis://localhost:6379/0

# MinIO
MINIO_ENDPOINT=localhost:9000
MINIO_ACCESS_KEY=electridom
MINIO_SECRET_KEY=electridom123

# OpenAI (opcional: lee medidas de fotos, con permiso del usuario)
OPENAI_API_KEY=your-openai-api-key
VISION_DAILY_BUDGET_USD=1.0
```

## 📚 Documentación

- [Estado del Proyecto](ESTADO_PROYECTO.md) - Estado detallado y métricas
- [Plan de Migración V2](docs/plan_ejecucion_migracion_v2.md) - Plan completo de migración
- [Configuración](docs/CONFIGURATION.md) - Guías de configuración
- [Testing](docs/TESTING.md) - Guías de testing
- [CI/CD](docs/CI_CD_PIPELINE.md) - Pipeline de integración continua
- [Publicar](docs/PRODUCCION.md) - Servidor, respaldos y actualizaciones
- [Manual de Usuario](docs/MANUAL_USUARIO.md) - Guía de usuario
- [API Documentation](http://localhost:3000/api/docs) - Swagger UI

## 🧪 Testing

### Backend

```bash
cd backend

# Tests unitarios
npm run test:unit

# Tests E2E (requiere PostgreSQL corriendo)
npm run setup:test-db-complete
npm run test:e2e

# Coverage
npm run test:unit:coverage
```

### Plan Service

```bash
cd plan-service

# Tests con coverage
pytest tests/ --cov=app --cov-report=term-missing

# Linting
ruff check app/ tests/

# Type checking (opcional)
mypy app/ --ignore-missing-imports
```

### Frontend

```bash
cd frontend

# Tests
npm run test

# Coverage
npm run test:coverage

# Linting
npm run lint
```

## 📊 Monitoreo

- **Tablero (Grafana):** http://localhost:3002
- **Prometheus:** http://localhost:9090
- **Salud:** http://localhost:3000/api/health y http://localhost:8000/health

## 🚢 Publicar

Servidor, claves, respaldos, restauración y actualizaciones: [docs/PRODUCCION.md](docs/PRODUCCION.md).

## 🔒 Seguridad

- Toda ruta pide sesión, salvo registro, entrada y salud
- Proyectos y planos por usuario; el servicio de planos solo atiende al backend
- Sesiones con token de un solo uso; contraseñas con Argon2id
- En producción, el servidor no arranca con claves de ejemplo

## 📈 Pendiente

- [ ] Validación de los valores y resultados por un ingeniero electricista
- [ ] Pruebas de uso con técnicos
- [ ] Medir la precisión de lectura con planos de viviendas distintas

## 🤝 Contribución

1. Fork el proyecto
2. Crear rama feature (`git checkout -b feature/AmazingFeature`)
3. Commit cambios (`git commit -m 'Add AmazingFeature'`)
4. Push a la rama (`git push origin feature/AmazingFeature`)
5. Abrir Pull Request

## 📄 Licencia

Este proyecto está bajo la Licencia MIT. Ver el archivo `LICENSE` para más detalles.

## 🆘 Soporte

Para soporte técnico o preguntas:

- Crear un issue en GitHub
- Revisar la documentación en `/docs`
- Verificar el estado del proyecto en `ESTADO_PROYECTO.md`

