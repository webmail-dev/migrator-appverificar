# Despliegue en Dokploy

Esta configuracion despliega el panel administrativo del migrador como un servicio Docker. No ejecuta migraciones al arrancar; solo expone la interfaz y los endpoints internos del panel.

## Archivos

- `Dockerfile`: construye la app Node.js, compila TypeScript y arranca `panel-server.mjs`.
- `docker-compose.dokploy.yml`: servicio listo para Dokploy con volumenes persistentes.
- `.env.dokploy.example`: variables esperadas para configurar en Dokploy.
- `.dockerignore`: evita subir artefactos, temporales y secretos al build context.

## Configuracion recomendada en Dokploy

1. Crear una aplicacion tipo Docker Compose.
2. Usar como compose file:

```text
scripts/pocketbase-inspections-migration/docker-compose.dokploy.yml
```

3. Usar como build context:

```text
scripts/pocketbase-inspections-migration
```

4. Configurar el puerto interno:

```text
5177
```

5. Configurar healthcheck HTTP:

```text
/api/healthz
```

6. Cargar las variables de `.env.dokploy.example` desde el panel de variables de Dokploy.

## Variables minimas

```bash
PB_SOURCE_URL=https://db.buckapi.online:8095
PB_SOURCE_SUPERUSER_EMAIL=
PB_SOURCE_SUPERUSER_PASSWORD=
PB_SOURCE_AUTH_TOKEN=

PB_PRODUCTION_DESTINATION_URL=https://db.appverificar.online
PB_DESTINATION_URL=https://db.appverificar.online
PB_DESTINATION_SUPERUSER_EMAIL=
PB_DESTINATION_SUPERUSER_PASSWORD=
PB_DESTINATION_AUTH_TOKEN=

MIGRATION_LIMIT=5
```

Puedes usar tokens (`PB_SOURCE_AUTH_TOKEN`, `PB_DESTINATION_AUTH_TOKEN`) o credenciales superuser. No configures ambos salvo que sea intencional.

## Volumenes persistentes

El compose crea:

- `migration-output`: reportes, manifests, esquemas, logs y estados.
- `migration-tmp`: temporales de archivos.
- `local-pocketbase-test`: datos auxiliares si se usa PocketBase local desde el contenedor.

No borres `migration-output` si necesitas reanudar o auditar ejecuciones.

## Seguridad

Este panel puede disparar dry-runs y migraciones. Debe publicarse solo detras de controles de acceso.

Recomendado:

- Proteger el dominio con autenticacion de Dokploy, proxy, VPN o allowlist.
- No guardar credenciales en Git.
- Usar HTTPS.
- Mantener `MIGRATION_LIMIT=5` por defecto.
- Ejecutar primero dry-run.
- Para escritura a produccion, la UI exige `MIGRAR A PRODUCCION`.

## Comandos utiles dentro del contenedor

```bash
npm run migration:collections:discover
PB_COLLECTIONS=images,secuencias,inspections npm run migration:schema:generate-selected
npm run migration:dry-run
npm run migration:execute
```

## Notas operativas

- Las migraciones de archivos descargan el binario desde el origen y lo suben al destino.
- Los artefactos no se incluyen en la imagen; viven en el volumen.
- El contenedor escucha en `0.0.0.0:5177`.
- `/api/healthz` solo verifica que el panel esta vivo; `/api/summary` consulta tambien PocketBase.
