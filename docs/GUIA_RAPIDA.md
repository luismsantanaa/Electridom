# Guía rápida

## Usar la aplicación

1. Entra a http://localhost:4200 (desarrollo) o http://localhost:8082 (Docker) y crea tu cuenta.
2. En **Planos**, sube un DXF, PDF o foto y revisa los espacios. También puedes escribirlos a mano.
3. En **Calculadora**, agrega los equipos y pulsa **Calcular**.
4. **Guardar** crea el proyecto. Desde **Proyectos** lo reabres, comparas y descargas.

Detalles en el [manual de usuario](MANUAL_USUARIO.md).

## Iniciar en Windows

```powershell
docker compose -f infrastructure/docker/docker-compose.yml up -d postgres redis minio
```

```powershell
.\infrastructure\scripts\start-dev.ps1
```

El segundo comando actualiza las bases de datos y abre backend, planos, procesador y frontend.

## Detener

```powershell
.\infrastructure\scripts\stop-dev.ps1
```

## Si algo falla

| Problema | Revisa |
|---|---|
| La página no carga datos | http://localhost:3000/api/health |
| Un plano no termina | La ventana "Celery Worker" debe estar abierta |
| Puerto ocupado | `stop-dev.ps1` y vuelve a iniciar |

Para un servidor real: [Publicar la aplicación](PRODUCCION.md).
