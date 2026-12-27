# Integración continua y publicación

## En cada cambio de `main` o `develop` (`ci.yml`)

| Trabajo | Qué comprueba |
|---|---|
| Backend Test | Estilo, pruebas unitarias con cobertura mínima de 60 %, pruebas E2E con PostgreSQL y compilación |
| Frontend Test | Estilo, pruebas y compilación |
| Plan Service Test | Estilo, tipos, pruebas e imagen de Docker |
| Whole Application | Levanta la configuración de producción, recorre la aplicación en un navegador, y hace y restaura un respaldo |
| Security Check | Paquetes con problemas de seguridad conocidos |

La base de pruebas se crea con las mismas migraciones que producción y se compara con las entidades.

## Publicar (`publish.yml`)

Solo a mano, desde `main`. Construye las imágenes y las deja en el registro del repositorio; no toca ningún servidor. Los pasos del servidor están en [PRODUCCION.md](PRODUCCION.md).

## Las mismas comprobaciones en tu equipo

```bash
cd backend && npm run setup:test-db-complete && npm run test:unit:coverage && npm run test:e2e
cd frontend && npm run lint && npm run test && npm run build
cd plan-service && ruff check app/ tests/ && mypy app/ --ignore-missing-imports && pytest tests/
```

El recorrido en navegador, con la aplicación ya encendida:

```bash
cd frontend && E2E_BASE_URL=http://localhost:4200 npx playwright test whole-flow
```
