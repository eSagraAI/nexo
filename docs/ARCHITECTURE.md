# Arquitectura de Nexo

## 1. Vista general

Nexo es un monorepo TypeScript con cuatro aplicaciones (`server`, `web`, `desktop`, `demo-agent`) y dos paquetes (`shared`, `acp`):

```text
apps/web ───────────────┐
  React + Vite          │  HTTPS / WebSocket
                        ▼
apps/server ─────── Fastify + node:sqlite
  API, estáticos, WS    │
  WS /acp (agentes)     ├── data/nexo.db
                        └── data/uploads/
packages/shared
  tipos, constantes, eventos

apps/demo-agent ──stdio──► packages/acp (puente) ──WS /acp──► apps/server
```

En esta etapa el servidor sirve el cliente compilado y la API desde el mismo origen. En desarrollo, Vite escucha en `127.0.0.1:5173` y hace proxy de `/api` y `/ws` a `127.0.0.1:4000`.

## 2. Paquetes

### `packages/shared`

Contratos que comparten servidor y cliente:

- DTO de usuario, espacio, canal, mensaje, archivo, reacción, búsqueda y foros (temas, respuestas, permisos y auditoría).
- Eventos de WebSocket del servidor y del cliente.
- Límites: 4.000 caracteres por mensaje, 10 MB por archivo, 5 archivos por mensaje.
- Emojis permitidos y reacciones rápidas.

No contiene lógica de base de datos ni de React.

### `packages/acp`

Implementación propia de ACP v1 (JSON-RPC 2.0) y puente al servidor:

- `types.ts`: mensajes, bloques de contenido, actualizaciones de sesión y permisos de ACP.
- `peer.ts`: `AcpPeer` (peticiones, respuestas y notificaciones), errores y `LineFramer`.
- `client.ts`: `AcpClient`, lado cliente ACP que usa el servidor para hablar con un agente.
- `agent.ts`: `AcpAgent`, lado agente reutilizable con sesiones, streaming, herramientas y `session/request_permission`.
- `stdio.ts`: transporte por `stdin`/`stdout`.
- `bridge.ts` y `bridge-cli.ts`: puente WebSocket ↔ stdio, presets (`demo`, `claude`, `codex`) y CLI `nexo-acp-bridge`.

### `apps/demo-agent`

Agente ACP de demostración local, determinista y sin red. Interpreta el prompt de Nexo y responde con texto en streaming; expone una herramienta segura (`resumen_canal`) y una sensible (`guardar_nota`) que pide permiso y escribe `nexo-demo-notas.md`.

### `apps/server`

- `config.ts`: variables de entorno y rutas de datos.
- `db.ts`: apertura de SQLite, WAL, claves foráneas y migraciones.
- `security.ts`: `scrypt`, sesiones, cookies y colores de avatar.
- `store.ts`: consultas, serialización, no leídos, hilos, búsqueda y bootstrap.
- `forums.ts`: temas, respuestas, permisos de foro, suscripciones, moderación, auditoría y serialización.
- `workspace-service.ts`: creación de espacios, canales y DMs.
- `realtime.ts`: hub de WebSocket, presencia y escritura.
- `routes/*`: auth, espacios, canales, mensajes, archivos, búsqueda, foros y agentes.
- `agents/*`: tokens de agente, repositorio SQLite, contexto/prompt e `AgentManager` (turnos, cola, aprobaciones y auditoría).
- `app.ts`: plugins, cabeceras, límites, estáticos, ruta WebSocket `/acp` y manejo de errores.
- `index.ts`: arranque y cierre ordenado.

### `apps/web`

- `App.tsx`: estado global, bootstrap, caché por canal, envío optimista, WebSocket y modales.
- `hooks/useRealtime.ts`: conexión, reconexión y eventos.
- `components/*`: rail, sidebar, chat, mensajes, compositor, paneles, modales, paleta, foros (`ForumView`, carga perezosa) y componentes de agentes (`AgentStream`, `AgentModal`, `AgentsPanel`).
- `styles/*`: tokens, base, autenticación, aplicación y overlays.
- `lib/*`: formato, fechas, texto enriquecido y pruebas.

