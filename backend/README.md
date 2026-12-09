# Backend de EntreLibros

Servicio Node.js/TypeScript con Express, PostgreSQL/PostGIS y Socket.IO. Expone
autenticacion, perfiles, libros, Comunidad, Rincones, mapa, mensajeria, acuerdos,
notificaciones, reportes y metricas.

## Ejecutar

Desde la raiz:

```bash
npm run migrate
npm run dev:backend
```

El servidor escucha normalmente en `http://localhost:4000`. La configuracion se
carga con `dotenv`; no guardes `.env` ni credenciales en el repositorio.

La búsqueda bibliográfica tiene un límite de 8 segundos hasta terminar de leer
la respuesta de Open Library. La verificación bibliográfica y Nominatim tienen
un límite de 5 segundos por consulta. Ambos límites se pueden ajustar hasta
60 segundos con `OPEN_LIBRARY_TIMEOUT_MS` y `GEOCODING_TIMEOUT_MS`,
respectivamente. Los fallos inesperados se registran en el backend y las
respuestas HTTP y Socket.IO conservan claves públicas.

## Migraciones

Las publicaciones propias se borran con `DELETE /api/books/:id`. La
migración `006_deleted_listings.sql` conserva el registro para los acuerdos
históricos. Las publicaciones reservadas devuelven un conflicto hasta que se
resuelva el acuerdo.

`backend/migrations/001_schema_objects.sql` a
`004_foreign_keys.sql` forman el baseline final, solo de esquema. Se recorren
en este orden: objetos, defaults y constraints locales, índices y claves
foráneas. No contienen usuarios, bot ni datos de demostración. Tras ese corte,
las migraciones vuelven a ser append-only con un nuevo número; no se edita el
baseline ya aplicado.

El runner acepta por defecto `entrelibros`, `entrelibros_baseline`,
`entrelibros_dev`, `entrelibros_local`, `entrelibros_test` y
`entrelibros_e2e`. Para otro nombre explícito, configura
`ENTRELIBROS_MIGRATION_DATABASE_NAMES`. Una base con el ledger retirado
`001`–`037` se rechaza antes de DDL: no se actualiza en sitio. Conserva esa
base como rollback y crea una nueva para el baseline.

## Dataset local persistido

Después de migrar la base de desarrollo, ejecuta desde la raíz:

```bash
npm run seed:local
npm run seed:local:verify
npm run seed:local:cleanup
```

`seed:local` crea un recorrido reproducible con 13 perfiles humanos —incluido
`test@entrelibros.com`—, 30 libros, 39 publicaciones, 12 Rincones, historias,
relaciones sociales mutuas, una conversación entre cada par de perfiles,
mensajes, borradores, acuerdos, notificaciones y eventos de analítica. Es
idempotente: una segunda ejecución actualiza las mismas cuentas locales y no duplica
filas. `seed:local:cleanup` elimina únicamente esas cuentas; no ejecuta
`TRUNCATE` y conserva los libros bibliográficos compartidos.

Antes del dataset local, su wrapper prepara de forma idempotente la cuenta
operativa del bot. Los tests y el ciclo E2E hacen el mismo bootstrap justo
después de migrar; no es una migración ni forma parte del dataset removible.

Ambos comandos rechazan `entrelibros_test`, `entrelibros_e2e`, nombres de
producción y cualquier base que no esté en `ENTRELIBROS_LOCAL_DATABASE_NAMES`
(por defecto `entrelibros`, `entrelibros_baseline`, `entrelibros_dev` y
`entrelibros_local`).
La contraseña común de las cuentas sembradas es solo para desarrollo local y no
debe reutilizarse fuera de esa base.

## Rutas relevantes

- `GET /api/messages` y Socket.IO persisten mensajes antes de emitirlos.
- `GET|PUT|DELETE /api/messages/:conversationId/draft` permite recuperar,
  guardar y descartar el borrador privado del participante autenticado.
- `POST /api/messages/:conversationId/draft/send` valida y envia el borrador de
  forma idempotente; las propuestas de acuerdo se crean dentro de la misma
  transaccion que el mensaje.
- `POST /api/messages/conversations` acepta `silent: true` para preparar un
  contacto sin analitica ni notificacion hasta que la persona lo envie.
- `GET /api/map` requiere `north`, `south`, `east` y `west`; el bbox representa
  el viewport de `Sin limite`, mientras `distanceKm` conserva el centro radial.
  La respuesta limita rincones/publicaciones/actividad a 50/100/100 e informa
  truncamiento en `meta.truncated` y `meta.limits`.
- `POST /api/agreements/:id/outcome` registra el resultado privado de una parte.
- `POST /api/reports` recibe reportes autenticados con categorias controladas.
- `GET /api/community/metrics` devuelve el contrato de metricas del MVP.
- `POST /api/books/:id/verify` requiere una sesion con rol `admin`; los mensajes
  de error publicos son claves i18n y no incluyen detalles de SQL/proveedores.

## Comandos

```bash
npm run test:backend
npm run typecheck -w backend
npm run lint -w backend
npm run format:backend
npm run build -w backend
npm run openapi -w backend
```

### Base de datos de tests

`npm run test:backend` reinicia antes de cada ejecuciÃ³n la base indicada por
`backend/.env.test` (por defecto `entrelibros_test`) y vuelve a aplicar las
migraciones. El script rechaza cualquier nombre que no contenga `test` como
token separado, por lo que no acepta una base de desarrollo o producciÃ³n. No
uses esa configuraciÃ³n para datos que quieras conservar. El runner E2E conserva
su lifecycle aislado `entrelibros_e2e` y no aplica este reset adicional.

Las imagenes son referencias HTTPS o datos inline limitados a JPG, PNG o WebP de
hasta 5 MB; no hay almacenamiento de objetos productivo.

Los borradores se conservan en `message_drafts` y solo se exponen a su autor;
el destinatario no puede descubrir su existencia.
