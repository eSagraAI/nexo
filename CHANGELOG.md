# Cambios de Nexo

## Sin publicar — 2026-12-17

### Corregido — verificación del acceso remoto

- Aviso de conexión no segura probado en la interfaz real: `CallRoom` acepta una prop opcional `location` (en la app usa `window.location`) y `apps/web/src/components/CallRoom.test.ts` renderiza el componente `CallRoom` con `react-dom/server`. Comprueba que en `http://nexo.example.com` aparece `call-insecure-warning` con el texto de que cámara y micrófono pueden no estar disponibles, y que no aparece en `https://nexo.example.com`, `https://nexo.tudominio.com`, `http://localhost`, `http://127.0.0.1` ni `http://[::1]`.
- `NEXO_ICE_EXTRA_CANDIDATES` admite ahora IPs (como antes) o URLs ICE (`stun:`, `stuns:`, `turn:`, `turns:`). `lib/calls.ts` añade `buildCallIceConfig` y `openPeerConnection`: las URLs extra se añaden a `iceServers` del `RTCPeerConnection` (sin duplicar URLs) y solo las IPs se usan como candidatos `host` alternativos. `CallRoom` usa esas funciones; `remote-check.mjs`, `.env.example`, `docs/REMOTE.md`, `docs/CALLS.md` y la prueba de servidor se actualizaron. `calls.test.ts` comprueba con una fábrica de conexión que las URLs extra llegan a `iceServers` de la conexión y que las IPs quedan separadas.
- Enlaces de README a `docs/REMOTE.md` y `docs/CALLS.md` verificados contra sus anclas; corregido el enlace de `docs/CALLS.md` a la sección de combinación con coturn (`#3-combinar-cloudflare-tunnel-o-funnel-con-coturn`).
- Verificación manual con el servidor construido en `127.0.0.1:4012` (`NEXO_TRUSTED_PROXIES=127.0.0.1,::1`, `NEXO_PUBLIC_URL=https://nexo.example.com`): `GET /api/config` devolvió la URL pública; el registro con `CF-Connecting-IP`, `X-Forwarded-For` y `X-Forwarded-Proto: https` desde loopback emitió cookie `HttpOnly; Secure; SameSite=Lax`; CORS del origen público devolvió las cabeceras correctas; `pnpm remote:check` salió con 0 («LISTO») con configuración válida y con 1 cuando faltaba `NEXO_TRUSTED_PROXIES`, cuando la URL pública era `http://` o cuando el proxy era inválido.

### Añadido — acceso remoto con Cloudflare Tunnel y Tailscale

