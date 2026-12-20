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
                        ├── data/uploads/
                        └── data/backups/ (copias y pre-restore)
packages/shared
  tipos, constantes, eventos

apps/demo-agent ──stdio──► packages/acp (puente) ──WS /acp──► apps/server
```

En esta etapa el servidor sirve el cliente compilado y la API desde el mismo origen. En desarrollo, Vite escucha en `127.0.0.1:5173` y hace proxy de `/api` y `/ws` a `127.0.0.1:4000`.

## 2. Paquetes

### `packages/shared`

Contratos que comparten servidor y cliente:

- DTO de usuario, espacio, canal (`ChannelSummary` con `dmGroup`, `dmName`, `dmColor`, `dmOwnerId` y `color`), mensaje, archivo, reacción, búsqueda global (`SearchResult`, `SearchResponse` con resultados de mensaje, tema, nota, lista y persona), foros (temas, respuestas, permisos y auditoría), notas (bloques, operaciones, presencia y versiones), listas (columnas, filas, celdas, comentarios y plantillas), mensajes programados, recordatorios, guardados (`SavedMessage` con etiqueta, nota y fecha), borradores (`DraftSummary` para bootstrap y listas; `Draft` con contenido completo), detalle de mensaje (`MessageDetailResponse`), tarjetas de enlace (`LinkPreview` con tipo `message` y extracto, `MessageEmbed`), automatizaciones (`AutomationRule`, `AutomationAction`, `AutomationRun`, `AutomationRunStep`, `AutomationAuditEntry`, `AutomationPreviewResponse`, `AutomationsOverviewResponse`) y llamadas (`CallSnapshot`, `CallParticipant`, `CallSignal`, `CallsResponse`, `CallsConfigResponse`) , plantillas de creación (`CreationTemplate`, `WorkspaceCreationTemplate`, `ChannelCreationTemplate`, `WorkspaceTemplateData`, `ChannelTemplateData`, `TemplatesResponse`, con las plantillas incluidas en `templates.ts`) y apariencia (`ThemePreference`, `ResolvedTheme`, `AccentPreference`, `DensityPreference`, `ChatFontSize`, `AppearancePreferences`, `DEFAULT_APPEARANCE`, expuestos en `User.appearance`).
- Eventos de WebSocket del servidor y del cliente, incluidos `message.saved` (con etiqueta y nota), `note.join/leave/op/presence/sync/replaced/version`, `lists.refresh`, `scheduled.refresh`, `reminder.due`, `automations.refresh`, `automation.notification` y `call.join/leave/update/signal/state/joined/error/signal`.
- Límites: 4.000 caracteres por mensaje y por borrador, 10 MB por archivo, 5 archivos por mensaje, 256 KB para vista previa de texto, Markdown y CSV (`FILE_PREVIEW_TEXT_MAX_BYTES`), 40 caracteres de etiqueta de guardado, 200 de nota, 20 miembros por DM de grupo, 60 caracteres de nombre de grupo, 6 participantes por llamada en malla, 8 acciones por regla, 10 ejecuciones por minuto por regla y 5 reglas encadenadas como máximo; en plantillas, 60 caracteres de nombre, 160 de descripción, 12 canales, 8 notas, 8 listas, 4 fijados y 600 caracteres de guía por canal. La paleta de colores de grupo (`DM_GROUP_COLORS`) se comparte entre servidor y cliente; la clasificación de vista previa (`FilePreviewKind`, `filePreviewKind`, `isFilePreviewInline`, `filePreviewContentType`) también.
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

Agente ACP de demostración local, determinista y sin red. Interpreta el prompt de Nexo y responde con texto en streaming; expone una herramienta segura (`resumen_canal`) y una sensible (`guardar_nota`) que pide permiso y escribe `nexo-demo-notas.md`. Con `NEXO_DEMO_USAGE_TOKENS` y `NEXO_DEMO_USAGE_COST_USD` informa `usage_update` para probar los topes diarios de tokens y coste; en modo de prueba no escribe nada.

### `apps/server`

- `config.ts`: variables de entorno, carga de `.env` sin sobrescribir el entorno y rutas de datos; incluye cookies (`COOKIE_SECURE=auto`), proxies de confianza, URL pública, CORS y candidatos ICE extra.
- `remote.ts`: utilidades de acceso remoto (normalización de IPs/CIDR IPv4 e IPv6, alias `loopback`, proxies de confianza, IP real del cliente desde `CF-Connecting-IP` o `X-Forwarded-For`, protocolo real desde `X-Forwarded-Proto`, `NEXO_PUBLIC_URL`, orígenes CORS permitidos, detección de IP Tailscale `100.x` y `cookieSecureForRequest`).
- `db.ts`: apertura de SQLite, WAL, claves foráneas y migraciones.
- `security.ts`: `scrypt`, sesiones, cookies y colores de avatar.
- `store.ts`: consultas, serialización, no leídos (`firstUnreadSeq`), hilos, detalle de mensaje, guardados con etiqueta/nota, resolución del nombre y color visible de DMs de grupo (`resolveDmDisplay`, `dmOwnerIdOf`, `dmGroupColor`) y bootstrap con `drafts` (extracto de 90 caracteres).
- `search.ts`: búsqueda global FTS5 (`globalSearch`), tokens con prefijo, resaltado y snippets sin distinguir tildes, normalización de fechas y filtros por tipo, canal, persona y rango.
- `forums.ts`: temas, respuestas, permisos de foro, suscripciones, moderación, auditoría y serialización.
- `notes.ts`, `notes-collab.ts`: notas por ámbito (canal o tema), bloques, versiones, merge de texto de tres vías por bloque (sin CRDT), operaciones y presencia por WebSocket; las imágenes son enlaces URL.
- `calls.ts`, `routes/calls.ts`: llamadas en memoria por canal o DM (`CallManager`), participantes, silencio/cámara/pantalla, señalización SDP/ICE entre participantes, tope de 6, limpieza al cerrar sesión o socket, mensaje final con duración y participantes mediante `createMessage`, y configuración de servidores ICE desde `NEXO_TURN_*` y `NEXO_ICE_EXTRA_CANDIDATES`. Si el WebSocket del emisor entra desde una IP de Tailscale, la señalización añade un candidato `host` alternativo con esa IP `100.x`.
- `lists.ts`: listas por canal, plantillas, columnas, filas, celdas, filtros, orden y comentarios por fila.
- `templates.ts`, `routes/templates.ts`: plantillas incluidas y propias, validación Zod de datos de espacio y canal, CRUD con permisos (plantillas del espacio solo `owner`/`admin` con auditoría; personales solo su autor), resolución de plantillas por espacio y persona, omisión de canales repetidos o existentes, `applyWorkspaceTemplate` para crear canales, notas y listas, `insertChannelRecords` para aplicar plantilla de canal al crear un canal y rutas `GET/POST /api/workspaces/:id/templates` y `PATCH/DELETE /api/templates/:id`.
- `scheduled.ts`: mensajes programados y recordatorios, ticker del servidor en un solo proceso y entrega reutilizando `createMessage`.
- `automations.ts`, `routes/automations.ts`: motor `AutomationEngine` con CRUD de reglas, validación, vista previa, disparadores (mensaje, foro, lista y horario), acciones encadenadas, historial, anti-bucle por cadena, límite de ejecuciones por minuto, auditoría y filtrado por permisos; planificador de reglas programadas en el proceso del servidor.
- `embeds.ts`, `message-service.ts`: creación de mensajes con adjuntos, citas y embeds; extracción y resolución de tarjetas de enlaces internos, incluida la tarjeta de mensaje `/m/:id` con autor, canal y texto; `createMessage` elimina el borrador del autor para ese compositor (principal o hilo).
- `workspace-service.ts`: creación de espacios, canales, DMs y DMs de grupo (`createGroupDmRecords`, sin `dm_key`, con el creador como `owner`), invitaciones gestionadas (código aleatorio, caducidad, máximo de usos, revocación y consumo atómico al aceptar) y comprobación de pertenencia activa (excluye miembros suspendidos).
- `routes/drafts.ts`: `GET/PUT /api/channels/:id/drafts` con aislamiento por canal, hilo validado, límite de 4.000 caracteres y borrado al quedar vacío; los borradores son siempre del usuario autenticado.
- `routes/files.ts`: subida de adjuntos (hasta 10 MB) y `GET /api/files/:id/content` con comprobación de pertenencia al canal o al subidor, `Range` de un tramo (`206`, `Accept-Ranges`, `Content-Range`, `416`), `Content-Length`, MIME inline seguro desde `shared` (imágenes raster permitidas, PDF, audio, vídeo y texto/CSV con UTF-8; nunca HTML ni SVG) y `Content-Disposition` inline o attachment según tipo y límite de texto.
- `images.ts`: validación de imágenes raster por bytes mágicos (PNG, JPEG, GIF y WebP; rechaza SVG y otros formatos), escritura y borrado seguro de archivos de avatar, icono de espacio y emojis.
- `audit.ts`: helper `audit` para escribir en `workspace_audit` (actor, tipo, resumen, metadatos JSON y fecha).
- `zip.ts`: escritor ZIP propio en streaming (método almacenar con descriptores de datos) y lector estricto desde archivo (EOCD, directorio central, CRC32, deflate permitido, rechazo de cifrado, ZIP64, symlinks, duplicados y rutas con escape o absolutas, con límites de tamaño y entradas).
- `backups.ts`: `BackupManager` (copia en caliente con `backup()` de `node:sqlite` + copia de `uploads/` en carpeta temporal, manifiesto `nexo-backup` v1, renombrado atómico, retención de copias manuales/automáticas sin tocar las `pre-restore-*`, registro en `backup_runs`) y `startBackupScheduler` (chequeo cada 60 s, primera copia automática si no hay intento previo y después por intervalo; `NEXO_BACKUP_INTERVAL_HOURS=0` lo desactiva).
- `workspace-export.ts`: plan de exportación por espacio y `createWorkspaceExport`, que genera `export.json` (`nexo-workspace-export`, versión 1) por trozos y añade los binarios con `createReadStream` al ZIP en streaming; sin secretos (usuarios con perfil público y correo, miembros, agentes sin tokens, canales, mensajes/hilos, reacciones, adjuntos, fijados, guardados, emojis, foros, notas, listas y favoritos; excluye contraseñas, tokens, sesiones, invitaciones, auditoría, automatizaciones, notificaciones, programados y recordatorios).
- `workspace-import.ts`: `isImportAvailable` (0 usuarios y 0 espacios) e `importWorkspace` con esquema Zod estricto, validación de relaciones y binarios, extracción a staging, copia exclusiva de archivos, inserción transaccional (con propietario nuevo o perfil del propietario exportado si coincide el correo), contraseña inutilizable para el resto de miembros, token nuevo para agentes, invitación general nueva y reconstrucción de `search_fts`; límites de 512 MB de ZIP, 128 MB de JSON, 1 GiB descomprimido, 10 MB por adjunto, 2 MB por avatar, 128 KB por emoji y 1 MB por icono.
- `routes/backup.ts`: `GET/POST /api/workspaces/:id/admin/backups` (solo administradores, auditoría `backup.created`/`backup.failed`), `GET /api/workspaces/:id/export` (solo propietario, auditoría `workspace.exported`), `GET /api/import/available` y `POST /api/import` (multipart en streaming a temporal, cookie de sesión y auditoría `workspace.imported`).
- `scripts/backup-restore.mjs` (script `pnpm backup:restore`): CLI autocontenido que valida manifiesto, rutas, `integrity_check`, versión de esquema y tablas obligatorias antes de tocar nada; pide confirmación `RESTAURAR` (o `--yes`), guarda copia previa `pre-restore-*` con `backup()` de SQLite y sustituye base, `-wal`/`-shm` y `uploads/` con staging y vuelta atrás.
- `routes/admin.ts`: panel de administración (resumen y auditoría, ajustes e icono del espacio, invitaciones, roles, suspensión/expulsión y emojis personalizados) con comprobación de rol en cada ruta.
- `realtime.ts`: hub de WebSocket, presencia y escritura, con hooks para notas y llamadas, comprobación de `Origin` permitido antes de autenticar (cierre `4403` si no lo está) y envío de `workspace.access_revoked` y `favorites.updated`.
- `routes/*`: auth (incluye perfil, avatar y estado), espacios (`GET /api/config` público con `publicUrl` e `inviteUrl` en `/api/invites/:code`), canales (incluye DMs de grupo, edición de nombre/color de grupo, altas/bajas con permisos y transferencia de propiedad, archivar/desarchivar, política de creación y favoritos), borradores (`routes/drafts.ts`), mensajes, archivos, búsqueda, foros, agentes, notas, listas, programados/recordatorios, automatizaciones, administración, plantillas (`routes/templates.ts`), copias/exportación/importación (`routes/backup.ts`) y llamadas (`GET /api/calls`, `GET /api/calls/config`).
- `agents/*`: tokens de agente, repositorio SQLite (límites, uso y reglas), `security.ts` (detección y neutralización de inyección y menciones cruzadas), `context.ts` (prompt marcado como contenido no confiable), `manager.ts` (`AgentManager`: turnos, cola, límites, timeout, modo de prueba, políticas de aprobación, auditoría) y `routes/agents.ts`.
- `app.ts`: plugins, cabeceras, hook `onRequest` remoto (contexto de proxy, CORS y preflight), límites con `keyGenerator` por IP real, estáticos, rutas WebSocket `/ws` y `/acp`, manejo de errores y arranque/parada del planificador de copias (que también se detiene en `onClose`). También se registra en `registerRealtimeRoute` la comprobación de origen de `/ws`.
- `index.ts`: arranque y cierre ordenado.

### `apps/web`

- `App.tsx`: estado global, bootstrap, caché por canal, envío optimista, WebSocket y modales.
- `hooks/useRealtime.ts`: conexión, reconexión y eventos (no reconecta tras cierres `4401`/`4403` de autenticación u origen).
- `components/*`: rail, sidebar (con selector **Nuevo mensaje** de pestañas Directo/Grupo, búsqueda, selección múltiple e indicador **Borrador**), chat (cabecera y estados de grupo DM), mensajes (con `AttachmentList` de botones y miniaturas perezosas de imágenes y PDF mediante `IntersectionObserver`), compositor (autoguardado y restauración de borradores con botón **Descartar**), paneles (incluido `GroupPanel` perezoso para nombre, color, miembros y salida del grupo), modales (incluidos `CreateWorkspaceModal` y `CreateChannelModal` con selector de plantillas, vista previa y aviso de nombre repetido, `TemplatesModal` de biblioteca y editor con carga perezosa, `AppearanceModal` y `UpdateModal` con carga perezosa), paleta, foros (`ForumView`, carga perezosa), búsqueda global (`SearchPanel`, `React.lazy`), guardados y marcador (`SavedPanel` y `BookmarkModal`, `React.lazy`), componentes de agentes (`AgentStream`, `AgentModal`, `AgentsPanel`, `AgentSettingsModal` con carga perezosa), notas (`NotePanel`), listas (`ListsPanel`), programados (`ScheduledPanel`, `RemindModal`), automatizaciones (`AutomationsPanel` y `AutomationEditor`, ambos con `React.lazy`), administración (`WorkspaceAdminPanel`, `React.lazy`), perfil (`ProfileModal`, `React.lazy`), `EmojiProvider`/`EmojiPicker` (emojis del espacio y búsqueda), `StatusChip` y `WorkspaceMark` (estado y marca/icono del espacio reutilizables), tarjetas de enlace (`ChatEmbeds`), visor de archivos (`FileViewer`, `React.lazy` y `file-viewer.css`, con foco atrapado, `Esc`, zoom, páginas, reproducción con velocidad y vista previa de texto/CSV) y sala de llamadas (`CallRoom`, carga perezosa, motor WebRTC en malla). `Modal` atrapa el foco con `Tab`/`Shift+Tab` y cierra con `Esc`; `ChatView` pinta el banner de canal archivado (sin compositor), la barra de no leídos, el separador «Nuevo» y guarda la posición de lectura por canal.
- `styles/*`: tokens, base, autenticación, aplicación, `redesign.css`, `features.css` (incluye tarjeta de mensaje, barra de no leídos y aviso de llamada), `workspace.css` (global: avatar, estado, marca del espacio, favoritos, archivados y banners), `discovery.css` (búsqueda, guardados y marcador; solo se carga con esos paneles), `automations.css` (panel, reglas, historial y editor; solo se carga con el panel), `admin.css` (solo con `WorkspaceAdminPanel`), `profile.css` (solo con `ProfileModal`), `file-viewer.css` (solo con `FileViewer`), `templates.css` (solo con `TemplatesModal`), overlays y `calls.css` (solo se carga con `CallRoom`).
- `lib/*`: formato, fechas, texto enriquecido (incluye tokens `:nombre:` de emojis del espacio), `file-preview.ts` (detección de delimitador y parseo CSV con límites, contador de páginas PDF, tiempos de medios, zoom con límites y URLs de visor/miniatura de PDF), `search.ts` (tipos, etiquetas, rangos de fecha hoy/semana/rango, agrupación y recorrido de resultados), `agents.ts`, `notes.ts` (merge y operaciones), `lists.ts`, `schedule.ts`, `automations.ts` (etiquetas, opciones, variables de plantilla y formato de ejecuciones), `status.ts` (estado activo/caducado, texto y caducidad), `favorites.ts` (ordenables, mover arriba/abajo y aplicar orden), `emoji-context.ts`, `public-url.ts` (origen público configurable, `inviteUrl` y enlaces permanentes), `app-links.ts`, `calls.ts` (temporizador, diferencia de participantes, aviso de otra llamada, tope y textos de error de medios, candidatos ICE extra, detección de conexión insegura), `dm.ts` (nombre e iniciales de grupo, color determinista, selección de miembros y permisos de gestión), `drafts.ts` (clave y caché local, extracto, restauración local/servidor, lista de borradores y borrador visible por conversación), `realtime-bus.ts`, `updates.ts` (formato de tamaño/fecha/notas, porcentaje de progreso, versión pospuesta y máquina de estados del diálogo), `templates.ts` (catálogo por tipo, normalización de nombres, choques, borradores de creación, vista previa de espacio y canal, nombre de copia y resúmenes) y pruebas.

No hay router de terceros: se leen `/invite/:code` y las rutas SPA `/m/:id`, `/notes/:id`, `/lists/:id` y `/forum/topics/:id` (o las query `?note=`, `?list=`, `?topic=`) al arrancar; al cerrar un panel se restaura `/?c=...` con `history.pushState`. `openAppLink` resuelve el tipo y el id con la API y llama a `jumpToMessage` o al panel correspondiente. El resto del estado vive en memoria.

### `apps/desktop`

- Tauri 2 para Windows con servidor Node incluido en `resources/` y datos en `%LOCALAPPDATA%\NexoData` (fuera de la carpeta de programa, para que actualizar o desinstalar no los toque).
- `src-tauri/src/lib.rs`: menú nativo, bandeja, instancia única, arranque y parada del servidor local, descargas por bloques y puente con la web (`desktop_info`, `open_external`, `pick_save_path`, `write_download_chunk`, `desktop_quit`).
- **Actualizaciones automáticas:** plugin oficial `tauri-plugin-updater` inicializado en Rust, sin exponer sus comandos a la web; la web solo llama a `desktop_update_check` (consulta `https://github.com/eSagraAI/nexo/releases/latest/download/latest.json`, guarda la actualización pendiente y devuelve versión, notas, fecha, tamaño y URL de la release) y `desktop_update_install` (descarga firmada, emite `nexo://update-progress` con fases `downloading`/`installing` y lanza el instalador silencioso). En Windows, `on_before_exit` detiene el servidor incluido antes de que el plugin salga y ejecute el instalador NSIS con `/UPDATE /R`; el instalador vuelve a abrir Nexo. La firma se configura con `plugins.updater.pubkey` y los artefactos con `bundle.createUpdaterArtifacts: true`; la clave privada vive fuera del repo. El cliente (`lib/updates.ts` y `lib/desktop.ts`) hace una comprobación silenciosa al iniciar sesión y cada 4 horas, abre `UpdateModal` solo si hay versión nueva y no se pospuso, y ofrece **Buscar actualizaciones** en **Ajustes**, la paleta y **Ayuda**. El proceso de compilación, publicación y reversión está en [docs/UPDATES.md](UPDATES.md) y lo automatiza `scripts/release.mjs` (`pnpm release`).

## 3. Datos

SQLite en modo WAL. Las migraciones son secuencias SQL versionadas con `PRAGMA user_version`.

| Tabla                      | Propósito                                                                                                                                                                                                                                                                                                       |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`                    | Cuenta, perfil (nombre, cargo, biografía), estado, caducidad del estado, avatar (`avatar_key`, `avatar_mime`, `avatar_updated_at`), color, hash de contraseña, `is_agent`, `dnd_until` (No molestar hasta) y apariencia (`appearance_theme`, `appearance_accent`, `appearance_density`, `appearance_chat_font`) |
| `sessions`                 | Hash del token, usuario y caducidad                                                                                                                                                                                                                                                                             |
| `agents`                   | Perfil del agente, `token_hash` (SHA-256), adaptador, creador, `test_mode` y límites (`max_turns_per_hour`, `max_turns_per_day`, `max_tokens_per_day`, `max_cost_per_day_usd`, `turn_timeout_seconds`)                                                                                                          |
| `agent_turns`              | Turnos por agente y canal, estado, herramienta activa, mensaje respuesta y uso (`input_tokens`, `output_tokens`, `total_tokens`, `cost_usd`)                                                                                                                                                                    |
| `agent_approvals`          | Permisos solicitados, opciones, decisión, quién la tomó y `simulated` (modo de prueba)                                                                                                                                                                                                                          |
| `agent_approval_rules`     | Políticas por agente: canal, `tool_kind` (`*` o kind ACP) y `policy` (`always`, `never`, `outside_test`)                                                                                                                                                                                                        |
| `agent_audit`              | Registro append-only de acciones de agentes (incluye límites, simulaciones y hallazgos de seguridad)                                                                                                                                                                                                            |
| `workspaces`               | Espacio, slug, invitación, creador, color, descripción, política `allow_member_channel_creation`, icono (`icon_key`, `icon_mime`, `icon_updated_at`) y `updated_at`                                                                                                                                             |
| `workspace_members`        | Rol, fecha de entrada y suspensión (`suspended_at`, `suspended_by`)                                                                                                                                                                                                                                             |
| `workspace_invites`        | Enlaces de invitación gestionados: etiqueta, código, caducidad, máximo de usos, usos, creador, revocación, última aceptación y fechas; el código antiguo de `workspaces` se expone como invitación por defecto                                                                                                  |
| `workspace_audit`          | Registro de acciones administrativas del espacio: actor, tipo, resumen, metadatos JSON y fecha                                                                                                                                                                                                                  |
| `backup_runs`              | Historial de copias: tipo (`manual`/`automatic`), estado (`success`/`error`), carpeta, fecha, duración, tamaño, error, quién la lanzó (`triggered_by`, `triggered_by_name`)                                                                                                                                     |
| `channel_favorites`        | Canales favoritos por persona y espacio, con `position` para el orden                                                                                                                                                                                                                                           |
| `custom_emojis`            | Emojis del espacio: nombre único normalizado, clave y MIME de archivo, tamaño, creador y fecha                                                                                                                                                                                                                  |
| `channels`                 | Canal público, privado o DM (1:1 con `dm_key`; grupo con `dm_group = 1`, `dm_name` y `dm_color` opcionales); `last_seq`, `channel_type` (`chat`/`forum`), `color` decorativo opcional, `post_permission` (`everyone`/`moderators`) y archivado (`archived_at`, `archived_by`)                                   |
| `creation_templates`       | Plantillas de creación: espacio opcional, tipo (`workspace`/`channel`), ámbito (`workspace`/`user`), autor, nombre, descripción, datos JSON y fechas; unicidad por ámbito y nombre                                                                                                                              |
| `channel_members`          | Rol (`owner` en el creador de un DM de grupo), `last_read_seq` y fecha de entrada                                                                                                                                                                                                                               |
| `drafts`                   | Borrador por persona, canal e hilo (`thread_id = ''` para el compositor principal): contenido y fechas; índice por espacio y persona                                                                                                                                                                            |
| `messages`                 | Contenido, autor, `parent_id`, `seq`, `client_msg_id`, edición, borrado y `embed_type`/`embed_id` para vistas de nota o lista                                                                                                                                                                                   |
| `reactions`                | Emoji por mensaje y usuario                                                                                                                                                                                                                                                                                     |
| `files`                    | Metadatos, nombre, MIME, tamaño y clave local                                                                                                                                                                                                                                                                   |
| `forum_topics`             | Tema de foro: título, estado, etiquetas JSON, mensaje raíz, solución, respuesta fijada y última actividad                                                                                                                                                                                                       |
| `forum_reply_meta`         | Relación respuesta → tema y cita (`quote_message_id`)                                                                                                                                                                                                                                                           |
| `forum_subscriptions`      | Suscripción o silencio de una persona en un tema                                                                                                                                                                                                                                                                |
| `forum_audit`              | Registro de acciones de foro: canal, tema, actor, tipo y resumen                                                                                                                                                                                                                                                |
| `notes`                    | Nota por ámbito (`channel` o `topic`), título, documento JSON de bloques, versión y autor                                                                                                                                                                                                                       |
| `note_versions`            | Instantáneas de nota: versión, título, documento, autor y fecha                                                                                                                                                                                                                                                 |
| `lists`                    | Lista por canal: título, descripción, plantilla y creador                                                                                                                                                                                                                                                       |
| `list_columns`             | Columnas configurables (`text`, `person`, `date`, `status`, `tag`), opciones JSON y posición                                                                                                                                                                                                                    |
| `list_rows`                | Filas de lista: posición, vencimiento, creador y fechas                                                                                                                                                                                                                                                         |
| `list_cells`               | Valor de cada celda por fila y columna                                                                                                                                                                                                                                                                          |
| `list_row_comments`        | Comentarios por fila con autor y fecha                                                                                                                                                                                                                                                                          |
| `scheduled_messages`       | Mensajes programados: canal, contenido, `parent_id`, `embed_type`/`embed_id`, hora, estado y error                                                                                                                                                                                                              |
| `reminders`                | Recordatorios por persona y mensaje: hora, estado y fechas                                                                                                                                                                                                                                                      |
| `automation_rules`         | Regla de automatización: espacio, nombre, descripción, disparador y configuración JSON, acciones JSON, estado, creador y fechas                                                                                                                                                                                 |
| `automation_runs`          | Ejecución de una regla: disparador, resumen, estado, error, pasos JSON, inicio y fin                                                                                                                                                                                                                            |
| `automation_audit`         | Registro append-only de acciones de automatizaciones: regla, actor, tipo, resumen y fecha                                                                                                                                                                                                                       |
| `notification_preferences` | Preferencias por persona y espacio: modo (`all`/`mentions`/`none`), horario de silencio (`quiet_enabled`, `quiet_start`, `quiet_end`, `quiet_days`, `timezone`), sonido (`sound_enabled`), agentes silenciados (`muted_agents` JSON) y fecha de actualización                                                   |
| `notification_keywords`    | Palabras clave propias por persona y espacio, normalizadas y con límite de 30                                                                                                                                                                                                                                   |
| `notification_overrides`   | Ajuste por canal o tema de foro (`all`/`mentions`/`muted`) con prioridad tema > canal > modo general                                                                                                                                                                                                            |
| `notifications`            | Avisos generados por persona: tipo (`mention`/`thread`/`keyword`/`channel`/`dm`), `broadcast` (`here`/`channel`/`NULL`), canal, mensaje, hilo, tema, autor, extracto, palabra clave, `seq`, `created_at` y `read_at`                                                                                            |
| `saved_messages`           | Marcadores privados por persona: mensaje, espacio, etiqueta (`tag`), nota corta (`note`) y fechas de creación/actualización                                                                                                                                                                                     |
| `search_fts`               | Tabla virtual FTS5 (`unicode61 remove_diacritics 2`) con `kind`, `entity_id`, `workspace_id`, `channel_id`, `author_id`, `created_at`, `updated_at` sin indexar y `title`/`body` indexados                                                                                                                      |

Decisiones importantes:

- La secuencia es **por canal**, no global. `messages` tiene `UNIQUE (channel_id, seq)`.
- Los mensajes raíz y las respuestas comparten secuencia. El hilo se reconstruye por `parent_id`.
- `client_msg_id` es único por canal y autor para evitar duplicados en reintentos.
- El borrado es lógico (`deleted_at`) y vacía el contenido; las reacciones se eliminan.
- Los archivos se guardan en `data/uploads/<id>` y se sirven por una ruta autenticada.
- Un tema de foro es un mensaje raíz (`parent_id IS NULL`) con su fila en `forum_topics`; las respuestas son mensajes con `parent_id = topic.message_id` y una fila en `forum_reply_meta` con la cita opcional. Así los temas heredan edición, reacciones, archivos, menciones, guardados y búsqueda. En canales foro, `POST /api/channels/:id/messages` rechaza mensajes sueltos sin `parentId` (400).
- El borrado del mensaje raíz de un tema delega en `deleteForumTopic` y borra el tema completo. Mover un tema cambia `channel_id` y reasigna `seq` en el canal destino, con auditoría en origen y destino.
- Los moderadores de un foro son `owner`/`admin` del espacio o el creador del canal. Publicar requiere permiso (`everyone` o `moderators`); cerrar, reabrir, mover y cambiar ajustes es solo de moderadores; aceptar solución/fijar respuesta es del autor del tema o un moderador; borrar un tema, del autor o un moderador.
- La migración v5 añade el control de agentes: `test_mode` y límites en `agents`, columnas de uso en `agent_turns`, `simulated` en `agent_approvals` y la tabla `agent_approval_rules` (canal vacío = todos los canales, `UNIQUE` por agente, canal y herramienta). Las ventanas de uso son móviles (1 hora y 24 horas) y se calculan con `created_at` de `agent_turns`.
- La migración v6 añade notas, versiones, listas, columnas, filas, celdas, comentarios de fila, mensajes programados y recordatorios, además de `embed_type`/`embed_id` en `messages` y `scheduled_messages`. Las notas se guardan como JSON `{ blocks: [...] }`; la edición concurrente aplica merge de texto de tres vías (`baseText`, texto actual y entrante) por bloque y emite la operación canónica por WebSocket. Las versiones se crean a mano o tras ~700 ms de inactividad; restaurar crea una versión nueva y emite `note.replaced`. Las imágenes de las notas se guardan como enlaces URL, no como archivos. Los programados y recordatorios se procesan con un ticker del servidor en un solo proceso (`schedulerIntervalMs`, 1 s por defecto) y la entrega reutiliza `createMessage`. Los enlaces internos se resuelven en el servidor con permisos del visor y se guardan como `linkPreviews`/`embed` en el mensaje.

- La migración v7 añade `search_fts`, las vistas `search_message_documents`, `search_topic_documents`, `search_note_documents`, `search_list_documents` y `search_person_documents`, sus triggers de sincronización y el backfill de datos existentes; también amplía `saved_messages` con `tag`, `note` y `updated_at`. Los mensajes raíz de foro se indexan como `topic` y sus respuestas como `message`. La búsqueda usa tokens con prefijo unidos por `AND`, ranking `bm25` y consulta de permisos por pertenencia actual al canal; los guardados se filtran siempre por `user_id` y por pertenencia actual al canal del mensaje.
- La migración v8 añade `automation_rules`, `automation_runs` y `automation_audit` con índices por espacio, regla y fecha. El motor propaga una cadena de reglas (`chain`) al publicar mensajes, crear temas o añadir filas para no volver a disparar una regla ya ejecutada; las ejecuciones omitidas por bucle o por límite quedan registradas. El planificador de reglas programadas corre en el proceso del servidor con reloj e intervalo inyectables para pruebas.
- La migración v9 añade `users.dnd_until`, `notification_preferences`, `notification_keywords`, `notification_overrides` y `notifications` con índices por espacio, persona, canal y fecha. El `NotificationEngine` decide el tipo de aviso con prioridad mención > respuesta a hilo > palabra clave > canal/DM. Desde la migración v16, `none`/`muted` silencian todo (también palabras clave); `mentions` avisa menciones personales, `@aquí`/`@canal`, palabras clave, hilos y DM; `all` avisa todo. Los overrides de tema y canal pueden dejar pasar todo, solo menciones y palabras clave, o silenciar, con prioridad tema > canal > modo del espacio. El horario de silencio y No molestar se evalúan en servidor con reloj inyectable (`notificationNow`) para fijar `system` en `notification.created`, y el cliente vuelve a comprobar `systemNotificationsAllowed` antes de mostrar un aviso del sistema. Los avisos se guardan siempre en la bandeja aunque el sistema esté silenciado.
- La migración v10 añade el perfil y estado (`users.bio`, `avatar_key`, `avatar_mime`, `avatar_updated_at`, `status_expires_at`), los ajustes del espacio (`workspaces.color`, `description`, `allow_member_channel_creation`, icono, `updated_at`), la suspensión (`workspace_members.suspended_at`, `suspended_by`), el archivado de canales (`channels.archived_at`, `archived_by`) y las tablas `workspace_invites`, `workspace_audit`, `channel_favorites` y `custom_emojis`. La pertenencia activa exige `suspended_at IS NULL`; expulsar borra la pertenencia, membresías de canal y favoritos, y la API devuelve 404 al expulsado en bootstrap, canales y mensajes. Las imágenes de avatar, icono y emojis se validan por firma de bytes y se guardan en `data/uploads/`; al reemplazar o borrar una imagen se elimina el archivo anterior. Los emojis personalizados se referencian como `:nombre:` en reacciones y el renderizador de texto enriquecido solo convierte tokens que existan en el espacio.
- La migración v11 añade `backup_runs` (historial de copias con tipo, estado, carpeta, fecha, duración, tamaño, error y responsable) e índice por fecha. Las copias se guardan como carpetas `backup-<marca>-<tipo>` con `nexo.db`, `uploads/` y `manifest.json` (`nexo-backup`, versión 1) en `NEXO_BACKUP_DIR`; las previas a una restauración usan `pre-restore-*` y quedan fuera de la retención. La exportación usa `export.json` (`nexo-workspace-export`, versión 1) y la importación reconstruye las tablas del espacio más `search_fts` en una transacción, solo si la instalación está vacía.
- La migración v12 añade `channels.dm_group`, `dm_name` y `dm_color`. Los DMs de grupo se distinguen por `dm_group = 1`, no usan `dm_key` y su nombre visible se resuelve por miembro (`resolveDmDisplay`: nombre propio, o nombres de pila de las demás personas ordenadas por entrada); el creador es `owner` en `channel_members`. Al salir el creador, la propiedad pasa al miembro más antiguo; al salir la última persona, se borra el canal. La exportación e importación propia incluyen esos campos como opcionales y el importador de Slack convierte `mpims.json` y los grupos de más de dos personas en DMs de grupo.
- La migración v13 añade `drafts` con clave primaria `(user_id, channel_id, thread_id)` e índice por espacio y persona. El servidor limpia el borrador del compositor al crear un mensaje; el cliente combina `localStorage` (caché inmediata) con el servidor (respaldo y restauración), con espera de 600 ms antes de enviar y volcado con `keepalive` al desmontar.
- La migración v14 añade `appearance_theme`, `appearance_accent`, `appearance_density` y `appearance_chat_font` a `users` con valores por defecto (`system`, `coral`, `comfortable`, `medium`). `PATCH /api/me/appearance` valida con Zod parcial, exige sesión, guarda solo la columna indicada y no emite eventos; `GET /api/me` devuelve `user.appearance`. Las copias y la restauración aceptan ya esquemas hasta v14 (`scripts/backup-restore.mjs`).
- La migración v15 añade `channels.color` (texto no nulo, por defecto `''`) y la tabla `creation_templates` con índice por espacio y autor. Las plantillas incluidas no se guardan en la base: viven en `packages/shared/src/templates.ts`; las del espacio y personales se validan con Zod y aplican límites de canales, notas, listas, fijados y guía. `POST /api/workspaces` acepta `templateId` y devuelve `applied`; `POST /api/workspaces/:id/channels` acepta `templateId` para aplicar descripción, color, permiso de escritura, guía y fijados. Los nombres repetidos, ya existentes o inválidos se omiten con un aviso en la vista previa y en la respuesta. `scripts/backup-restore.mjs` acepta esquemas hasta v16.
- La migración v16 amplía `notification_preferences` con `quiet_days` (días ISO 1–7, por defecto todos), `sound_enabled` (por defecto `1`) y `muted_agents` (JSON, por defecto `[]`), y `notifications` con `broadcast` y `CHECK`. `detectBroadcastMention` en `@nexo/shared` reconoce `@aquí`/`@aqui`/`@canal`/`@channel`; el motor guarda `broadcast`, excluye agentes silenciados (validados contra los agentes del espacio) y calcula «hasta mañana» a las 08:00 locales del día siguiente con la zona horaria indicada o la preferencia más reciente. `serializeChannelSummary` y `getWorkspaceSummaries` añaden `hasUnreadMentions` (solo si el nivel efectivo no es `none`) y los contadores, primeros no leídos y `getActivity` excluyen a los agentes silenciados.

## 4. Autenticación y sesiones

1. El registro valida nombre, correo y contraseña (mínimo 8 caracteres).
2. La contraseña se deriva con `scrypt` y una sal aleatoria.
3. Se crea un token de sesión aleatorio; en la base solo se guarda su hash.
4. El token viaja en una cookie `HttpOnly`, `SameSite=Lax` y `Secure` según `COOKIE_SECURE`: por defecto `auto` la marca `Secure` si `request.protocol === 'https'` (TLS directo o `X-Forwarded-Proto: https` desde un proxy de confianza); `true` la fuerza siempre y `false` la desactiva.
5. Cada ruta protegida resuelve la sesión y el usuario.
6. El cierre de sesión borra el registro y limpia la cookie con las mismas opciones.

Detrás de un proxy o túnel, `remote.ts` resuelve la IP real y el protocolo solo si la conexión llega desde una IP/CIDR de `NEXO_TRUSTED_PROXIES`; las cabeceras de un cliente directo se ignoran. `GET /api/config` expone el `publicUrl` configurado y el limitador de peticiones usa la IP real como clave.

No hay verificación de correo ni recuperación de contraseña. Los agentes no usan cookies: se autentican con un token propio `nexo_ag_…` cuyo SHA-256 se guarda en `agents.token_hash`.

## 5. API HTTP

| Método             | Ruta                                                     | Uso                                                                                                            |
| ------------------ | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `GET`              | `/api/config`                                            | Configuración pública (`publicUrl`), usada por la web para enlaces públicos                                    |
| `POST`             | `/api/auth/register`                                     | Crear cuenta, con o sin invitación                                                                             |
| `POST`             | `/api/auth/login`                                        | Iniciar sesión                                                                                                 |
| `POST`             | `/api/auth/logout`                                       | Cerrar sesión                                                                                                  |
| `GET`              | `/api/me`                                                | Usuario y espacios                                                                                             |
| `PATCH`            | `/api/me`                                                | Perfil y estado (`name`, `title`, `bio`, emoji/texto/caducidad del estado)                                     |
| `POST`             | `/api/me/avatar`                                         | Subir avatar raster (2 MB)                                                                                     |
| `DELETE`           | `/api/me/avatar`                                         | Quitar avatar                                                                                                  |
| `PATCH`            | `/api/me/appearance`                                     | Guardar apariencia propia (`theme`, `accent`, `density`, `chatFontSize`, todos opcionales)                     |
| `GET`              | `/api/users/:id/avatar`                                  | Ver avatar (autenticado)                                                                                       |
| `POST`             | `/api/workspaces`                                        | Crear espacio                                                                                                  |
| `GET`              | `/api/workspaces/:id/bootstrap`                          | Canales, DMs, personas, presencia, favoritos y emojis del espacio                                              |
| `GET`              | `/api/invites/:code`                                     | Información pública de la invitación con `inviteUrl` absoluto (404 si no existe, caducó, se agotó o se revocó) |
| `POST`             | `/api/invites/:code/accept`                              | Unirse al espacio y consumir un uso                                                                            |
| `GET`              | `/api/workspaces/:id/admin`                              | Resumen de administración: espacio, miembros, invitaciones, canales, emojis y auditoría (owner/admin)          |
| `GET`              | `/api/workspaces/:id/audit`                              | Auditoría del espacio (owner/admin)                                                                            |
| `PATCH`            | `/api/workspaces/:id`                                    | Editar nombre, descripción, color y política de creación de canales (owner/admin)                              |
| `POST` / `DELETE`  | `/api/workspaces/:id/icon`                               | Subir o quitar icono del espacio (owner/admin)                                                                 |
| `GET`              | `/api/workspaces/:id/icon`                               | Ver icono del espacio (miembros)                                                                               |
| `GET` / `POST`     | `/api/workspaces/:id/invites`                            | Listar o crear invitaciones gestionadas (owner/admin)                                                          |
| `DELETE`           | `/api/workspaces/:id/invites/:inviteId`                  | Revocar invitación al instante (owner/admin)                                                                   |
| `PATCH`            | `/api/workspaces/:id/members/:userId`                    | Cambiar rol o transferir la propiedad (solo owner)                                                             |
| `POST`             | `/api/workspaces/:id/members/:userId/suspend`            | Suspender o reactivar (`{ suspended }`; owner/admin)                                                           |
| `DELETE`           | `/api/workspaces/:id/members/:userId`                    | Expulsar del espacio (owner/admin)                                                                             |
| `POST` / `DELETE`  | `/api/workspaces/:id/emojis`, `/emojis/:emojiId`         | Subir o borrar emoji personalizado (owner/admin)                                                               |
| `GET`              | `/api/workspaces/:id/emojis/:emojiId/image`              | Ver imagen del emoji (miembros del espacio)                                                                    |
| `POST`             | `/api/channels/:id/archive`, `/unarchive`                | Archivar o desarchivar canal o foro (owner/admin)                                                              |
| `PUT` / `DELETE`   | `/api/workspaces/:id/favorites/:channelId`               | Añadir o quitar un canal favorito (cualquier miembro)                                                          |
| `PUT`              | `/api/workspaces/:id/favorites`                          | Reordenar favoritos propios (`{ channelIds }`)                                                                 |
| `GET` / `POST`     | `/api/workspaces/:id/templates`                          | Listar plantillas del espacio y personales (`kind`) o crear una plantilla                                      |
| `PATCH` / `DELETE` | `/api/templates/:id`                                     | Editar o borrar una plantilla propia o del espacio (owner/admin)                                               |
| `POST`             | `/api/workspaces/:id/channels`                           | Crear canal (acepta `templateId`, `color` y `postPermission`)                                                  |
| `POST`             | `/api/channels/:id/join`                                 | Unirse a un canal público                                                                                      |
| `POST`             | `/api/channels/:id/members`                              | Añadir miembro                                                                                                 |
| `DELETE`           | `/api/channels/:id/members/:userId`                      | Quitar miembro o salir                                                                                         |
| `POST`             | `/api/workspaces/:id/dms`                                | Abrir DM 1:1                                                                                                   |
| `POST`             | `/api/workspaces/:id/dm-groups`                          | Crear DM de grupo con 2 o más personas (`userIds`, `name`, `color`)                                            |
| `PATCH`            | `/api/channels/:id/dm`                                   | Editar nombre o color de un DM de grupo (miembros)                                                             |
| `GET` / `PUT`      | `/api/channels/:id/drafts`                               | Leer o guardar el borrador propio de un canal o hilo (`threadId`, `content`)                                   |
| `POST`             | `/api/channels/:id/messages`                             | Enviar mensaje o respuesta                                                                                     |
| `GET`              | `/api/channels/:id/messages`                             | Historial (`limit`, `beforeSeq`, `aroundSeq`)                                                                  |
| `POST`             | `/api/channels/:id/read`                                 | Marcar leído hasta `seq`                                                                                       |
| `GET`              | `/api/messages/:id`                                      | Detalle de mensaje para enlaces permanentes y tarjetas                                                         |
| `GET`              | `/api/messages/:id/thread`                               | Mensaje raíz y respuestas                                                                                      |
| `POST`             | `/api/messages/:id/save`                                 | Guardar, editar o quitar marcador (`saved`, `tag`, `note`)                                                     |
| `PATCH`            | `/api/messages/:id`                                      | Editar mensaje propio                                                                                          |
| `DELETE`           | `/api/messages/:id`                                      | Borrar mensaje                                                                                                 |
| `POST`             | `/api/messages/:id/reactions`                            | Alternar reacción                                                                                              |
| `POST`             | `/api/workspaces/:id/files`                              | Subir archivo                                                                                                  |
| `GET`              | `/api/files/:id/content`                                 | Ver o descargar archivo con permisos de canal, MIME inline seguro y `Range` (`206`/`416`)                      |
| `GET`              | `/api/workspaces/:id/search`                             | Búsqueda global FTS5 (`q`, `type`, `channelId`, `authorId`, `from`, `to`)                                      |
| `GET`              | `/api/workspaces/:id/saved`                              | Guardados privados (`q`, `tag`) con etiquetas disponibles                                                      |
| `POST`             | `/api/workspaces/:id/agents`                             | Crear agente y devolver su token (admin)                                                                       |
| `GET`              | `/api/workspaces/:id/agents`                             | Listar agentes con presencia                                                                                   |
| `GET`              | `/api/workspaces/:id/agents/activity`                    | Agentes, aprobaciones pendientes y auditoría                                                                   |
| `PATCH`            | `/api/workspaces/:id/agents/:agentId`                    | Editar perfil, canales, `testMode`, `limits` o `approvalRules` (admin)                                         |
| `POST`             | `/api/workspaces/:id/agents/:agentId/token`              | Rotar token del agente (admin)                                                                                 |
| `GET`              | `/api/channels/:id/approvals`                            | Aprobaciones pendientes del canal                                                                              |
| `POST`             | `/api/approvals/:id/decide`                              | Decidir una aprobación (miembro del canal)                                                                     |
| `POST`             | `/api/agent-turns/:id/cancel`                            | Cancelar un turno en curso                                                                                     |
| `GET`              | `/api/channels/:id/forum/topics`                         | Listar temas (`q`, `tag`, `state`, `authorId`, `sort`)                                                         |
| `POST`             | `/api/channels/:id/forum/topics`                         | Crear tema y mensaje raíz                                                                                      |
| `GET`              | `/api/channels/:id/forum/audit`                          | Auditoría del foro (moderadores)                                                                               |
| `PATCH`            | `/api/channels/:id/forum`                                | Cambiar permiso de publicación (moderadores)                                                                   |
| `GET`              | `/api/forum/topics/by-message/:messageId`                | Localizar el tema de un mensaje                                                                                |
| `GET`              | `/api/forum/topics/:id`                                  | Detalle: tema, mensaje inicial, respuestas y permisos                                                          |
| `PATCH`            | `/api/forum/topics/:id`                                  | Editar título y etiquetas                                                                                      |
| `DELETE`           | `/api/forum/topics/:id`                                  | Borrar tema completo                                                                                           |
| `PATCH`            | `/api/forum/topics/:id/state`                            | Abrir, resolver o cerrar el tema                                                                               |
| `POST`             | `/api/forum/topics/:id/replies/:messageId/accept`        | Aceptar o quitar solución                                                                                      |
| `POST`             | `/api/forum/topics/:id/replies/:messageId/pin`           | Fijar o quitar respuesta fijada                                                                                |
| `POST`             | `/api/forum/topics/:id/subscription`                     | Suscribirse o silenciar el tema                                                                                |
| `POST`             | `/api/forum/topics/:id/move`                             | Mover el tema a otro foro                                                                                      |
| `GET`              | `/api/workspaces/:id/automations`                        | Resumen de reglas, ejecuciones, auditoría y límites (filtrado por permisos)                                    |
| `POST`             | `/api/workspaces/:id/automations`                        | Crear regla (admin)                                                                                            |
| `POST`             | `/api/workspaces/:id/automations/preview`                | Simular regla sin ejecutar acciones (admin)                                                                    |
| `GET`              | `/api/workspaces/:id/automations/:ruleId/runs`           | Historial de ejecuciones de una regla                                                                          |
| `PATCH`            | `/api/workspaces/:id/automations/:ruleId`                | Editar regla (admin)                                                                                           |
| `POST`             | `/api/workspaces/:id/automations/:ruleId/toggle`         | Activar o pausar regla (admin)                                                                                 |
| `POST`             | `/api/workspaces/:id/automations/:ruleId/duplicate`      | Duplicar regla pausada (admin)                                                                                 |
| `DELETE`           | `/api/workspaces/:id/automations/:ruleId`                | Borrar regla e historial (admin)                                                                               |
| `GET`              | `/api/workspaces/:id/notifications`                      | Preferencias, palabras clave, overrides y bandeja con contadores                                               |
| `GET`              | `/api/workspaces/:id/notifications/summary`              | Resumen único de avisos no leídos desde `since` (`total`, tipos y canales)                                     |
| `PATCH`            | `/api/workspaces/:id/notifications/preferences`          | Modo del espacio, horario de silencio con días y zona horaria, sonido y agentes silenciados (validados)        |
| `PUT`              | `/api/workspaces/:id/notifications/keywords`             | Reemplazar palabras clave propias                                                                              |
| `PUT`              | `/api/workspaces/:id/notifications/overrides`            | Ajustar un canal o tema de foro (`all`/`mentions`/`muted`/`null`)                                              |
| `POST`             | `/api/workspaces/:id/notifications/read-all`             | Marcar todas las notificaciones como leídas                                                                    |
| `POST`             | `/api/workspaces/:id/notifications/:notificationId/read` | Marcar o desmarcar un aviso como leído                                                                         |
| `PATCH`            | `/api/me/dnd`                                            | Activar o desactivar No molestar (`enabled`, `minutes` opcional o `null`, `until: 'tomorrow'` con `timezone`)  |

Los errores tienen la forma `{ "error": "...", "code": "..." }`. Los códigos HTTP habituales son 400, 401, 403, 404, 409, 413, 429 y 500.

## 6. Tiempo real

El cliente abre `/ws` con la cookie de sesión (por `wss://` cuando la página es HTTPS). Antes de autenticar se comprueba el `Origin`: si no es el mismo origen, `NEXO_PUBLIC_URL` ni un origen de `NEXO_CORS_ORIGINS`, el socket se cierra con `4403`. El hub mantiene:

- Usuarios conectados y sus sockets.
- Suscripción por espacio y por canal.
- Presencia en línea.
- Indicadores de escritura con caducidad.

Eventos del servidor:

- `hello`: presencia inicial.
- `presence.changed`: alguien entra o sale.
- `message.created`, `message.updated`, `message.deleted`.
- `message.reactions`.
- `message.saved`: un guardado cambió (incluye `saved`, `tag` y `note`).
- `typing.started`, `typing.stopped`.
- `workspace.refresh`: cambió la estructura del espacio.
- `forum.refresh`: cambió un foro o un tema (el cliente recarga la lista/detalle visible).
- `member.updated`: cambió un perfil.
- `agents.refresh`: cambió la lista o presencia de agentes.
- `agent.turn`, `agent.turn.delta`, `agent.turn.finished`: estado, texto en streaming y fin de un turno de agente.
- `agent.approval`: aprobación nueva o resuelta.
- `automations.refresh`: cambió una regla o su historial.
- `automation.notification`: una regla avisó a una persona.
- `notification.created`: aviso nuevo para una persona, con `system` calculado en servidor (`false` si No molestar u horario de silencio están activos).
- `notifications.refresh`: cambió la bandeja o las preferencias de notificaciones.
- `workspace.access_revoked`: la persona fue expulsada o suspendida (`reason`: `removed` o `suspended`); el cliente cierra modales, limpia el espacio activo y recarga sus espacios.
- `favorites.updated`: cambiaron los favoritos de una persona (la propia sesión los actualiza en servidor).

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
- Antes de crear un turno comprueba los límites de turnos (hora/día): si alguno está agotado publica un aviso una vez por ventana y no crea el turno. Durante el turno aplica el timeout y, cuando el adaptador informa uso, corta si se superan tokens o coste diarios. Los avisos se emiten como mensajes normales y se auditan (`limit.reached`, `turn.timeout`).
- `context.ts` marca el historial y el mensaje actual como contenido no confiable, neutraliza intentos de inyección detectados por `security.ts` y añade el aviso de seguridad y la instrucción de modo de prueba cuando aplica.
- En `session/request_permission`, `AgentManager` resuelve la política (canal concreto > todos; kind > `*` > `other`; por defecto `always`). Con política `never` concede y audita `approval.auto_allowed`; con `always` pide aprobación humana; con `outside_test` pide aprobación fuera del modo de prueba y dentro aplica la simulación. En modo de prueba, toda herramienta con efecto distinta de `read`/`search`/`think` acaba rechazada para el agente, con vista previa `test.simulated` y, si la política es `always`, con una aprobación marcada `simulated`.
- Las menciones a otros agentes dentro de la respuesta de un agente no encolan turnos nuevos: se auditan como `security.cross_agent_blocked`. Las menciones de personas siguen activando a varios agentes.
- Los permisos pendientes solo los resuelven miembros del canal; al cancelar o desconectarse el agente se responden como `cancelled`.
- Cada paso relevante (conexión, turno, herramienta, aprobación, cancelación, límite, simulación, seguridad) se escribe en `agent_audit`.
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
- Apariencia (tema, acento, densidad y tamaño de letra del chat): `lib/appearance.ts` valida y resuelve los valores, `applyAppearance` fija `data-theme`, `data-accent`, `data-density`, `data-chat-font`, `color-scheme` y `meta[name=theme-color]`, y guarda una caché en `localStorage`; la fuente de verdad es `user.appearance` del servidor. `apps/web/index.html` aplica la caché antes del primer pintado para evitar destellos y `main.tsx` la sella al arrancar; si el valor local falta o está corrupto se usa el del servidor. El modal perezoso `AppearanceModal` (`appearance.css`) ofrece vista previa en vivo, «seguir al sistema» y toggles rápidos en `App.tsx`, que guarda de forma optimista con `PATCH /api/me/appearance` y revierte si falla. Los temas y acentos viven en `tokens.css`; `pnpm contrast:check` verifica 2.580 pares con WCAG AA y ninguna hoja de estilos fuera de `tokens.css` contiene colores literales.

La caché permite cambiar de canal sin volver a pedir todo. Al abrir un canal se marca leído y se cargan mensajes si hace falta.

En canales de tipo foro, `App.tsx` renderiza `ForumView` (carga perezosa) con estado propio: lista de temas, filtros, orden, búsqueda, tema abierto, respuesta citada, edición/movimiento y modal de ajustes con auditoría. La vista se refresca cuando llega `forum.refresh` o un evento `message.*` del foro activo; los turnos de agente del canal se pasan completos para poder mostrar streaming dentro de cada tema. La búsqueda, la actividad y los guardados abren el tema correspondiente con `forumTopicForMessage`.

Los paneles de **administración** (`WorkspaceAdminPanel`, con `admin.css`) y **perfil** (`ProfileModal`, con `profile.css`) también se cargan con `React.lazy` y `Suspense`: el primero se abre desde la barra lateral, la paleta o el botón de administrar y el segundo desde el pie del perfil; ambos reciben los datos y callbacks de `App.tsx`. `EmojiProvider` carga los emojis del espacio desde el bootstrap y los expone a `MessageItem`, `EmojiPicker` y al texto enriquecido. Los favoritos viven en el servidor por persona y espacio: `App.tsx` los lee del bootstrap, alterna con `PUT/DELETE /api/workspaces/:id/favorites/:channelId`, reordena con `PUT /api/workspaces/:id/favorites` y aplica el orden en la barra lateral; `handleAccessRevoked` limpia el espacio activo y muestra el estado vacío si no quedan espacios. Los paneles de **búsqueda global**, **guardados**, **marcador**, **nota**, **listas** y **programados** se cargan con `React.lazy` y se abren desde la cabecera del canal, la paleta, el tema de foro o la barra lateral. `App.tsx` mantiene el estado del panel, la ruta SPA (`/m/:id`, `/notes/:id`, `/lists/:id`, `/forum/topics/:id`), el enrutado de clics en enlaces internos y el atajo `Ctrl/Cmd+Shift+F`. La bandeja (`NotificationInbox`) y las preferencias (`NotificationsPanel`) también son perezosas y se abren desde la barra lateral, la paleta o el pie del perfil; los avisos se actualizan con `notification.created` y `notifications.refresh`, se agrupan por canal consecutivo en `lib/notifications.ts` y la última marca de lectura por persona y espacio vive en `localStorage` (`nexo.notifications.lastSeen.<userId>.<wsId>`). Los avisos de una misma conversación se agrupan en `createNotificationBatcher` (1,5 s desde el último mensaje) y producen una sola notificación del sistema (`systemNotificationForGroup`), un solo sonido si está permitido y ningún toast duplicado; el clic marca el grupo como leído y abre el canal y el mensaje exacto. Los niveles efectivos (`effectiveNotificationMode`) se comparten entre el menú del canal, el menú del espacio, los ajustes y los contadores; `applyIncomingUnread` mantiene contadores y punto de menciones al instante y `updateAppBadge` refleja el total sin leer en el icono y el título (App Badge API en navegador; `setBadgeCount`/`setOverlayIcon` con un mapa de píxeles 32×32 en Tauri). `lib/sounds.ts` sintetiza patrones por tipo con Web Audio API y `lib/desktop.ts` registra la acción **Marcar como leído**; en Tauri, `showDesktopNotification` usa `onAction` del plugin de notificaciones y guarda el manejador por `nexoNotificationId`. En reconexión o vuelta tras más de un minuto, `checkMissedSummary` pide un único resumen y muestra un solo toast (y como máximo una notificación del sistema si está permitido). `SearchPanel` consulta la API con filtros y navega resultados con teclado; `SavedPanel` y `BookmarkModal` gestionan etiqueta, nota y privacidad. `ChatView` recibe `unreadMarkerSeq`, `unreadCount` y `onLoadUnread`, muestra la barra de salto y el separador «Nuevo», y guarda en `localStorage` un ancla `{messageId, offset}` por persona, espacio y canal. `lib/realtime-bus.ts` comparte el WebSocket entre `App` y `NotePanel` para unir/abandonar notas, enviar operaciones y presencia y recibir `note.*`. `NotePanel` pinta cursores remotos con un espejo del textarea y muestra quién mira o escribe; `ListsPanel` abre el editor en un modal ancho con filtro/orden en servidor; `ScheduledPanel` tiene pestañas de mensajes y recordatorios; `RemindModal` crea recordatorios rápidos o con fecha concreta.

Las **llamadas** viven en `CallManager` (memoria del proceso, sin tabla nueva) y se señalan por el mismo WebSocket `/ws` con oferta/respuesta SDP y candidatos ICE entre participantes. El cliente abre `CallRoom` con `React.lazy` solo al entrar o volver a una llamada; mantiene una conexión `RTCPeerConnection` por persona con tres transceptores fijos (audio, cámara y pantalla) y `replaceTrack` para activar o quitar pistas sin renegociar. El recién llegado inicia las ofertas a quienes ya estaban; el resto espera la oferta. `App.tsx` guarda las llamadas activas en `callsByChannel`, derivada de `GET /api/calls` y de `call.state`, y pinta el aviso en el canal, el botón de la cabecera y los estados «En llamada» de barra lateral, personas y mensajes. `CallRoom` usa `lib/realtime-bus.ts` para `call.joined/state/signal/error`; el tono de entrada, el indicador de quién habla (análisis de volumen con WebAudio) y la pantalla compartida destacada son locales al navegador. Al quedarse la llamada sin participantes, el servidor publica un mensaje normal con duración y nombres usando `createMessage` y emite `call.state` con `null`. El detalle de protocolo, límites, coturn y pruebas está en [CALLS.md](CALLS.md).

## 9. Seguridad

- Cookies `HttpOnly` y `SameSite=Lax`; no hay token en `localStorage`.
- `scrypt` para contraseñas; hash de token para sesiones.
- Comprobación de pertenencia en cada ruta de espacio, canal, mensaje, archivo y búsqueda.
- Archivos servidos con `Content-Disposition` y MIME seguro: solo imágenes raster permitidas, PDF, audio, vídeo y texto/CSV como `text/plain` o `text/csv` UTF-8; HTML, SVG y tipos no soportados van como `application/octet-stream` y `attachment`; texto/CSV de más de 256 KB también se descarga. Las peticiones con `Range` se validan y acotan (206 o 416).
- CSP, `X-Content-Type-Options`, `X-Frame-Options` (`DENY` general y `SAMEORIGIN` solo en `/api/files/` para el visor PDF), `Referrer-Policy` y `Permissions-Policy` (`camera=(self), microphone=(self), display-capture=(self), geolocation=()`).
- Límite de cuerpo (1 MB), archivos (10 MB) y peticiones (1.200/minuto por proceso).
- Validación de entrada con Zod.
- Tokens de agente `nexo_ag_…` con hash SHA-256, rotación que invalida el anterior y alcance limitado a los canales donde el agente es miembro.
- Aprobaciones humanas para permisos ACP, decisiones restringidas a miembros del canal, políticas por agente/canal y auditoría en `agent_audit`.
- Control de agentes: límites de turnos, tokens, coste y tiempo por turno; modo de prueba que impide ejecutar herramientas con efecto que pidan permiso; marcado y neutralización de contenido no confiable y bloqueo de menciones cruzadas entre agentes, con auditoría de cada hallazgo.
- Permisos de foro comprobados en cada ruta: lectura solo para miembros del canal, publicación según `post_permission`, moderación solo para `owner`/`admin`/creador del canal y auditoría de cada acción en `forum_audit`.
- Notas, listas, tarjetas de enlace, enlaces permanentes y búsqueda comprueban pertenencia al canal del visor; las operaciones de nota y la presencia se validan por WebSocket; programados y recordatorios solo son visibles y cancelables por su autor; borrar una lista requiere ser su creador o `owner`/`admin`.
- Guardados y marcadores son privados: toda consulta de `GET /api/workspaces/:id/saved` y `POST /api/messages/:id/save` se filtra por el usuario de la sesión, y el panel solo muestra los del usuario actual. La búsqueda global filtra por `channel_members` en la propia consulta y no devuelve mensajes borrados ni canales privados ajenos; las personas se restringen a miembros del canal cuando se filtra por canal.
- Administración: cada ruta de `routes/admin.ts` exige `owner`/`admin` (y las de roles, solo `owner`); el propietario no puede ser expulsado, suspendido ni degradado por otro; los administradores solo moderan a miembros; nadie cambia su propio rol ni se suspende o expulsa a sí mismo. Ocultar un botón en el cliente no sustituye la comprobación en servidor. El rol se vuelve a leer de la base en cada petición y la membresía suspendida se trata como inexistente.
- Imágenes: avatar, icono y emojis se validan por bytes mágicos (PNG, JPEG, GIF, WebP), no por extensión ni MIME declarado; se rechaza SVG. Los emojis se limitan a 128 KB y 100 por espacio y solo los administradores los crean o borran; el borrado elimina reacciones y archivo. Los archivos se sirven con MIME derivado del formato validado y `nosniff`.
- Canales privados y archivados: la pertenencia se comprueba antes de listar o abrir un canal privado (404 para ajenos), y un canal archivado rechaza mensajes y otras mutaciones (400) aunque el cliente las intente.
- Llamadas: solo entran miembros del canal o DM (los foros no admiten llamadas), un usuario solo puede estar en una llamada a la vez, la señalización se reenvía únicamente entre participantes de la misma llamada y el tope de 6 se aplica en el servidor; las señales SDP/ICE se validan y acotan. El medio viaja directo entre navegadores (WebRTC, cifrado con DTLS-SRTP); el servidor no graba ni almacena audio, vídeo o pantalla. Las credenciales TURN estáticas se sirven a usuarios autenticados, así que para producción conviene usar credenciales efímeras.
- Copias, exportación e importación: las copias manuales requieren `owner`/`admin`, las automáticas las lanza el planificador y la exportación ZIP es solo para `owner`; todas las rutas se auditan. La exportación excluye contraseñas, hashes, tokens de sesión y de agentes, invitaciones y sesiones. La importación exige una instalación vacía y valida el ZIP (sin cifrado, ZIP64, symlinks, duplicados ni rutas con escape), el esquema Zod estricto, las referencias y que los binarios coincidan exactamente con lo declarado; extrae a staging, mueve con creación exclusiva y revierte archivos si falla la transacción. `pnpm backup:restore` valida manifiesto, integridad, versión y tablas antes de pedir confirmación, y guarda una copia previa antes de reemplazar la base y `uploads/`.

Riesgos pendientes: sin CSRF token explícito (se apoya en `SameSite=Lax` y JSON), sin verificación de correo, sin auditoría de mensajes ni sesiones (sí de administración, foros, agentes y automatizaciones), sin antivirus y sin cifrado en reposo. Las llamadas activas viven en memoria de un solo proceso y se pierden si el servidor se reinicia; no hay grabación, transcripción, moderación de llamadas ni credenciales TURN efímeras. La defensa ante inyección se basa en patrones y marcado de contexto, no es una garantía; el modo de prueba no es una sandbox y no cubre acciones que un adaptador ejecute sin pedir permiso. Los topes de tokens y coste solo funcionan si el adaptador informa uso.

## 10. Rendimiento

- SQLite con WAL y transacciones cortas.
- Índices por canal, padre, secuencia y fecha.
- Bootstrap en una sola llamada.
- Caché por canal en el cliente.
- Envío optimista y reconciliación por `clientMsgId`.
- Búsqueda global con FTS5, vistas y triggers de sincronización, tokens con prefijo, ranking `bm25` y hasta 10 resultados por tipo; se mide `tookMs`. Medido con 10.000 mensajes: p50 3,85 ms y p95 4,14 ms en local.
- Fuentes locales, sin peticiones a terceros.
- CSS propio, sin framework de componentes.
- Paneles nuevos (`SearchPanel`, `SavedPanel`, `BookmarkModal`, `NotePanel`, `ListsPanel`, `ScheduledPanel`, `RemindModal`, `AutomationsPanel`, `AutomationEditor`, `NotificationInbox`, `NotificationsPanel`, `WorkspaceAdminPanel`, `ProfileModal`), visor de archivos (`FileViewer`) y sala de llamadas (`CallRoom` con su CSS) con carga perezosa; `discovery.css`, `automations.css`, `notifications.css`, `admin.css`, `profile.css` y `file-viewer.css` se cargan solo con sus paneles; `workspace.css` es global y ligero. Las miniaturas de imágenes y PDF solo montan su recurso al entrar en pantalla con `IntersectionObserver`. Presupuesto del bundle revisado a 258/57/315 KB gzip con justificación y medición en `docs/PLAN.md` y `AGENTS.md`.

## 11. Camino de escala

Cuando las pruebas de carga lo pidan:

1. Migrar a Postgres con tablas particionadas por espacio o fecha.
2. Mover presencia y caché a Valkey.
3. Servir archivos desde S3 compatible.
4. Indexar búsqueda en OpenSearch con filtros de permisos.
5. Separar gateway WebSocket y workers.
6. Añadir LiveKit (SFU) para llamadas grandes; la malla WebRTC actual y coturn opcional ya cubren grupos pequeños.
7. Migrar Canvas a Yjs + TipTap si la edición colaborativa necesita más precisión que el merge de texto por bloque actual.
8. Añadir una cola persistente para workflows.
9. Desplegar con Kubernetes/Helm y copias con recuperación a un punto en el tiempo.

La API y los eventos deben versionarse antes de separar servicios.

## 12. Pruebas

- `apps/server/test/api.test.ts`: registro, aislamiento, invitaciones, canales, mensajes, hilos, reacciones, no leídos, búsqueda y archivos; vistas previas con rangos HTTP, permisos de canal, MIME inline seguro y límites de texto.
- `apps/server/test/agents.test.ts`: identidad y tokens de agentes, permisos por canal, streaming, historial, aprobaciones, cancelación, cola, desconexión y reconexión; límites por hora/día, tokens, coste y timeout; modo de prueba con y sin aprobación simulada; políticas por canal y herramienta; inyección en mensaje, historial y archivo; bloqueo de mención cruzada.
- `apps/server/test/agent-security.test.ts`: patrones de inyección ES/EN, neutralización, delimitadores falsos, etiquetas y detección de menciones cruzadas.
- `apps/server/test/forums.test.ts`: listado/filtros/búsqueda y foros privados; respuestas con citas, reacciones, edición, adjuntos, solución, fijado, suscripción y cierre/reapertura; permisos, movimiento, borrado y auditoría; agentes respondiendo en temas con streaming y aprobaciones.
- `apps/server/test/notes.test.ts`: nota por canal y tema, edición concurrente con dos usuarios reales por WebSocket, presencia y cursores, versiones y restauración, permisos y tarjetas de enlace.
- `apps/server/test/lists.test.ts`: plantillas, columnas, filas, asignación, filtro, orden, comentarios, vencimiento, permisos y embeds.
- `apps/server/test/templates.test.ts`: migración v16, creación de espacios con las cuatro plantillas incluidas (canales, colores, permisos, notas y listas), empezar en blanco, omisión de canales repetidos y `#general` de respaldo, CRUD de plantillas del espacio y personales con permisos por rol y aislamiento, validación Zod y creación de canales desde plantilla con fijados, guía, permiso de escritura y bloqueo 403 a no administradores.
- `apps/server/test/calls.test.ts`: unirse/salir, actualizar silencio/cámara/pantalla, señalización oferta/respuesta/candidato y errores, tope de participantes, aviso de otra llamada, permisos de canal/foro, limpieza al desconectar, mensaje final con duración y participantes, cabecera `Permissions-Policy` y configuración ICE de coturn.
- `apps/server/test/search.test.ts`: búsqueda global en los cinco tipos, filtros y validaciones, permisos y canales privados, acentos, reindexado de notas/listas/foros; enlaces permanentes, tarjetas y privacidad; guardados privados con etiqueta/nota, búsqueda, eventos, límites y borrado; `firstUnreadSeq` y `aroundSeq`.
- `apps/server/test/search-perf.test.ts`: base temporal con 10.000 mensajes, índice FTS5 y 20 consultas HTTP; falla si el p95 de búsqueda supera 300 ms.
- `apps/server/test/scheduled.test.ts`: programados (entrega, cancelación, fallo), recordatorios (entrega y cancelación) y eventos en directo.
- `apps/server/test/automations.test.ts`: CRUD, permisos, vista previa, historial y auditoría; disparadores por mensaje (palabra, persona y etiqueta), foro, lista y horario; acciones de mensaje, aviso, mención a agente, tema y fila; anti-bucle y límite por minuto; aislamiento de canales privados; agente en modo de prueba, con aprobación y con límite alcanzado.
- `apps/server/test/notifications.test.ts`: helpers puros (tildes/mayúsculas, tipos de aviso, horario con días y zona, `@aquí`/`@canal`, «hasta mañana»); modos, overrides por canal y tema, palabras clave y lectura; hilos, foro y tema; silencio, No molestar, resumen, permisos, agentes silenciados en motor/contadores/actividad y migración v16.
- `apps/server/test/workspace-admin.test.ts`: permisos de administración, ajustes e icono con auditoría, invitaciones con caducidad/usos/revocación, roles y transferencia de propiedad, suspensión y expulsión con corte de acceso en directo, canales privados/públicos y política de creación, archivado de canales y foros en solo lectura, favoritos ordenables por persona, perfil/avatar/estado con caducidad y emojis personalizados con búsqueda, límites y borrado seguro.
- `apps/server/test/backup.test.ts`: copia manual consistente de base SQLite y `uploads/` con manifiesto y estado, permisos, auditoría, retención, fallo auditado, planificador automático, restauración real con el CLI (validación, confirmación `RESTAURAR`, cancelación, copia previa `pre-restore-*`, comprobación de base y archivos restaurados) y rechazo de copias corruptas o con manifiesto malicioso sin tocar la base actual.
- `apps/server/test/export-import.test.ts`: exportación de un espacio rico (canales, DM, hilos, foro con respuestas, notas y versiones, listas con celdas y comentarios, reacciones, fijados, guardados, adjunto, avatar, emoji, icono y agente) con JSON reimportable y binarios, verificación de ausencia de contraseñas/hashes/tokens/sesiones/invitaciones, permisos de exportación, importación en instalación vacía recuperando todo (incluido propietario por correo y cuenta nueva alternativa), búsqueda FTS y rechazo de ZIP corruptos, formato/versión incorrectos, campos secretos inesperados, rutas con escape o absolutas, archivos extra o ausentes y espacios no vacíos.
- `apps/server/test/support.ts`: utilidades de integración con servidor real y clientes WebSocket.
- `packages/acp/test/*`: peer, cliente y agente en memoria, framing, puente WS↔stdio con un agente fixture, token rechazado y caída del agente.
- `apps/demo-agent/test/*`: intenciones, extracción de notas y resumen del agente demo.
- `apps/web/src/lib/format.test.ts`: formato, menciones, texto enriquecido y fechas.
- `apps/web/src/lib/file-preview.test.ts`: clasificación de tipos y MIME seguro, límites de texto, parseo CSV con comillas/delimitadores/límites, contador de páginas PDF, tiempos, zoom y URLs de PDF.
- `apps/web/src/lib/forum.test.ts`: etiquetas, moderadores, filtros de consulta y utilidades del foro.
- `apps/web/src/lib/agents.test.ts`: formato de avisos de límite y uso de agentes.
- `apps/web/src/lib/notes.test.ts`: merge de texto, convergencia de dos clientes y operaciones de bloques.
- `apps/web/src/lib/lists.test.ts`: opciones, fechas, vencimiento, valores de celda, orden local y query.
- `apps/web/src/lib/schedule.test.ts`: fechas locales, opciones rápidas y etiquetas de estado.
- `apps/web/src/lib/app-links.test.ts`: parseo de rutas y query de enlaces internos, incluido `/m/:id`.
- `apps/web/src/lib/search.test.ts`: tipos y etiquetas de búsqueda, rangos hoy/esta semana/rango personalizado y agrupación de resultados.
- `apps/web/src/lib/notifications.test.ts`: agrupación de avisos consecutivos del mismo canal y batcher, resumen y título/cuerpo de la notificación del sistema, niveles efectivos, señales de mención y palabras clave, contadores con punto de menciones, filtros y gating del sistema con No molestar y días de silencio.
- `apps/web/src/lib/sounds.test.ts` y `desktop.test.ts`: patrones de sonido por tipo y silencio total; píxeles del icono de overlay del badge y puente de notificaciones/acciones de escritorio.
- `apps/web/src/lib/status.test.ts`, `favorites.test.ts` y `rich.test.ts`: estado activo/caducado y formato de caducidad, orden de favoritos con mover arriba/abajo, y tokens `:emoji:` sin confundir horas ni texto normal.
- `apps/web/src/lib/calls.test.ts`: temporizador, diferencia de participantes (entradas, salidas y avisos), tope, aviso de otra llamada y mensajes de error de micrófono/cámara/pantalla.
- `apps/web/src/lib/updates.test.ts`: tamaño, notas Markdown, URL de release, fecha, porcentaje de progreso, versión pospuesta, errores del puente, transiciones de estado y render de `UpdateModal` y de la sección de actualizaciones de Ajustes.
- `apps/web/src/lib/appearance.test.ts`: validación y resolución de apariencia, caché local, aplicación de tokens y render del selector.
- `apps/web/src/lib/templates.test.ts`: catálogo de plantillas incluidas, separación por tipo, vista previa de espacio y canal (incluido `#general` y canales omitidos), normalización de nombres y choques, borradores de creación, conversión de fijados, editor y resúmenes, y render de las vistas previas.
- `pnpm typecheck`: tipos en todo el monorepo.
- `pnpm build`: compilación de shared, acp, demo-agent, servidor y cliente.
- `pnpm perf` y `pnpm perf:agents`: medición de latencias del servidor (incluidos foros, notas, listas, programados y recordatorios) y de agentes por ACP.
- La verificación es local: `pnpm check` (o `pnpm verify`) ejecuta lint, tipos, pruebas, build, presupuesto del bundle y mediciones; el hook opcional `.githooks/pre-commit` permite ejecutarla antes de cada commit.

## 13. Decisiones relacionadas

- [ADR 0001: local primero con SQLite](DECISIONS/0001-local-first-sqlite.md)
- [Plan de producto](PLAN.md)
- [Matriz de paridad](PARITY.md)
