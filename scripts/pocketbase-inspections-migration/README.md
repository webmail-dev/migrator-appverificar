# PocketBase inspections migration

Herramienta independiente para migrar inspecciones entre dos instancias PocketBase mediante API REST. No usa SQLite, no copia `pb_data`, no modifica el origen y no borra registros del destino.

La herramienta conserva el flujo historico de `inspections` y ahora agrega capacidades incrementales de migrador generico: descubrimiento dinamico de colecciones, artefactos de esquema por coleccion, grafo de dependencias, seleccion multiple desde el panel y exportacion/copia de esquemas.

## Requisitos

- Node.js LTS. El proyecto local tiene Node 18; la herramienta usa APIs estándar (`fetch`, `FormData`, `Blob`) compatibles. Node 22 también funciona.
- Credenciales administrativas o token de cada instancia.
- Acceso HTTPS a:
  - `https://db.buckapi.online:8095`
  - `https://db.appverificar.online`

## Instalacion

```bash
cd scripts/pocketbase-inspections-migration
npm install
```

## Variables de entorno

Copia `.env.example` como referencia y define las variables en un `.env` local no versionado o en el entorno de la terminal. No guardes tokens ni contraseñas en Git.

La herramienta acepta `PB_*_AUTH_TOKEN` o credenciales `PB_*_SUPERUSER_EMAIL` / `PB_*_SUPERUSER_PASSWORD`. Para compatibilidad con configuraciones existentes tambien acepta `PB_*_ADMIN_EMAIL` y `PB_*_ADMIN_PASSWORD`.

## Comandos

```bash
npm run build
node dist/src/index.js collections:discover
PB_COLLECTIONS=inspections,images,secuencias node dist/src/index.js schema:generate-selected
npm run migration:inspect
npm run migration:dry-run
npm run migration:execute
npm run migration:resume
npm run migration:verify
```

`inspect` valida conectividad, autenticacion, colecciones, respaldo logico y esquemas. `dry-run` agrega analisis de relaciones, archivos, duplicados y bloqueos sin crear ni modificar registros. `execute` se niega a correr si no existe un dry-run exitoso y reciente con el mismo hash de IDs y esquemas.

`collections:discover` consulta todas las colecciones del origen, excluye colecciones internas de PocketBase y genera:

- `collections.json`
- `dependency-graph.json`
- `manifest.json`
- `schemas/<coleccion>.schema.json`
- `migrations/<coleccion>.js`
- `reports/<coleccion>-schema-report.json`

`schema:generate-selected` usa `PB_COLLECTIONS` para generar esquemas individuales solo de las colecciones seleccionadas. Los formatos disponibles por coleccion son:

- JSON completo de coleccion.
- Payload para API administrativa.
- JSON simplificado para revision.
- Migracion JavaScript de PocketBase.

Las migraciones JavaScript generadas para destino usan reglas API `null` por defecto para evitar publicar colecciones accidentalmente. El JSON de revision conserva las reglas reales del origen para auditoria.

## Panel web

```bash
npm run panel:dev
```

El panel expone acciones estructuradas, no comandos arbitrarios. Endpoints internos relevantes:

- `GET /api/summary`
- `GET /api/collections`
- `GET /api/schema?collection=<nombre>`
- `POST /api/run`

La UI incluye una seccion **Colecciones** con busqueda, filtros por tipo/archivos/relaciones, seleccion multiple, acciones de ver/copiar esquema y un stepper con el flujo recomendado. Para acciones de escritura hacia produccion se exige confirmacion exacta `MIGRAR A PRODUCCION`.

## Despliegue con Dokploy

La herramienta puede desplegarse como panel administrativo Docker.

Archivos:

- `Dockerfile`
- `docker-compose.dokploy.yml`
- `.env.dokploy.example`
- `DOKPLOY.md`

Resumen:

```bash
cd scripts/pocketbase-inspections-migration
docker compose -f docker-compose.dokploy.yml up --build
```

En Dokploy usa `scripts/pocketbase-inspections-migration` como build context y puerto interno `5177`. El healthcheck HTTP es `/api/healthz`.

El panel puede ejecutar migraciones, por lo que debe publicarse solo detras de autenticacion, VPN, allowlist o controles equivalentes.

## Reportes

Cada ejecucion escribe en:

```text
migration-output/YYYY-MM-DD_HH-mm-ss/
```

Archivos principales:

- `source-records.json`: respaldo logico completo del origen con hashes por registro.
- `source-schema.json` y `destination-schema.json`: esquemas originales consultados por API.
- `field-mapping.json`: estrategia por campo.
- `files-manifest.json`: archivos detectados/verificados.
- `relations.json`: relaciones resueltas y pendientes.
- `migration-state.json`: estado reanudable.
- `migration-report.json` y `migration-report.md`: resumen final.
- `rollback-manifest.json`: IDs creados por esta ejecucion para una reversión manual.

Las ejecuciones genericas agregan subdirectorios:

```text
schemas/
migrations/
reports/
records/
id-maps/
logs/
files/
```

`id-maps/<coleccion>.json` mantiene el mapa `sourceRecordId -> destinationRecordId` para reanudacion, auditoria y resolucion de relaciones.

## Colecciones reales detectadas

El descubrimiento dinamico ejecutado el 2026-07-17 detecto 7 colecciones de origen:

- `inspections`: 141 registros, 117 campos, 1 campo `file` (`qrImage`) sin uso en la inspeccion previa, 1 campo `json` llamado `images`.
- `images`: 276 registros, 1 campo `file` (`image`, max 50242880 bytes).
- `secuencias`: 3 registros, campos `ultimo_numero`, `tipo_inspeccion`, `prefijo`.
- `files`: 0 registros, contiene archivo.
- `firmas`: 0 registros, contiene archivo.
- `inspections_busetas`: 0 registros.
- `users`: 1 registro, coleccion auth de negocio; no es una coleccion interna `_superusers`.

No se detectaron campos `relation` declarados en el esquema real. La vinculacion `inspections -> images` parece estar modelada como IDs dentro del campo JSON `inspections.images`, por lo que debe tratarse como relacion logica durante una fase posterior.

## Interpretacion de conflictos

- `already-migrated-identical`: existe el mismo ID y los campos compatibles coinciden.
- `already-exists-different`: existe el mismo ID pero los datos comparables difieren; no se sobrescribe.
- `blocked`: falta una relacion, archivo requerido inaccesible o hay incompatibilidad.
- `conflict`: existe una condicion que requiere decision manual.
- `manual-review`: campo no mapeado automaticamente.

## Reversion manual

La herramienta no ejecuta rollback automatico. Revisa `rollback-manifest.json`, que contiene solo IDs creados por esta ejecucion. Si necesitas revertir, elimina manualmente en el destino unicamente esos IDs y nunca registros preexistentes.

## Seguridad operacional

- El origen solo se lee por API REST.
- No se desactivan reglas de seguridad.
- No se eliminan ni truncan colecciones.
- Los secretos se sanitizan en logs.
- Los respaldos, temporales, `.env`, `dist` y `node_modules` estan ignorados por Git.
- Las colecciones internas `_superusers`, `_authOrigins`, `_externalAuths`, `_mfas`, `_otps` y cualquier coleccion marcada como `system` se excluyen por defecto.
- Las colecciones internas de PocketBase se excluyen porque contienen datos de autenticacion y metadatos del sistema que no deben copiarse como colecciones de negocio.
