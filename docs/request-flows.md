# Request Flows

## Login

`LoginPage` -> `api/auth/login.service.ts` -> `/api/auth/login` ->
`routes/auth.ts` -> `userRepository.ts` -> PostgreSQL -> cookie de sesión ->
`AuthContext`. Revisa `backend/tests/routes/auth.api.test.ts` y pruebas de
frontend para validar el flujo.

## Recomendaciones de inicio

`HomePage` consulta `/api/books/home`. `listHomeBookListings` selecciona ofertas
públicas vigentes y excluye las publicaciones «Me interesa» antes de ordenar y
paginar en grupos de hasta cinco. `books.api.test.ts` verifica el filtro y la
paginación. En modo demostración, el inicio aplica el filtro a los datos locales.

## Publish Book

`PublishBookModal` construye el payload -> `publishBook` -> rutas de libros ->
`createBookListing` -> `books`, `book_listings` e imágenes en una transacción.
React Query invalida los listados. Revisa `books.api.test.ts`, pruebas del modal
y `e2e/tests/publishing.spec.ts`.

## Búsqueda bibliográfica

Los formularios de publicación y «Me interesa» consultan `/api/books/search`.
El backend solicita a Open Library hasta diez obras con los datos de su edición
más relevante. Si el proveedor falla o supera el límite de 8 segundos, la API
devuelve un 502 y el formulario permite reintentar o completar los datos
manualmente. Consulta [la configuración del backend](../backend/README.md).

## Borrar una publicación

Desde la ficha propia, el botón de borrado solicita confirmación y llama a
`DELETE /api/books/:id`. El servidor comprueba la propiedad y oculta la
publicación, conservando las referencias históricas de acuerdos. Una publicación
reservada solo se puede borrar después de resolver el acuerdo. La migración
`006_deleted_listings.sql` añade la marca de borrado.

## Search and Map

`MapPage` y `useMapData` consultan `/api/map`; `services/map.ts` aplica filtros
y PostGIS, y devuelve proyecciones públicas. `MapCanvas` muestra el resultado.
Revisa pruebas API/map y `e2e/tests/map.spec.ts`.

## Send Message and Agreement

`MessagesPage` guarda un draft y lo envía por HTTP. `sendDraftMessageCommand`
valida, persiste y luego publica el evento comprometido. Socket.IO entrega o
repite mensajes para participantes autorizados; el cliente confirma la entrega
con `conversation:delivered` y la lectura con `conversation:read`. El historial
devuelve el estado persistido de los mensajes propios. Las rutas de acuerdos crean,
versionan y confirman propuestas; notificaciones reaccionan a eventos
persistidos. Revisa `messagingAgreement.e2e.test.ts`, socket y acuerdos.

## Profile Privacy

`ProfilePage` -> perfil API -> `routes/user.ts` -> `userRepository.ts`.
`toPublicUser` y perfiles públicos limitan identidad/ubicación según visibilidad.
Revisa `user.api.test.ts` y pruebas de seguridad.