- `apps/server/src/remote.ts`: normalización de IPs y CIDR (IPv4/IPv6, alias `loopback`), resolución de proxies de confianza, IP real del cliente (`CF-Connecting-IP` solo desde proxy confiable; si no, `X-Forwarded-For` recorrido de derecha a izquierda saltando proxies confiables), protocolo real desde `X-Forwarded-Proto`, host público, normalización de `NEXO_PUBLIC_URL` y orígenes CORS, y detección de IP `100.x`/Tailscale.
- Configuración nueva: `NEXO_TRUSTED_PROXIES`, `NEXO_PUBLIC_URL`, `NEXO_CORS_ORIGINS` y `NEXO_ICE_EXTRA_CANDIDATES`; `COOKIE_SECURE` acepta `auto` (por defecto: `Secure` solo si la petición es HTTPS real), `true` o `false`. `loadConfig` carga `.env` con `process.loadEnvFile` sin sobrescribir variables de entorno ya definidas.
- Hook `onRequest` en `app.ts`: sobrescribe `request.ip`, `request.ips`, `request.protocol` y `request.host` con el contexto remoto, aplica CORS con preflight 204/403, y el limitador usa `keyGenerator` con la IP real del cliente para que nadie falsifique cabeceras. Las cookies de sesión y logout usan `Secure` según la petición; `/ws` valida el `Origin` permitido y cierra con código `4403` si no lo es (el cliente no reconecta en `4401`/`4403`).
- `GET /api/config` (público) devuelve `{ publicUrl }`; `GET /api/invites/:code` incluye `inviteUrl` absoluto. El cliente usa `lib/public-url.ts` para invitaciones, enlaces permanentes, notas y temas, con `NEXO_PUBLIC_URL` o el origen del navegador.
- Llamadas: el servidor añade un candidato ICE `host` con la IP `100.x` del emisor cuando su WebSocket entra por Tailscale; `GET /api/calls/config` devuelve `extraIceCandidates` con `NEXO_ICE_EXTRA_CANDIDATES` y el cliente añade candidatos `host` alternativos con esas IPs (`extraIceCandidatesForHost`, `replaceIceCandidateHost`). `CallRoom` muestra un aviso de conexión no segura (`call-insecure-warning`) en `http://` fuera de localhost.
- `scripts/remote-check.mjs` y `pnpm remote:check`: valida proxies/CIDR, URL pública HTTPS, cookies, CORS, candidatos ICE, TURN, `.env`, servidor local en marcha y presencia de `cloudflared`/`tailscale`; sale con código 1 si hay errores.
- Guía nueva [docs/REMOTE.md](REMOTE.md) con Cloudflare Tunnel (túnel rápido `trycloudflare` solo para pruebas y túnel con dominio), Tailscale Serve/Funnel, variables por caso, combinación Tailscale + coturn, comprobaciones, seguridad y solución de problemas; actualizados README, `docs/CALLS.md`, arquitectura, paridad, hoja de ruta, `.env.example` y este changelog.
- Pruebas nuevas: `apps/server/test/remote.test.ts` (9 pruebas de proxies de confianza, cabeceras reenviadas y falsificadas, `CF-Connecting-IP`, `X-Forwarded-For`, URL pública y enlaces, cookies `Secure`, CORS/preflight, WebSocket con origen permitido/rechazado, limitador por IP real, configuración ICE extra y candidato Tailscale automático); `calls.test.ts` actualizado; pruebas del cliente ampliadas en `calls.test.ts` y `public-url.test.ts`. Totales: 89 pruebas de servidor (14 archivos) y 66 de cliente (16 archivos); `pnpm check` completo en verde.
- Bundle: 203,11 KB JS (681,35 KB sin comprimir), 41,09 KB CSS (204,86 KB sin comprimir) y 244,20 KB JS+CSS gzip; presupuesto 205/42/247 KB sin cambios, con margen de 1,89/0,91/2,80 KB. El incremento del cliente es +0,83 KB JS y +0,02 KB CSS gzip respecto al hito de administración; justificación en `docs/PLAN.md` y README.
- Prueba manual del build real (17 de diciembre de 2026, `127.0.0.1:4011`, datos temporales, `NEXO_TRUSTED_PROXIES=127.0.0.1,::1`, `NEXO_PUBLIC_URL=https://nexo.example.com`, `NEXO_CORS_ORIGINS=https://app.example.com`, `NEXO_ICE_EXTRA_CANDIDATES=100.101.102.103`): `GET /api/config` devolvió `{"publicUrl":"https://nexo.example.com"}`; el preflight desde `https://app.example.com` respondió 204 con `Access-Control-Allow-Origin`/`Credentials`, y desde `https://evil.example` 403 sin cabeceras CORS; el registro con `CF-Connecting-IP` y `X-Forwarded-Proto: https` desde loopback confiable emitió `Set-Cookie: HttpOnly; Secure; SameSite=Lax`; la invitación devolvió `https://nexo.example.com/invite/…`; `/api/calls/config` incluyó `extraIceCandidates`; y `pnpm remote:check` contra el servidor en marcha salió con código 0 y «LISTO para ir detrás de un túnel». No se probaron túneles reales de Cloudflare ni Tailscale Serve/Funnel en esta máquina (requieren cuenta/red y activar el servicio), ni llamadas reales entre dos redes distintas.

### Añadido — administración y personalización del espacio

