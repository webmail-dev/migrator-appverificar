# PocketBase inspections migration

Herramienta independiente para migrar inspecciones entre dos instancias PocketBase mediante API REST. No usa SQLite, no copia `pb_data`, no modifica el origen y no borra registros del destino.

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
npm run migration:inspect
npm run migration:dry-run
npm run migration:execute
npm run migration:resume
npm run migration:verify
```

`inspect` valida conectividad, autenticacion, colecciones, respaldo logico y esquemas. `dry-run` agrega analisis de relaciones, archivos, duplicados y bloqueos sin crear ni modificar registros. `execute` se niega a correr si no existe un dry-run exitoso y reciente con el mismo hash de IDs y esquemas.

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