No hay router: la ruta `/invite/:code` se lee al arrancar y el resto es estado en memoria.

## 3. Datos

SQLite en modo WAL. Las migraciones son secuencias SQL versionadas con `PRAGMA user_version`.

| Tabla                 | Propósito                                                                                                              |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `users`               | Cuenta, perfil, estado, color, hash de contraseña y `is_agent`                                                         |
| `sessions`            | Hash del token, usuario y caducidad                                                                                    |
| `agents`              | Perfil del agente, `token_hash` (SHA-256), adaptador y creador                                                         |
| `agent_turns`         | Turnos por agente y canal, estado, herramienta activa y mensaje respuesta                                              |
| `agent_approvals`     | Permisos solicitados, opciones, decisión y quién la tomó                                                               |
| `agent_audit`         | Registro append-only de acciones de agentes                                                                            |
| `workspaces`          | Espacio, slug, invitación y creador                                                                                    |
| `workspace_members`   | Rol y fecha de entrada                                                                                                 |
| `channels`            | Canal público, privado o DM; `last_seq`, `channel_type` (`chat`/`forum`) y `post_permission` (`everyone`/`moderators`) |
| `channel_members`     | Rol, `last_read_seq` y fecha de entrada                                                                                |
| `messages`            | Contenido, autor, `parent_id`, `seq`, `client_msg_id`, edición y borrado                                               |
| `reactions`           | Emoji por mensaje y usuario                                                                                            |
| `files`               | Metadatos, nombre, MIME, tamaño y clave local                                                                          |
| `forum_topics`        | Tema de foro: título, estado, etiquetas JSON, mensaje raíz, solución, respuesta fijada y última actividad              |
| `forum_reply_meta`    | Relación respuesta → tema y cita (`quote_message_id`)                                                                  |
| `forum_subscriptions` | Suscripción o silencio de una persona en un tema                                                                       |
| `forum_audit`         | Registro de acciones de foro: canal, tema, actor, tipo y resumen                                                       |

Decisiones importantes:

- La secuencia es **por canal**, no global. `messages` tiene `UNIQUE (channel_id, seq)`.
- Los mensajes raíz y las respuestas comparten secuencia. El hilo se reconstruye por `parent_id`.
- `client_msg_id` es único por canal y autor para evitar duplicados en reintentos.
- El borrado es lógico (`deleted_at`) y vacía el contenido; las reacciones se eliminan.
- Los archivos se guardan en `data/uploads/<id>` y se sirven por una ruta autenticada.
- Un tema de foro es un mensaje raíz (`parent_id IS NULL`) con su fila en `forum_topics`; las respuestas son mensajes con `parent_id = topic.message_id` y una fila en `forum_reply_meta` con la cita opcional. Así los temas heredan edición, reacciones, archivos, menciones, guardados y búsqueda. En canales foro, `POST /api/channels/:id/messages` rechaza mensajes sueltos sin `parentId` (400).
- El borrado del mensaje raíz de un tema delega en `deleteForumTopic` y borra el tema completo. Mover un tema cambia `channel_id` y reasigna `seq` en el canal destino, con auditoría en origen y destino.
- Los moderadores de un foro son `owner`/`admin` del espacio o el creador del canal. Publicar requiere permiso (`everyone` o `moderators`); cerrar, reabrir, mover y cambiar ajustes es solo de moderadores; aceptar solución/fijar respuesta es del autor del tema o un moderador; borrar un tema, del autor o un moderador.

## 4. Autenticación y sesiones

1. El registro valida nombre, correo y contraseña (mínimo 8 caracteres).
2. La contraseña se deriva con `scrypt` y una sal aleatoria.
3. Se crea un token de sesión aleatorio; en la base solo se guarda su hash.
4. El token viaja en una cookie `HttpOnly`, `SameSite=Lax` y `Secure` si `COOKIE_SECURE=true`.
5. Cada ruta protegida resuelve la sesión y el usuario.
6. El cierre de sesión borra el registro y limpia la cookie.