- Migración SQLite v10: perfil y estado (`users.bio`, `avatar_key`, `avatar_mime`, `avatar_updated_at`, `status_expires_at`), ajustes del espacio (`workspaces.color`, `description`, `allow_member_channel_creation`, icono, `updated_at`), suspensión (`workspace_members.suspended_at`, `suspended_by`), archivado de canales (`channels.archived_at`, `archived_by`) y tablas `workspace_invites`, `workspace_audit`, `channel_favorites` y `custom_emojis`.
- Panel **Administrar espacio** (`WorkspaceAdminPanel`, carga perezosa y `admin.css`) con seis pestañas accesibles por teclado (flechas, Inicio, Fin): Ajustes, Miembros, Invitaciones, Canales, Emojis y Auditoría. Solo `owner`/`admin` lo abren y el servidor comprueba el rol en cada ruta; las acciones quedan en `workspace_audit`.
- Ajustes del espacio: nombre, descripción, color `#RRGGBB`, icono raster (PNG/JPEG/GIF/WebP por bytes mágicos, 1 MB, con quitar) y política de creación de canales para todos o solo administradores. La API de creación de canales aplica la política (403 para miembros cuando está restringida).
- Invitaciones gestionadas: `GET/POST/DELETE /api/workspaces/:id/invites`, etiqueta, caducidad opcional (horas personalizadas hasta 8760), máximo de usos (1–10 000), estados activa/agotada/caducada/revocada, copiar enlace y revocación inmediata; el código antiguo del espacio se conserva como invitación por defecto. Un enlace revocado, agotado o caducado devuelve 404.
- Miembros: lista con rol, presencia, estado y suspensión; cambio de rol y transferencia de propiedad (solo dueño), suspensión/reactivación y expulsión (dueño/admin, con protección del propietario y de otros administradores y sin autogestión). Expulsar o suspender limpia el acceso al momento: membresía tratada como inexistente, favoritos y membresías de canal borrados al expulsar, `workspace.access_revoked` por WebSocket, estado «No tienes acceso a ningún espacio» en el cliente y 404 en bootstrap, canales y mensajes.
- Canales: creación pública/privada/foro según política; archivar y desarchivar (`POST /api/channels/:id/archive` y `/unarchive`) con modo solo lectura en chat y foros (banner, sin compositor y 400 del servidor ante envíos), sección **Archivados** en la barra lateral. Favoritos por persona guardados en servidor (`channel_favorites`, `PUT/DELETE /api/workspaces/:id/favorites/:channelId` y `PUT /api/workspaces/:id/favorites` para reordenar) con flechas ↑/↓ y evento `favorites.updated`.
- Perfil y estado: `PATCH /api/me` con nombre visible, cargo y biografía (160); avatar raster de 2 MB (`POST/DELETE /api/me/avatar`, `GET /api/users/:id/avatar`); estado con emoji, texto (60) y caducidad opcional, visible en barra lateral, Personas, mensajes y tarjeta de perfil, y ocultado automáticamente al caducar. `ProfileModal` y `profile.css` con carga perezosa.
- Emojis personalizados: subida y borrado por administradores, validación real de formato (PNG/JPEG/GIF/WebP, sin SVG), 128 KB por archivo y 100 por espacio, nombre normalizado único, búsqueda en el selector, uso en reacciones y en el texto con `:nombre:` (solo se sustituyen tokens existentes) y borrado seguro que elimina reacciones, archivo y emite actualización al espacio.
- Cliente web: `EmojiProvider`, `EmojiPicker` con búsqueda y emojis del espacio, `StatusChip` y `WorkspaceMark`, `lib/status.ts`, `lib/favorites.ts`, `lib/rich.ts` y `lib/emoji-context.ts`; `Sidebar` con favoritos ordenables, archivados, acceso de administración y estado; `ChatView`/`ForumView` con banner de archivado; `Modal` con trampa de foco `Tab`/`Shift+Tab`; estilos `admin.css`, `profile.css` y `workspace.css`.
- Pruebas nuevas: 12 de integración en `apps/server/test/workspace-admin.test.ts` y 11 unitarias en `apps/web/src/lib/status.test.ts`, `favorites.test.ts` y `rich.test.ts`; el servidor queda en 80 pruebas y el cliente en 58.
- Presupuesto del bundle revisado a 205/42/247 KB gzip con justificación en `docs/PLAN.md` y README; medido: 202,28 KB JS, 41,07 KB CSS y 243,35 KB total (gzip), con `WorkspaceAdminPanel` (7,80 KB JS + 2,05 KB CSS) y `ProfileModal` (2,92 KB JS + 0,38 KB CSS) en trozos perezosos.
- Prueba manual con dos cuentas reales (Alice y Bob) en sesiones aisladas contra el build de producción: ajustes e icono con auditoría, invitación de 1 uso con caducidad consumida y otra revocada (404), perfil/avatar/estado visible en barra lateral, Personas y mensajes, emoji `:sonrisa:` subido, usado en mensaje y reacción y borrado con limpieza de reacciones y archivo (404), canal privado invisible y 403/404 para Bob, canal público con unión, favoritos reordenados y persistentes, archivado en solo lectura y desarchivado, suspensión y expulsión con corte de acceso en directo, re-invitación como miembro sin permisos de creación ni administración (403), y navegación con teclado (flechas, foco atrapado y `Esc`). Capturas revisadas en escritorio y móvil en `docs/screenshots/`.

## Sin publicar — 2026-12-16

### Añadido — notificaciones

