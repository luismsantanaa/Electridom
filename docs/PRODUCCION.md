# Publicar la aplicación

Archivos: [`docker-compose.prod.yml`](../infrastructure/docker/docker-compose.prod.yml),
[`production.env.example`](../infrastructure/docker/production.env.example) y
[`backup.sh`](../infrastructure/scripts/backup.sh).

## Qué necesita el servidor

- Linux con Docker y Docker Compose, 4 GB de memoria y 20 GB de disco como punto de partida.
- Un dominio y un proxy con HTTPS (Caddy, nginx o el del proveedor) que envíe a `127.0.0.1:8080`.
- Una carpeta para respaldos, copiada además a otro equipo.

Solo la aplicación queda accesible, y solo desde el propio servidor: el proxy la publica.
Las bases de datos, los archivos y el servicio de planos no se ven desde fuera.

## Primera vez

```bash
cd infrastructure/docker
cp production.env.example production.env   # no se guarda en git
openssl rand -hex 32                       # uno distinto para cada clave
docker compose --env-file production.env -f docker-compose.prod.yml build
docker compose --env-file production.env -f docker-compose.prod.yml up -d --wait
```

Las bases de datos se crean solas. Con una clave de ejemplo o vacía, el servidor no arranca y dice cuál es.

Quien se registra recibe el rol `cliente`. El primer administrador se nombra en el servidor, después de crear su cuenta:

```bash
docker compose --env-file production.env -f docker-compose.prod.yml exec api \
  node dist/database/set-user-role.js persona@empresa.do admin
```

Los roles `admin` e `ingeniero` pueden cambiar los valores de la norma.

## Actualizar

1. En GitHub: **Actions > Publish images > Run workflow**, desde `main`. El resumen dice qué poner en `IMAGE_PREFIX` y `VERSION`.
2. En el servidor, haz un respaldo y cambia la versión:

```bash
docker compose --env-file production.env -f docker-compose.prod.yml exec backup bash /scripts/backup.sh once
docker compose --env-file production.env -f docker-compose.prod.yml pull api frontend plan-service
docker compose --env-file production.env -f docker-compose.prod.yml up -d --wait
```

Para volver atrás, pon la `VERSION` anterior. Si la nueva cambió la base de datos, restaura también el respaldo.

Para exigir aprobación antes de publicar para producción: **Settings > Environments > production > Required reviewers**.

## Respaldos

Cada noche a las 2:00 se guardan las dos bases de datos y los archivos de los planos en `BACKUP_DIR`, por `BACKUP_DAYS` días.

Probar que uno sirve, sin tocar los datos reales:

```bash
docker compose --env-file production.env -f docker-compose.prod.yml exec backup \
  bash /scripts/backup.sh check 2026-12-26-020000
```

Restaurarlo (reemplaza los datos actuales):

```bash
C="docker compose --env-file production.env -f docker-compose.prod.yml"
B=2026-12-26-020000
$C exec backup bash /scripts/backup.sh once
$C stop frontend api plan-service worker
$C exec backup pg_restore --clean --if-exists --no-owner -d electridom /backups/$B/electridom.dump
$C exec backup pg_restore --clean --if-exists --no-owner -d electridom_plans /backups/$B/electridom_plans.dump
$C stop minio
$C run --rm --no-deps -v electridom-prod_minio_data:/restore --entrypoint bash backup \
  -c "tar -C /restore -xzf /backups/$B/files.tar.gz"
$C up -d --wait
```

## Vigilar

Grafana solo se ve desde el servidor. Desde tu equipo:

```bash
ssh -L 3002:127.0.0.1:3002 usuario@servidor
```

Abre http://localhost:3002, usuario `admin`, con la clave `GRAFANA_PASSWORD`. El tablero muestra servicios caídos, errores, tiempos de respuesta y planos fallidos.
Las alertas de [`alerts.yml`](../infrastructure/docker/alerts.yml) se ven en Prometheus; falta conectar por dónde avisar (correo, Telegram u otro).
