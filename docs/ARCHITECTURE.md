# Arquitectura de Nexo

## 1. Vista general

Nexo es un monorepo TypeScript con tres paquetes:

```text
apps/web ───────────────┐
  React + Vite          │  HTTPS / WebSocket
                        ▼
apps/server ─────── Fastify + node:sqlite
  API, estáticos, WS    │
                        ├── data/nexo.db
                        └── data/uploads/
packages/shared
  tipos, constantes, eventos
```

En esta etapa el servidor sirve el cliente compilado y la API desde el mismo origen. En desarrollo, Vite escucha en `127.0.0.1:5173` y hace proxy de `/api` y `/ws` a `127.0.0.1:4000`.

## 2. Paquetes

### `packages/shared`

Contratos que comparten servidor y cliente:

- DTO de usuario, espacio, canal, mensaje, archivo, reacción y búsqueda.
- Eventos de WebSocket del servidor y del cliente.
- Límites: 4.000 caracteres por mensaje, 10 MB por archivo, 5 archivos por mensaje.
- Emojis permitidos y reacciones rápidas.

No contiene lógica de base de datos ni de React.

### `apps/server`

- `config.ts`: variables de entorno y rutas de datos.
- `db.ts`: apertura de SQLite, WAL, claves foráneas y migraciones.
- `security.ts`: `scrypt`, sesiones, cookies y colores de avatar.
- `store.ts`: consultas, serialización, no leídos, hilos, búsqueda y bootstrap.
- `workspace-service.ts`: creación de espacios, canales y DMs.
- `realtime.ts`: hub de WebSocket, presencia y escritura.
- `routes/*`: auth, espacios, canales, mensajes, archivos y búsqueda.
- `app.ts`: plugins, cabeceras, límites, estáticos y manejo de errores.
- `index.ts`: arranque y cierre ordenado.

### `apps/web`

- `App.tsx`: estado global, bootstrap, caché por canal, envío optimista, WebSocket y modales.
- `hooks/useRealtime.ts`: conexión, reconexión y eventos.
- `components/*`: rail, sidebar, chat, mensajes, compositor, paneles, modales y paleta.
- `styles/*`: tokens, base, autenticación, aplicación y overlays.
- `lib/*`: formato, fechas, texto enriquecido y pruebas.

No hay router: la ruta `/invite/:code` se lee al arrancar y el resto es estado en memoria.

## 3. Datos

SQLite en modo WAL. Las migraciones son secuencias SQL versionadas con `PRAGMA user_version`.

| Tabla               | Propósito                                                                |
| ------------------- | ------------------------------------------------------------------------ |
| `users`             | Cuenta, perfil, estado, color y hash de contraseña                       |
| `sessions`          | Hash del token, usuario y caducidad                                      |
| `workspaces`        | Espacio, slug, invitación y creador                                      |
| `workspace_members` | Rol y fecha de entrada                                                   |
| `channels`          | Canal público, privado o DM; `last_seq`                                  |
| `channel_members`   | Rol, `last_read_seq` y fecha de entrada                                  |
| `messages`          | Contenido, autor, `parent_id`, `seq`, `client_msg_id`, edición y borrado |
| `reactions`         | Emoji por mensaje y usuario                                              |
| `files`             | Metadatos, nombre, MIME, tamaño y clave local                            |

Decisiones importantes:

- La secuencia es **por canal**, no global. `messages` tiene `UNIQUE (channel_id, seq)`.
- Los mensajes raíz y las respuestas comparten secuencia. El hilo se reconstruye por `parent_id`.
- `client_msg_id` es único por canal y autor para evitar duplicados en reintentos.
- El borrado es lógico (`deleted_at`) y vacía el contenido; las reacciones se eliminan.
- Los archivos se guardan en `data/uploads/<id>` y se sirven por una ruta autenticada.

## 4. Autenticación y sesiones

1. El registro valida nombre, correo y contraseña (mínimo 8 caracteres).
2. La contraseña se deriva con `scrypt` y una sal aleatoria.
3. Se crea un token de sesión aleatorio; en la base solo se guarda su hash.
4. El token viaja en una cookie `HttpOnly`, `SameSite=Lax` y `Secure` si `COOKIE_SECURE=true`.
5. Cada ruta protegida resuelve la sesión y el usuario.
6. El cierre de sesión borra el registro y limpia la cookie.

No hay verificación de correo, recuperación de contraseña ni tokens de API en esta versión.

## 5. API HTTP

| Método   | Ruta                                | Uso                                           |
| -------- | ----------------------------------- | --------------------------------------------- |
| `POST`   | `/api/auth/register`                | Crear cuenta, con o sin invitación            |
| `POST`   | `/api/auth/login`                   | Iniciar sesión                                |
| `POST`   | `/api/auth/logout`                  | Cerrar sesión                                 |
| `GET`    | `/api/me`                           | Usuario y espacios                            |
| `PATCH`  | `/api/me`                           | Perfil y estado                               |
| `POST`   | `/api/workspaces`                   | Crear espacio                                 |
| `GET`    | `/api/workspaces/:id/bootstrap`     | Canales, DMs, personas y presencia            |
| `GET`    | `/api/invites/:code`                | Información pública de la invitación          |
| `POST`   | `/api/invites/:code/accept`         | Unirse al espacio                             |
| `POST`   | `/api/workspaces/:id/channels`      | Crear canal                                   |
| `POST`   | `/api/channels/:id/join`            | Unirse a un canal público                     |
| `POST`   | `/api/channels/:id/members`         | Añadir miembro                                |
| `DELETE` | `/api/channels/:id/members/:userId` | Quitar miembro o salir                        |
| `POST`   | `/api/workspaces/:id/dms`           | Abrir DM 1:1                                  |
| `POST`   | `/api/channels/:id/messages`        | Enviar mensaje o respuesta                    |
| `GET`    | `/api/channels/:id/messages`        | Historial (`limit`, `beforeSeq`, `aroundSeq`) |
| `POST`   | `/api/channels/:id/read`            | Marcar leído hasta `seq`                      |
| `GET`    | `/api/messages/:id/thread`          | Mensaje raíz y respuestas                     |
| `PATCH`  | `/api/messages/:id`                 | Editar mensaje propio                         |
| `DELETE` | `/api/messages/:id`                 | Borrar mensaje                                |
| `POST`   | `/api/messages/:id/reactions`       | Alternar reacción                             |
| `POST`   | `/api/workspaces/:id/files`         | Subir archivo                                 |
| `GET`    | `/api/files/:id/content`            | Descargar o ver archivo                       |
| `GET`    | `/api/workspaces/:id/search`        | Buscar con filtros                            |