- Migración SQLite v9: `users.dnd_until`, `notification_preferences`, `notification_keywords`, `notification_overrides` y `notifications` con índices por espacio, persona, canal y fecha.
- Motor `NotificationEngine` (`apps/server/src/notifications.ts`) y rutas `/api/workspaces/:id/notifications*` más `PATCH /api/me/dnd`: preferencias por persona (todo, solo menciones y respuestas a mis hilos, nada), ajustes por canal y por tema de foro (todo, solo menciones, silenciado) con prioridad tema > canal > modo global, y palabras clave propias (hasta 30) que avisan aunque el canal esté silenciado, sin distinguir tildes ni mayúsculas y con límites de palabra.
- Evaluación de avisos en mensajes, hilos, foros, programados y automatizaciones: prioridad mención > respuesta a hilo > palabra clave > canal/DM; los DM cuentan como aviso directo en los modos generales; los avisos se guardan siempre en la bandeja aunque el sistema esté silenciado.
- No molestar manual con duración opcional (30 min, 1 h, 4 h, 8 h, sin límite) y estado visible junto al nombre en barra lateral, personas y mensajes; horario de silencio con zona horaria (incluida la zona del navegador). El servidor calcula `system` en `notification.created` con reloj inyectable (`notificationNow`) y el cliente vuelve a comprobar `systemNotificationsAllowed` antes de mostrar un aviso del sistema.
- Centro de notificaciones dentro de Nexo: bandeja con leído/no leído, filtros de menciones, hilos y lo demás, contadores, salto al mensaje con resaltado, marcar todo como leído, actualización en directo, cierre con `Esc` y foco inicial en el botón de cerrar; agrupación de avisos consecutivos del mismo canal en tarjetas expandibles.
- Resumen único al volver sin conexión o reconectar: el servidor devuelve los avisos no leídos desde la última marca guardada en `localStorage` por persona y espacio, agrupados por canal; el cliente muestra un solo toast de 9 s con acción «Ver notificaciones» y, si está permitido, una única notificación del sistema. Se eliminó el aviso antiguo por cada `message.created` para no duplicar notificaciones.
- Notificaciones del sistema del navegador y de la app de Windows: respetan No molestar y el horario de silencio; al pulsarlas abren el mensaje concreto. En Tauri se registra `onAction` del plugin de notificaciones y se guarda el manejador por `nexoNotificationId`; en Windows el clic se informa mientras el aviso está en pantalla. Sin push ni correo externo.
- Cliente web: `NotificationInbox` y `NotificationsPanel` con `React.lazy`, `lib/notifications.ts`, `styles/notifications.css`, métodos nuevos en `api.ts`, accesos desde la barra lateral, la paleta de comandos y el pie del perfil, badge de no leídos, `Toasts` con acción opcional y estilos DND en `features.css` y `overlays.css`.
- Pruebas nuevas: 7 de integración en `apps/server/test/notifications.test.ts` (helpers puros, modos y overrides, palabras clave con tildes y mayúsculas, hilos/foro/tema, silencio con zona horaria, No molestar, resumen y permisos) y 4 unitarias en `apps/web/src/lib/notifications.test.ts` (agrupación, filtros, gating del sistema y textos de resumen); el servidor queda en 68 pruebas y el cliente en 47.
- Presupuesto del bundle revisado a 191/39/230 KB gzip con justificación en `docs/PLAN.md` y README; medido: 188,49 KB JS, 37,66 KB CSS y 226,15 KB total (gzip), con `NotificationInbox` (2,82 KB JS) y `NotificationsPanel` (4,07 KB JS) en trozos perezosos y 2,13 KB de CSS propio.
- Prueba manual con dos cuentas reales (Alice y Bob) en navegadores aislados y sondeo WebSocket en vivo: canal silenciado con palabra clave sin tilde, agrupación y filtros de la bandeja, salto y marcado de lectura, No molestar visible para el otro usuario, `system: false` en No molestar y horario de silencio, `system: true` fuera de ellos, resumen único tras 10 minutos sin conexión y capturas revisadas en escritorio y móvil en `docs/screenshots/`.

### Añadido — automatizaciones

- Migración SQLite v8: tablas `automation_rules`, `automation_runs` y `automation_audit` con índices por espacio, regla y fecha.
- Motor `AutomationEngine` (`apps/server/src/automations.ts`) y rutas `/api/workspaces/:id/automations` para crear, previsualizar, editar, activar, pausar, duplicar, borrar y consultar reglas, historial y auditoría; solo `owner`/`admin` mutan y el resto de miembros ve el resumen filtrado por canales a los que pertenece.
- Disparadores: mensaje publicado con condiciones combinadas con `AND` (palabra, persona y etiqueta `#palabra`), tema de foro abierto, respuesta en un tema, fila añadida o actualizada de una lista, hora fija y cada día a una hora con zona horaria. Los disparadores de mensaje ignoran agentes, DM y foros.
- Acciones encadenadas: enviar mensaje a un canal, crear fila en una lista, abrir tema de foro, avisar a una persona (DM y evento `automation.notification`) y mencionar a un agente con contexto; plantillas con `{{autor}}`, `{{canal}}`, `{{texto}}`, `{{enlace}}`, `{{titulo}}`, `{{tema}}`, `{{lista}}`, `{{fila}}`, `{{fecha}}` y `{{disparador}}`; vista previa sin efectos antes de activar.
- Seguridad: menciones a agentes con los límites, modo de prueba y aprobaciones existentes; anti-bucle por cadena de reglas (máximo 5, con ejecución `skipped` y auditoría `run.loop_blocked`); límite de 10 ejecuciones por minuto por regla (las demás se registran como omitidas); historial con hora, resultado, pasos y error; auditoría `automation_audit`.
- Cliente web: panel **Automatizaciones** y editor visual por bloques (`AutomationsPanel` y `AutomationEditor`, ambos con `React.lazy`), estilos en `styles/automations.css`, `lib/automations.ts`, acceso desde la barra lateral y la paleta, eventos `automations.refresh` y `automation.notification`, y aviso de solo lectura para miembros.
- Pruebas nuevas: 7 de integración en `apps/server/test/automations.test.ts` que cubren CRUD, permisos, vista previa, cada disparador y acción, historial, auditoría, anti-bucle, límite por minuto, canales privados y agente en modo de prueba/aprobación/límite.
- Presupuesto del bundle revisado a 181/36/217 KB gzip con justificación en `docs/PLAN.md` y README; medido: 178,47 KB JS, 35,39 KB CSS y 213,86 KB total (gzip), con el trozo principal en 124,38 KB.
- Prueba manual con dos cuentas reales y agente demo local, capturas revisadas en escritorio y móvil en `docs/screenshots/` y documentación actualizada (README, ROADMAP, paridad, arquitectura, plan y este changelog).

### Añadido — notas, listas, programados y enlaces