No hay verificación de correo ni recuperación de contraseña. Los agentes no usan cookies: se autentican con un token propio `nexo_ag_…` cuyo SHA-256 se guarda en `agents.token_hash`.

## 5. API HTTP

| Método   | Ruta                                              | Uso                                                    |
| -------- | ------------------------------------------------- | ------------------------------------------------------ |
| `POST`   | `/api/auth/register`                              | Crear cuenta, con o sin invitación                     |
| `POST`   | `/api/auth/login`                                 | Iniciar sesión                                         |
| `POST`   | `/api/auth/logout`                                | Cerrar sesión                                          |
| `GET`    | `/api/me`                                         | Usuario y espacios                                     |
| `PATCH`  | `/api/me`                                         | Perfil y estado                                        |
| `POST`   | `/api/workspaces`                                 | Crear espacio                                          |
| `GET`    | `/api/workspaces/:id/bootstrap`                   | Canales, DMs, personas y presencia                     |
| `GET`    | `/api/invites/:code`                              | Información pública de la invitación                   |
| `POST`   | `/api/invites/:code/accept`                       | Unirse al espacio                                      |
| `POST`   | `/api/workspaces/:id/channels`                    | Crear canal                                            |
| `POST`   | `/api/channels/:id/join`                          | Unirse a un canal público                              |
| `POST`   | `/api/channels/:id/members`                       | Añadir miembro                                         |
| `DELETE` | `/api/channels/:id/members/:userId`               | Quitar miembro o salir                                 |
| `POST`   | `/api/workspaces/:id/dms`                         | Abrir DM 1:1                                           |
| `POST`   | `/api/channels/:id/messages`                      | Enviar mensaje o respuesta                             |
| `GET`    | `/api/channels/:id/messages`                      | Historial (`limit`, `beforeSeq`, `aroundSeq`)          |
| `POST`   | `/api/channels/:id/read`                          | Marcar leído hasta `seq`                               |
| `GET`    | `/api/messages/:id/thread`                        | Mensaje raíz y respuestas                              |
| `PATCH`  | `/api/messages/:id`                               | Editar mensaje propio                                  |
| `DELETE` | `/api/messages/:id`                               | Borrar mensaje                                         |
| `POST`   | `/api/messages/:id/reactions`                     | Alternar reacción                                      |
| `POST`   | `/api/workspaces/:id/files`                       | Subir archivo                                          |
| `GET`    | `/api/files/:id/content`                          | Descargar o ver archivo                                |
| `GET`    | `/api/workspaces/:id/search`                      | Buscar con filtros                                     |
| `POST`   | `/api/workspaces/:id/agents`                      | Crear agente y devolver su token (admin)               |
| `GET`    | `/api/workspaces/:id/agents`                      | Listar agentes con presencia                           |
| `GET`    | `/api/workspaces/:id/agents/activity`             | Agentes, aprobaciones pendientes y auditoría           |
| `PATCH`  | `/api/workspaces/:id/agents/:agentId`             | Editar perfil o canales del agente (admin)             |
| `POST`   | `/api/workspaces/:id/agents/:agentId/token`       | Rotar token del agente (admin)                         |
| `GET`    | `/api/channels/:id/approvals`                     | Aprobaciones pendientes del canal                      |
| `POST`   | `/api/approvals/:id/decide`                       | Decidir una aprobación (miembro del canal)             |
| `POST`   | `/api/agent-turns/:id/cancel`                     | Cancelar un turno en curso                             |
| `GET`    | `/api/channels/:id/forum/topics`                  | Listar temas (`q`, `tag`, `state`, `authorId`, `sort`) |
| `POST`   | `/api/channels/:id/forum/topics`                  | Crear tema y mensaje raíz                              |
| `GET`    | `/api/channels/:id/forum/audit`                   | Auditoría del foro (moderadores)                       |
| `PATCH`  | `/api/channels/:id/forum`                         | Cambiar permiso de publicación (moderadores)           |
| `GET`    | `/api/forum/topics/by-message/:messageId`         | Localizar el tema de un mensaje                        |
| `GET`    | `/api/forum/topics/:id`                           | Detalle: tema, mensaje inicial, respuestas y permisos  |
| `PATCH`  | `/api/forum/topics/:id`                           | Editar título y etiquetas                              |
| `DELETE` | `/api/forum/topics/:id`                           | Borrar tema completo                                   |
| `PATCH`  | `/api/forum/topics/:id/state`                     | Abrir, resolver o cerrar el tema                       |
| `POST`   | `/api/forum/topics/:id/replies/:messageId/accept` | Aceptar o quitar solución                              |
| `POST`   | `/api/forum/topics/:id/replies/:messageId/pin`    | Fijar o quitar respuesta fijada                        |
| `POST`   | `/api/forum/topics/:id/subscription`              | Suscribirse o silenciar el tema                        |
| `POST`   | `/api/forum/topics/:id/move`                      | Mover el tema a otro foro                              |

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
- `forum.refresh`: cambió un foro o un tema (el cliente recarga la lista/detalle visible).
- `member.updated`: cambió un perfil.
- `agents.refresh`: cambió la lista o presencia de agentes.
- `agent.turn`, `agent.turn.delta`, `agent.turn.finished`: estado, texto en streaming y fin de un turno de agente.
- `agent.approval`: aprobación nueva o resuelta.

