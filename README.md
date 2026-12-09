# EntreLibros

Aplicación web para compartir y descubrir libros, explorar rincones y conectar
lectores.

El inicio recomienda ejemplares ofrecidos por otros lectores. Las publicaciones
«Me interesa» se pueden consultar en el catálogo. Las publicaciones propias
pueden borrarse desde su ficha en Mis libros. Para borrar una publicación
reservada, primero hay que resolver el acuerdo asociado.

## Requisitos

- Node.js `>=22.19.0 <23` y npm.
- Docker con Docker Compose.

## Iniciar en local

Desde la raíz del repositorio:

```bash
npm install
cp backend/.env.example backend/.env
docker compose -f docker-compose.postgis.yml up -d
npm run migrate
npm run dev
```

Espera a que PostgreSQL esté listo antes de ejecutar las migraciones. La
configuración de ejemplo conecta con la base local `entrelibros` que inicia
Docker Compose. Para otro entorno, ajusta `DATABASE_URL` en `backend/.env`.

Si actualizas una instalación existente, ejecuta `npm run migrate` antes de
reiniciar la aplicación para aplicar las nuevas migraciones.

La aplicación queda disponible en:

- Web: <http://localhost:3000>
- API: <http://localhost:4000>

Los formularios de publicación y «Me interesa» buscan metadatos en Open
Library. Si el servicio falla, puedes reintentar la búsqueda o introducir los
datos manualmente. Consulta [el flujo de búsqueda](docs/request-flows.md#búsqueda-bibliográfica).

Para detener la aplicación, pulsa `Ctrl+C`. Para detener la base de datos:

```bash
docker compose -f docker-compose.postgis.yml down
```

## Comandos útiles

```bash
npm run test:backend
npm run test:frontend
npm run build:backend
npm run build:frontend
```