- Migración SQLite v6: tablas `notes`, `note_versions`, `lists`, `list_columns`, `list_rows`, `list_cells`, `list_row_comments`, `scheduled_messages` y `reminders`; columnas `messages.embed_type`/`embed_id` y `scheduled_messages.embed_type`/`embed_id`.
- Notas colaborativas (Canvas) por canal, tema de foro y DM: documento JSON `{ blocks }` con bloques `heading1`, `heading2`, `paragraph`, `todo`, `bullet`, `numbered`, `code`, `quote`, `image`, `link` y `table`; panel lateral con edición por bloques, formato Markdown en línea, tablas simples e imágenes por URL.
- Edición concurrente: WebSocket `/ws` con `note.join`, `note.leave`, `note.op`, `note.presence`, `note.sync`, `note.replaced` y `note.version`; el servidor aplica merge de texto de tres vías (`baseText`, actual y entrante) por bloque, emite la operación canónica y difunde presencia con cursor y estado de escritura. El cliente pinta cursores remotos con espejo del textarea y muestra quién mira o escribe.
- Historial de versiones: instantáneas automáticas tras ~700 ms de inactividad y botón **Guardar versión**; panel **Historial** con vista previa y restauración (restaurar crea una versión nueva y emite `note.replaced`).
- Listas por canal: plantillas `blank`, `tasks`, `project` y `meeting`; columnas configurables de texto, persona, fecha, estado y etiqueta; creación, edición y borrado de columnas y filas; asignación a personas, filtro y orden en servidor, comentarios por fila y fecha de vencimiento con estados (vencida, hoy, mañana, futura). Borrar una lista requiere ser su creador o `owner`/`admin`.
- Inserción de vistas: el compositor permite adjuntar una nota o una lista como `embed` del mensaje; el servidor resuelve la tarjeta con permisos del visor y el chat la muestra.
- Mensajes programados a hora concreta y recordatorios sobre un mensaje: ticker del servidor (`schedulerIntervalMs`, 1 s por defecto), entrega reutilizando `createMessage`, eventos `scheduled.refresh` y `reminder.due`, panel **Programados** con pestañas de mensajes y recordatorios y cancelación.
- Enlaces internos: rutas SPA `/notes/:id`, `/lists/:id` y `/forum/topics/:id` (y query `?note=`, `?list=`, `?topic=`); al pegar un enlace en el chat el servidor genera `linkPreviews` con título y contexto y el cliente muestra tarjetas; los clics internos abren el panel o tema correspondiente.
- Cliente web: `NotePanel`, `ListsPanel`, `ScheduledPanel`, `RemindModal` y `ChatEmbeds` con carga perezosa; `lib/notes.ts`, `lib/lists.ts`, `lib/schedule.ts`, `lib/app-links.ts` y `lib/realtime-bus.ts`; estilos en `styles/features.css`; botones de nota, listas y programados en canales, temas de foro y barra lateral; menú **Recordarme** en mensajes y reloj de programación en el compositor.
- Pruebas nuevas: 8 de integración del servidor en `notes.test.ts`, `lists.test.ts` y `scheduled.test.ts` (con dos usuarios reales editando la misma nota por WebSocket), 18 unitarias del cliente en `notes.test.ts`, `lists.test.ts`, `schedule.test.ts` y `app-links.test.ts`; el servidor queda en 44 pruebas y el cliente en 36.
- `scripts/perf-check.mjs` mide guardar/cargar nota, cargar lista, actualizar fila, assets del compositor, programar mensaje y crear recordatorio. Presupuesto del bundle revisado a 155/30/185 KB gzip con justificación en `docs/PLAN.md` y README; medido: 151,79 KB JS, 28,62 KB CSS y 180,40 KB total (gzip), con el trozo principal en 120,93 KB.
- Capturas revisadas en escritorio y móvil en `docs/screenshots/` (chat con tarjetas, nota con presencia, historial, lista, programados, recordatorios y vistas móviles).
- Documentación actualizada: README, ROADMAP, matriz de paridad, arquitectura, plan y este changelog.

### Añadido — control y seguridad de agentes