El cliente aplica eventos al canal activo y refresca el bootstrap cuando cambia la estructura. Si se reconecta, vuelve a pedir bootstrap y mensajes.

### Agentes ACP

```text
agente local (stdio) ◄──► nexo-acp-bridge (WebSocket) ◄──► /acp (AgentManager)
                                                               │
  mensaje humano con mención o DM ──► historial (20) + prompt ACP
                                                               │
  session/update ──► agent.turn / agent.turn.delta ──► cliente web
  tool_call ──► auditoría y línea de herramienta
  session/request_permission ──► agent.approval ──► decisión humana
  session/cancel ──► fin cancelado con texto parcial guardado
                                                               │
  respuesta final ──► mensaje normal del canal o hilo
```

- El hub mantiene la presencia de agentes conectados como presencia externa.
- `AgentManager` encola los turnos por agente (FIFO), espera a que conecte (`NEXO_AGENT_CONNECT_WAIT_MS`) y descarta el turno si no aparece.
- Los permisos pendientes solo los resuelven miembros del canal; al cancelar o desconectarse el agente se responden como `cancelled`.
- Cada paso relevante (conexión, turno, herramienta, aprobación, cancelación) se escribe en `agent_audit`.
- El puente admite cualquier agente ACP local tras `--` y trae presets para `demo`, `claude` y `codex`.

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

Para responder en un tema de foro se usa el mismo endpoint con `parentId = id del mensaje raíz` y `quoteMessageId` opcional. El servidor valida que el canal sea foro, que esté abierto, que el autor tenga permiso de publicación, que la cita pertenezca al tema y que el padre sea la raíz del tema; después inserta el mensaje y la fila de `forum_reply_meta`, actualiza `last_activity_at` y emite `message.created` y `forum.refresh`.

### Agentes en foros

- `AgentManager.onHumanMessage` detecta si el canal es foro y el mensaje es raíz: el turno se encola con `parentId = message.id`, así la respuesta del agente entra como respuesta del tema y no como mensaje suelto.
- `persistAgentMessage` inserta la respuesta con su fila de `forum_reply_meta` y actualiza `last_activity_at` del tema.
- `agents/context.ts` añade al prompt la etiqueta «Foro #…», el título y el estado del tema, y limita el historial a la raíz y las respuestas de ese tema (sin mezclar otros temas del foro).
- El streaming, las herramientas, las aprobaciones humanas y la cancelación son los mismos del puente ACP; el cliente muestra `AgentStream` dentro del tema y las aprobaciones en la burbuja y en el panel Agentes.

