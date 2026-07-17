# Historial tecnico de migracion PocketBase

## Objetivo

Migrar de forma controlada los registros de inspecciones desde una instancia PocketBase antigua hacia una instancia PocketBase nueva, preservando la mayor cantidad posible de informacion: campos escalares, fechas, estados, JSON, selects, relaciones, IDs, archivos, fotografias, firmas y documentos adjuntos.

La migracion debe ser idempotente, validada, reanudable y segura para produccion. El origen nunca debe modificarse.

## Infraestructura

- PocketBase origen: `https://db.buckapi.online:8095`
- Version origen reportada por contexto operativo: `v0.19.0`
- PocketBase destino: `https://db.appverificar.online`
- Version destino reportada por contexto operativo: `v0.39.6`
- Directorio del migrador: `scripts/pocketbase-inspections-migration/`
- Directorio esperado para pruebas locales: `.local-pocketbase-test/`
- Binario local encontrado inicialmente: `pocketbase_0.39.7_linux_amd64/pocketbase`

## Estado actual

- Coleccion origen identificada: `inspections`
- Total real encontrado en origen: `141`
- Estado actual del destino remoto: solo se observo la coleccion `users`; no existe `inspections`.
- Migracion real: no ejecutada.
- Verificacion posterior de migracion: no ejecutada.
- Commits, push o deploy: no realizados.

## Hallazgos

- El endpoint `https://db.buckapi.online:8095/api/health` respondio HTTP 200, con TLS valido y sin redirecciones en la prueba con `curl`.
- El endpoint `https://db.appverificar.online/api/health` respondio HTTP 200 y sin redirecciones.
- `/api/health` no expuso version en la respuesta de las instancias.
- La implementacion inicial quedo bloqueada porque exigia resolver una coleccion destino antes de terminar `migration:inspect`.
- El destino remoto no tiene una coleccion de inspecciones visible con las credenciales usadas.

## Decisiones tecnicas

- La herramienta se implemento sin depender del SDK de PocketBase, usando API REST con `fetch`.
- Se aceptan tokens o credenciales administrativas/superuser por variables de entorno.
- Se sanitizan tokens y contrasenas en logs.
- Se generan respaldos y reportes locales bajo `migration-output/`, ignorado por Git.
- La ejecucion real requiere un dry-run exitoso y reciente con el mismo conjunto de IDs y el mismo hash de esquema.
- La ausencia de coleccion destino debe bloquear dry-run comparativo definitivo, escritura y migracion real, pero no debe impedir inspeccionar ni respaldar el origen.
- Las migraciones de esquema deben generarse para PocketBase v0.39.x y probarse primero en un `pb_data` local aislado.

## Restricciones de seguridad

- No modificar, eliminar ni actualizar registros del origen.
- No copiar SQLite ni `pb_data` entre versiones.
- No ejecutar migracion completa de los 141 registros en esta fase.
- No eliminar registros existentes del destino.
- No desactivar TLS.
- No almacenar secretos en codigo, logs, reportes ni historial.
- No hacer commit, push ni deploy sin autorizacion explicita.
- No hacer publicas las colecciones como sustituto de autenticacion administrativa.
- No usar el binario nuevo contra el `pb_data` antiguo.

## Archivos creados

- `.gitignore`
- `scripts/pocketbase-inspections-migration/.env.example`
- `scripts/pocketbase-inspections-migration/README.md`
- `scripts/pocketbase-inspections-migration/package.json`
- `scripts/pocketbase-inspections-migration/package-lock.json`
- `scripts/pocketbase-inspections-migration/tsconfig.json`
- `scripts/pocketbase-inspections-migration/src/*.ts`
- `scripts/pocketbase-inspections-migration/tests/*.test.ts`

## Validaciones ejecutadas

- `npm install` en `scripts/pocketbase-inspections-migration/`: correcto.
- `npm test`: correcto, 3 pruebas pasaron.
- `npm run migration:inspect`: autenticacion y health correctos, bloqueado por falta de coleccion destino.
- `npm run migration:dry-run`: bloqueado correctamente por falta de coleccion destino.

## Resultado del ultimo dry-run

Estado: fallido/bloqueado antes de escritura.

Motivo exacto:

```text
Destination collection not found: inspections. Candidates: none. Available destination collections: users. Set PB_DESTINATION_COLLECTION explicitly. Source count is 141.
```

## Bloqueos actuales

- Falta generar o desplegar el esquema de `inspections` en el destino.
- La inspeccion debe corregirse para respaldar completamente el origen aunque la coleccion destino no exista.
- El binario local encontrado parece ser `0.39.7`, pendiente de validacion; el objetivo solicitado es `0.39.6`.
- Aun no existen migraciones `pb_migrations/` generadas ni validadas localmente.
- Aun no se ha ejecutado migracion de muestra.

## Proximas acciones

1. Corregir `migration:inspect` para continuar sin coleccion destino.
2. Respaldar los 141 registros y el esquema completo del origen.
3. Detectar relaciones, archivos, indices, reglas y uso real de campos.
4. Generar propuesta de esquema destino y plan de migraciones.
5. Generar migraciones PocketBase v0.39.x.
6. Validar version del binario local.
7. Crear entorno local aislado y aplicar migraciones.
8. Elegir maximo 3 registros representativos.
9. Ejecutar y verificar migracion de muestra local.
10. Documentar pasos exactos para aplicar migraciones al destino remoto sin desplegar automaticamente.

## Comandos utiles

```bash
cd scripts/pocketbase-inspections-migration
npm install
npm test
npm run migration:history
npm run migration:inspect
npm run migration:backup-source
npm run migration:schema:generate
npm run migration:schema:validate
npm run pb:local:init
npm run pb:local:migrate
npm run pb:local:start
npm run pb:local:verify
npm run migration:test-sample
npm run migration:test-sample:verify
npm run migration:test-sample:cleanup
npm run migration:dry-run
npm run migration:execute
npm run migration:verify
npm run migration:resume
```

## Riesgos conocidos

- Las relaciones de PocketBase pueden depender de IDs internos de coleccion; deben resolverse de forma determinista para v0.39.x.
- Las reglas API antiguas no deben copiarse ciegamente porque puede haber diferencias semanticas entre versiones.
- `created` y `updated` pueden no ser preservables mediante API REST normal.
- Los nombres internos de archivos pueden cambiar en destino.
- El binario local encontrado podria ser `v0.39.7`, no exactamente `v0.39.6`.
- La coleccion destino no existe; cualquier migracion real remota queda bloqueada hasta crear y verificar esquema.

## Registro cronologico

### 2026-07-17 10:20 -05

- Accion realizada: se creo este historial persistente con el estado confirmado de la tarea previa.
- Resultado: queda documentado que origen `inspections` tiene 141 registros y destino solo expone `users`.
- Archivos afectados: `CODEX_WORK_HISTORY.md`.
- Proximo paso: crear `scripts/pocketbase-inspections-migration/MIGRATION_STATUS.json` y corregir la inspeccion para no depender del esquema destino.