- Migración SQLite v5: `agents.test_mode` y límites por agente (`max_turns_per_hour`, `max_turns_per_day`, `max_tokens_per_day`, `max_cost_per_day_usd`, `turn_timeout_seconds`), uso por turno en `agent_turns` (`input_tokens`, `output_tokens`, `total_tokens`, `cost_usd`), `agent_approvals.simulated` y tabla `agent_approval_rules` (canal vacío = todos, `tool_kind`, `policy`). Por defecto: 60 turnos/hora, 300/día, 200 000 tokens/día, 5 USD/día y 120 s por turno.
- Límites y presupuesto por agente con ventanas móviles de 1 hora y 24 horas. Al agotar turnos no se crea turno nuevo: el agente publica un aviso claro en el canal (una sola vez por agente, métrica y ventana), se audita `limit.reached` y el panel **Agentes** muestra «Cerca del límite» (80 %) o «Límite alcanzado», uso de turnos, tokens y coste. Si se cruzan los topes de tokens o coste a mitad de turno, se cancela el turno, se guarda la parte con aviso, se audita `limit.reached` con `stoppedTurn: true` y no se repite el aviso en esa ventana. El timeout corta el turno como `failed` con aviso en el mensaje y auditoría `turn.timeout`.
- Modo de prueba por agente: el prompt lo declara y, en `session/request_permission`, las herramientas con efecto (todo lo que no sea `read`, `search` o `think`) nunca reciben `allow`. Si la política no es `always`, se rechaza la petición, se guarda una vista previa visible y se audita `test.simulated`; si es `always`, se muestra una aprobación con `simulated: true` que, aunque se apruebe, devuelve `reject` al agente. Las herramientas de solo lectura siguen permitidas. Documentado que solo protege acciones que piden permiso por ACP.
- Políticas de aprobación por agente y canal (`always`, `never`, `outside_test`): prioridad canal concreto > todos los canales, y dentro de cada ámbito `kind` > `*` > `other`; por defecto `always`. Se editan en el nuevo modal **Configurar** y por API (`PATCH`/`POST` de agente con `testMode`, `limits` y `approvalRules`). Las concesiones automáticas se auditan como `approval.auto_allowed`.
- Defensa ante instrucciones maliciosas: `apps/server/src/agents/security.ts` detecta patrones ES/EN de cambio de reglas, extracción del prompt, cambio de rol, salto de aprobaciones y suplantación de delimitadores; `context.ts` neutraliza los intentos en mensaje actual, historial, autores, canal, tema, espacio, agente y nombres de archivo, limpia caracteres de control, conserva los marcadores `=== HISTORIAL ===` / `=== MENSAJE ACTUAL ===` y añade un **AVISO DE SEGURIDAD**. Cada hallazgo se audita como `security.injection_detected` con origen y categoría.
- Bloqueo de menciones cruzadas: si la respuesta de un agente menciona a otro agente, no se activa al segundo y se audita `security.cross_agent_blocked`; las menciones de personas siguen pudiendo activar a varios agentes.
- Cliente web: panel **Agentes** con badges de modo de prueba y avisos de límite, uso, botón **Configurar**, **Activar prueba** / **Salir de prueba**, avisos en aprobaciones simuladas; nuevo `AgentSettingsModal` (carga perezosa) con interruptor de prueba, límites, uso y reglas de aprobación editables; `AgentStream` muestra el modo de prueba, vistas previas de acciones y aprobaciones simuladas; `lib/agents.ts` con etiquetas y formato de avisos, con pruebas.
- Demo agent: `NEXO_DEMO_USAGE_TOKENS` y `NEXO_DEMO_USAGE_COST_USD` para informar `usage_update` y probar los topes diarios sin modelo externo.
- Pruebas nuevas: 9 casos de integración en `apps/server/test/agents.test.ts` (límites por hora y día, tokens, coste, timeout, modo de prueba con simulación y con aprobación simulada, políticas por canal, inyección/historial/archivo y mención cruzada), 4 unitarias en `apps/server/test/agent-security.test.ts` y 2 del cliente en `apps/web/src/lib/agents.test.ts`; el servidor queda en 36 pruebas y el cliente en 18.
- `scripts/agent-check.mjs` (`pnpm perf:agents`) mide también el aviso de límite y comprueba uso de tokens/coste, auditoría de inyección, modo de prueba sin escribir la nota, aviso de límite en canal y panel y auditoría; 13 comprobaciones funcionales.
- Documentación actualizada: README, ROADMAP, matriz de paridad, arquitectura, agentes y este changelog.

### Añadido — foros

- Canales de tipo foro: migración SQLite v4 con `channels.channel_type` (`chat`/`forum`) y `channels.post_permission` (`everyone`/`moderators`), y tablas `forum_topics`, `forum_reply_meta`, `forum_subscriptions` y `forum_audit`. El CHECK de `channels.kind` no cambia.
- Módulo `apps/server/src/forums.ts` y rutas `apps/server/src/routes/forum.ts`: listado de temas con búsqueda, filtros por etiqueta, estado y autor, y orden por actividad o recientes; detalle con permisos; creación y edición de temas; cambio de estado; aceptar solución y fijar respuesta; suscripción/silencio; movimiento entre foros; borrado; ajustes de publicación y auditoría.
- Los temas son mensajes raíz y las respuestas mensajes con `parent_id = message_id` del tema más una fila de `forum_reply_meta` con cita opcional (`quoteMessageId`). Conservan edición, reacciones, menciones, adjuntos, guardados, búsqueda y no leídos. En canales foro se rechazan los mensajes sueltos sin `parentId` (400) y borrar la raíz borra el tema completo.
- Permisos y moderación: publicar según `post_permission`; moderadores son `owner`/`admin` del espacio o el creador del canal; cierran, reabren, mueven y cambian ajustes; el autor del tema o un moderador acepta solución, fija respuestas, edita o borra el tema. Todo con auditoría (`channel.created`, tema, respuesta, solución, fijado, estado, movimiento, borrado, suscripción y permisos) visible en **Ajustes y auditoría**.
- Agentes en foros: si el canal es foro, el turno iniciado en el mensaje raíz usa `parentId = message.id` y la respuesta final se guarda como respuesta del tema; el contexto ACP incluye «Foro #…», título y estado del tema y solo el historial de ese tema. Streaming, herramientas, aprobaciones y cancelación reutilizan el puente ACP existente.
- Cliente web: `ForumView` con carga perezosa, lista de temas, filtros, orden, buscador, vista de **Nuevo tema** con el compositor, página de tema con cita, solución, fijado, suscripción/silencio, edición, cierre/reapertura, movimiento, borrado con confirmación, modal de ajustes con auditoría y streaming de agentes. `CreateChannelModal` permite elegir chat o foro y permiso de publicación; iconos propios de foro en barra lateral y paleta; búsqueda, actividad y guardados abren el tema correspondiente.
- Evento WebSocket `forum.refresh` y refresco de la vista con `message.*` del foro activo.
- Pruebas nuevas: 4 de integración del servidor en `apps/server/test/forums.test.ts` (23 en total en el servidor) y 5 unitarias del cliente en `apps/web/src/lib/forum.test.ts` (16 en total en el cliente).
- `scripts/perf-check.mjs` mide listado de temas, búsqueda, detalle y acuse de respuesta del foro; presupuesto de bundle y latencias actualizados en README.
- Documentación actualizada: README, ROADMAP, matriz de paridad, arquitectura, agentes y este changelog.

