# Plan incremental de migrador generico

Fecha: 2026-07-17

## Diagnostico breve

- La herramienta actual es segura y funcional, pero la ruta CLI principal todavia resuelve una unica coleccion candidata de inspecciones cuando no se define `PB_SOURCE_COLLECTION`.
- El panel ejecuta scripts existentes por nombre y no expone acciones por coleccion.
- `schema-generator.ts` genera una migracion unica orientada a `inspections` y dependencias directas.
- La inspeccion real mas reciente detecto `inspections` con 141 registros. Su esquema no tiene campos `relation`, tiene un campo `file` opcional `qrImage` sin uso en los registros inspeccionados y un campo `json` llamado `images` con IDs de imagen.
- La consulta manual posterior al origen fallo por `fetch failed`; por eso las nuevas capacidades deben quedar disponibles para una siguiente inspeccion real sin asumir `images` ni `sequences`.

## Estrategia

1. Agregar descubrimiento dinamico de colecciones migrables excluyendo colecciones internas de PocketBase.
2. Generar artefactos por coleccion bajo `schemas/`, `migrations/`, `reports/`, `records/`, `id-maps/` y un `manifest.json`.
3. Calcular grafo de dependencias desde campos `relation`, detectar ciclos y ordenar esquemas/datos.
4. Mantener los comandos actuales de `inspections` intactos y agregar comandos genericos para seleccion por `PB_COLLECTIONS`.
5. Exponer endpoints del panel con argumentos estructurados, validando nombres de coleccion y sin comandos arbitrarios.
6. Mejorar la UI con seccion de colecciones, siguiente paso recomendado, stepper, acciones por coleccion y modal de esquema.

## Limites de esta iteracion

- No se escribira en produccion.
- No se aplicaran cambios destructivos de esquema.
- La migracion real existente se conserva para `inspections`; la ejecucion multi-coleccion se implementa como planificacion, dry-run, artefactos y comandos por coleccion para reutilizar la logica actual.
- La copia real de archivos sigue usando `FileMigrator`; se generaliza el descubrimiento por coleccion y el manifest de archivos.