## 8. Estado del cliente

`App.tsx` mantiene:

- `me` y la lista de espacios.
- `boot` del espacio activo: canales, DMs, personas y presencia.
- `activeChannelId` y una caché por canal con mensajes, `hasMore`, `loading` y `loaded`.
- Hilo abierto, panel lateral, búsqueda y modales.
- Tema y densidad, guardados en `localStorage`.

La caché permite cambiar de canal sin volver a pedir todo. Al abrir un canal se marca leído y se cargan mensajes si hace falta.

En canales de tipo foro, `App.tsx` renderiza `ForumView` (carga perezosa) con estado propio: lista de temas, filtros, orden, búsqueda, tema abierto, respuesta citada, edición/movimiento y modal de ajustes con auditoría. La vista se refresca cuando llega `forum.refresh` o un evento `message.*` del foro activo; los turnos de agente del canal se pasan completos para poder mostrar streaming dentro de cada tema. La búsqueda, la actividad y los guardados abren el tema correspondiente con `forumTopicForMessage`.

## 9. Seguridad

- Cookies `HttpOnly` y `SameSite=Lax`; no hay token en `localStorage`.
- `scrypt` para contraseñas; hash de token para sesiones.
- Comprobación de pertenencia en cada ruta de espacio, canal, mensaje, archivo y búsqueda.
- Archivos servidos con `Content-Disposition` y MIME seguro; imágenes solo para tipos permitidos.
- CSP, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy` y `Permissions-Policy`.
- Límite de cuerpo (1 MB), archivos (10 MB) y peticiones (1.200/minuto por proceso).
- Validación de entrada con Zod.
- Tokens de agente `nexo_ag_…` con hash SHA-256, rotación que invalida el anterior y alcance limitado a los canales donde el agente es miembro.
- Aprobaciones humanas para permisos ACP, decisiones restringidas a miembros del canal y auditoría en `agent_audit`.
- Permisos de foro comprobados en cada ruta: lectura solo para miembros del canal, publicación según `post_permission`, moderación solo para `owner`/`admin`/creador del canal y auditoría de cada acción en `forum_audit`.

Riesgos pendientes: sin CSRF token explícito (se apoya en `SameSite=Lax` y JSON), sin verificación de correo, sin auditoría general fuera de foros y agentes, sin antivirus y sin cifrado en reposo. Los agentes no tienen aún presupuesto, modo de prueba ni defensa completa contra instrucciones maliciosas en el historial del canal.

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
- `apps/server/test/agents.test.ts`: identidad y tokens de agentes, permisos por canal, streaming, historial, aprobaciones, cancelación, cola, desconexión y reconexión.
- `apps/server/test/forums.test.ts`: listado/filtros/búsqueda y foros privados; respuestas con citas, reacciones, edición, adjuntos, solución, fijado, suscripción y cierre/reapertura; permisos, movimiento, borrado y auditoría; agentes respondiendo en temas con streaming y aprobaciones.
- `packages/acp/test/*`: peer, cliente y agente en memoria, framing, puente WS↔stdio con un agente fixture, token rechazado y caída del agente.
- `apps/demo-agent/test/*`: intenciones, extracción de notas y resumen del agente demo.
- `apps/web/src/lib/format.test.ts`: formato, menciones, texto enriquecido y fechas.
- `apps/web/src/lib/forum.test.ts`: etiquetas, moderadores, filtros de consulta y utilidades del foro.
- `pnpm typecheck`: tipos en todo el monorepo.
- `pnpm build`: compilación de shared, acp, demo-agent, servidor y cliente.
- `pnpm perf` y `pnpm perf:agents`: medición de latencias del servidor (incluidos listado, búsqueda, detalle y respuesta de foros) y de agentes por ACP.
- CI ejecuta `pnpm check` en cada push y pull request.

## 13. Decisiones relacionadas

- [ADR 0001: local primero con SQLite](DECISIONS/0001-local-first-sqlite.md)
- [Plan de producto](PLAN.md)
- [Matriz de paridad](PARITY.md)