### Añadido — agentes ACP

- Paquete `@nexo/acp` (`packages/acp`): implementación de ACP v1 en JSON-RPC (`AcpPeer`, `AcpClient`, `AcpAgent`), framing por líneas, cliente y agente en memoria, transporte stdio y puente WebSocket ↔ stdio con CLI `nexo-acp-bridge` (`--preset demo|claude|codex`, `--url`, `--token`, `--cwd` o comando propio).
- Endpoint WebSocket `/acp` en el servidor con autenticación `Bearer nexo_ag_…`; reconexión que reemplaza la anterior (`4000`), token rotado (`4001`) y rechazo (`4401`).
- Agentes como miembros: migración SQLite v3 (`users.is_agent`, `agents`, `agent_turns`, `agent_approvals`, `agent_audit`), identidad de usuario propia, rol `member`, perfil y avatar de agente, alta/edición/rotación solo para administradores y presencia en línea.
- Turnos de agente con cola FIFO por agente, historial reciente de 20 mensajes (o raíz + respuestas en hilos), activación por mención en canales donde es miembro o siempre en DM, streaming por WebSocket (`agent.turn`, `agent.turn.delta`, `agent.turn.finished`), «escribiendo…» y respuesta final como mensaje normal del canal o hilo.
- Herramientas propias del agente visibles en el canal y aprobaciones humanas (`session/request_permission`): tarjeta con botones en la burbuja, bandeja en el panel Agentes, decisiones solo para miembros del canal, cancelación al detenerse el turno o desconectarse el agente.
- Botón **Detener turno** con `session/cancel`, margen de gracia configurable, texto parcial guardado y estado `cancelled`; si el agente cae, el turno queda `failed` con lo recibido.
- Auditoría de agentes: altas, cambios, tokens, conexiones, turnos, herramientas y aprobaciones, visible en el panel **Agentes**.
- Agente de demostración local y gratuito (`apps/demo-agent`): intenciones de resumen del canal (herramienta segura `resumen_canal`), guardar nota con permiso (`guardar_nota`), tarea larga cancelable y ayuda; sin red ni modelos externos.
- Adaptadores listos para Claude Code (`pnpm agent:claude`) y Codex (`pnpm agent:codex`) por ACP, más `pnpm agent:demo` y `pnpm agent:bridge`.
- Cliente web: panel **Agentes** (carga perezosa) con agentes, aprobaciones pendientes, auditoría y rotación de tokens; modal de alta con token y comandos de un solo uso; burbuja de streaming con herramienta activa, tarjeta de aprobación y botón de detener; chips y avatares de agente en mensajes, miembros, barra lateral y paleta de comandos; DM con agentes.
- Pruebas nuevas: 9 del paquete ACP (peer, cliente/agente, cancelación, framing, puente WS↔stdio con agente fixture, token rechazado y caída del agente), 5 del agente demo y 7 de integración del servidor (identidad, permisos, streaming, aprobaciones, cancelación, cola, desconexión y reconexión).
- Script `scripts/agent-check.mjs` (`pnpm perf:agents`) que mide latencias reales de extremo a extremo con el servidor compilado, el puente y el agente demo, y verifica auditoría y notas; integrado en `pnpm check`.
- Documentación de agentes en `docs/AGENTS.md` y nuevas variables en `.env.example`.

### Añadido — rediseño y app de Windows