Los errores tienen la forma `{ "error": "...", "code": "..." }`. Los códigos HTTP habituales son 400, 401, 403, 404, 409, 413, 429 y 500.

## 6. Tiempo real

El cliente abre `/ws` con la cookie de sesión. El hub mantiene:

- Usuarios conectados y sus sockets.
- Suscripción por espacio y por canal.
- Presencia en línea.
- Indicadores de escritura con caducidad.

Eventos del servidor:

- `hello`: presencia inicial.
- `presence.changed`: alguien entra o sale.
- `message.created`, `message.updated`, `message.deleted`.
- `message.reactions`.
- `typing.started`, `typing.stopped`.
- `workspace.refresh`: cambió la estructura del espacio.
- `member.updated`: cambió un perfil.

El cliente aplica eventos al canal activo y refresca el bootstrap cuando cambia la estructura. Si se reconecta, vuelve a pedir bootstrap y mensajes.

## 7. Envío de un mensaje

```text
Composer
  │  crea mensaje optimista con clientMsgId
  ▼
POST /api/channels/:id/messages
  │  valida sesión, pertenencia, contenido y archivos
  │  transacción: incrementa last_seq, inserta mensaje,
  │  vincula archivos y marca leído al autor
  ▼
serializeMessage + hub.emitToChannel
  │
  ├── el autor recibe message.created y reconcilia por clientMsgId
  └── los demás reciben message.created y actualizan su caché
```

Si el envío falla, el mensaje optimista queda como `failed` y se puede reintentar. El servidor devuelve el mensaje existente si recibe el mismo `clientMsgId`.

## 8. Estado del cliente

`App.tsx` mantiene:

- `me` y la lista de espacios.
- `boot` del espacio activo: canales, DMs, personas y presencia.
- `activeChannelId` y una caché por canal con mensajes, `hasMore`, `loading` y `loaded`.
- Hilo abierto, panel lateral, búsqueda y modales.
- Tema y densidad, guardados en `localStorage`.

La caché permite cambiar de canal sin volver a pedir todo. Al abrir un canal se marca leído y se cargan mensajes si hace falta.

## 9. Seguridad

- Cookies `HttpOnly` y `SameSite=Lax`; no hay token en `localStorage`.
- `scrypt` para contraseñas; hash de token para sesiones.
- Comprobación de pertenencia en cada ruta de espacio, canal, mensaje, archivo y búsqueda.
- Archivos servidos con `Content-Disposition` y MIME seguro; imágenes solo para tipos permitidos.
- CSP, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy` y `Permissions-Policy`.
- Límite de cuerpo (1 MB), archivos (10 MB) y peticiones (1.200/minuto por proceso).
- Validación de entrada con Zod.

Riesgos pendientes: sin CSRF token explícito (se apoya en `SameSite=Lax` y JSON), sin verificación de correo, sin auditoría, sin antivirus y sin cifrado en reposo.

## 10. Rendimiento

- SQLite con WAL y transacciones cortas.
- Índices por canal, padre, secuencia y fecha.
- Bootstrap en una sola llamada.
- Caché por canal en el cliente.
- Envío optimista y reconciliación por `clientMsgId`.
- Búsqueda con `LIKE` y límite de 40 resultados; se mide `tookMs`.
- Fuentes locales, sin peticiones a terceros.
- CSS propio, sin framework de componentes.

## 11. Camino de escala

Cuando las pruebas de carga lo pidan:

1. Migrar a Postgres con tablas particionadas por espacio o fecha.
2. Mover presencia y caché a Valkey.
3. Servir archivos desde S3 compatible.
4. Indexar búsqueda en OpenSearch con filtros de permisos.
5. Separar gateway WebSocket y workers.
6. Añadir LiveKit + coturn para voz y vídeo.
7. Usar Yjs + TipTap para Canvas.
8. Añadir una cola persistente para workflows.
9. Desplegar con Kubernetes/Helm y copias con recuperación a un punto en el tiempo.

La API y los eventos deben versionarse antes de separar servicios.

## 12. Pruebas

- `apps/server/test/api.test.ts`: registro, aislamiento, invitaciones, canales, mensajes, hilos, reacciones, no leídos, búsqueda y archivos.
- `apps/web/src/lib/format.test.ts`: formato, menciones, texto enriquecido y fechas.
- `pnpm typecheck`: tipos en todo el monorepo.
- `pnpm build`: compilación de servidor y cliente.
- CI ejecuta `pnpm check` en cada push y pull request.

## 13. Decisiones relacionadas

- [ADR 0001: local primero con SQLite](DECISIONS/0001-local-first-sqlite.md)
- [Plan de producto](PLAN.md)
- [Matriz de paridad](PARITY.md)