- Rediseño completo de la interfaz en `apps/web/src/styles/redesign.css`: barra lateral con secciones plegables (Favoritos, Canales, Mensajes directos, Personas), estrellas para marcar favoritos, cabecera de canal con título, pila de miembros y búsqueda, mensajes agrupados por autor, separadores de día fijos, acciones flotantes, menú contextual con clic derecho, estados vacíos y esqueletos de carga.
- Compositor renovado: barra de formato (negrita, cursiva, tachado, código, bloque de código, cita, título), autocompletado de menciones con `@` y atajos `Ctrl/Cmd+B`, `I`, `E`.
- Paleta de comandos con notificaciones; panel de hilo y de búsqueda pulidos; transiciones y microinteracciones con `prefers-reduced-motion`; modo compacto real; foco visible.
- Notificaciones nativas: puente de escritorio (`lib/desktop.ts`) con detección de Tauri, eventos del menú nativo, permiso y notificación con `tauri-plugin-notification` o la API web como alternativa; preferencia `nexo.notify` y aviso al recibir mensajes en canales no activos.
- El tema sigue al sistema si no hay preferencia guardada (solo se persiste al alternarlo).
- App de escritorio para Windows en `apps/desktop` con Tauri 2: ventana propia, icono de marca, menú nativo en español, atajos, bandeja del sistema (abrir, ocultar, salir), cierre a bandeja, instancia única, tema del sistema, comprobación del servidor al arrancar con diálogo de reintento y navegación a `NEXO_URL`.
- Scripts `pnpm desktop:dev`, `pnpm desktop:build` y `pnpm desktop:app`; icono reproducible desde SVG con `pnpm --filter @nexo/desktop icon`.
- Favicon propio en el cliente web.

### Añadido

- Mensajes fijados por canal con tabla `pinned_messages`, recuento en la cabecera y panel **Fijados** con salto al mensaje y opción de quitar.
- Mensajes guardados por persona con tabla `saved_messages`, privados y persistentes, con panel **Guardados**.
- Bandeja de actividad unificada (`GET /api/workspaces/:id/activity`) con pestañas Todo, Menciones, Hilos y Sin leer, contadores en la barra lateral, actualización en directo por WebSocket y salto al mensaje o al hilo.
- Acciones **Fijar en el canal** y **Guardar mensaje** en el menú de cada mensaje, con indicadores visibles también en mensajes agrupados.
- Atajos de teclado nuevos: `Alt+↑/↓` para cambiar de canal, `Alt+Shift+A` actividad, `Alt+Shift+S` guardados, `Ctrl/Cmd+Shift+L` tema, `Ctrl/Cmd+Shift+D` densidad, `?` ayuda y `Esc` para cerrar.
- Modal de ayuda de atajos de teclado accesible desde `?`, el menú personal y la paleta.
- La paleta de comandos ejecuta acciones reales de bandeja, guardados, fijados, atajos, canal, búsqueda, tema y densidad; las coincidencias directas van antes que la búsqueda de texto.
- Eventos en tiempo real `message.pinned` y `message.saved`.
- Migración SQLite v2 y pruebas de API para fijados, guardados, actividad, permisos, aislamiento y evento de fijado.
- Panel de rendimiento en el cliente (`window.__nexoPerf`) con medidas de cambio de canal, acuse de envío y carga inicial.
- Scripts `pnpm bundle:check` (presupuesto de peso del bundle) y `pnpm perf` (objetivos locales del servidor), integrados en `pnpm check`.
- Pruebas del cliente para el registro de rendimiento.

### Cambiado

- El cambio de canal usa la caché local sin volver a pedir mensajes al servidor; se refresca al reconectar o al abrir un hilo desde búsqueda.
- Los paneles de actividad, guardados y fijados se cargan de forma perezosa con `React.lazy`.
- Las listas de mensajes usan `content-visibility` y `contain-intrinsic-size` para pintar solo lo visible.
- En móvil y pantallas táctiles las acciones del mensaje se sitúan bajo el texto para no taparlo; la barra lateral es un cajón y los paneles ocupan todo el ancho.
- `pnpm check` incluye ahora el presupuesto de bundle y la medición de latencias.

## 0.1.0 — 2026-12-16

Primera alpha local utilizable.

### Añadido

- Monorepo TypeScript con `apps/server`, `apps/web` y `packages/shared`.
- Servidor Fastify con SQLite integrado, migraciones y WAL.
- Registro, inicio de sesión, sesiones con cookie `HttpOnly` y cierre de sesión.
- Espacios de trabajo, roles base, invitaciones por enlace o código y aislamiento entre espacios.
- Canales públicos y privados, unión a canales públicos y gestión de miembros.
- Mensajes directos 1:1.
- Mensajes en tiempo real por WebSocket, envío optimista y deduplicación por `clientMsgId`.
- Hilos, respuestas, reacciones, edición y borrado.
- Archivos de hasta 10 MB, imágenes en línea y descarga con permisos.
- Búsqueda local con filtros por canal y autor.
- Menciones, no leídos, presencia y escritura.
- Perfiles con nombre, cargo y estado.
- Tema claro/oscuro, densidad compacta, paleta de comandos y atajos.
- Diseño propio con Manrope, Newsreader y una paleta verde bosque, papel, coral y oro.
- Pruebas de API, pruebas de utilidades del cliente, typecheck, Biome y CI.
- Documentación de plan, paridad, arquitectura, seguridad y contribución.

### Limitaciones conocidas

- Un solo proceso y un solo nodo; no hay alta disponibilidad.
- Sin Huddles, Clips, Canvas, Listas, workflows, agentes (llegaron después del alpha 0.1.0), SSO/SCIM, federación ni importador de Slack.
- Sin aplicaciones de escritorio o móvil.
- Sin verificación de correo, recuperación de contraseña, auditoría ni cifrado en reposo.
- La búsqueda usa `LIKE`, no un índice de texto completo.
