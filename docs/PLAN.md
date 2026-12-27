# Plan de producto y técnico

## 1. Visión

Nexo es un espacio de trabajo conversacional open source para personas y agentes. Debe sentirse rápido, legible y tranquilo: menos ruido, más contexto. La primera versión se usa en un ordenador; las siguientes fases añaden colaboración a escala, voz, documentos y automatizaciones sin perder el control local.

## 2. Para quién

- Equipos pequeños que quieren sus conversaciones en su propia máquina.
- Personas que prueban agentes y necesitan un lugar donde trabajar con ellos.
- Desarrolladores que quieren entender y extender un cliente de mensajería sin una plataforma opaca.

## 3. Principios

1. **Local primero.** Sin servicios obligatorios de pago.
2. **Diseño propio.** Sin copiar recursos de Slack.
3. **Permisos explícitos.** Cada lectura y escritura comprueba pertenencia.
4. **Monolito modular.** Un proceso claro antes de separar servicios.
5. **Medir.** Las metas de latencia se verifican, no se prometen.
6. **Agentes con límites.** Identidad, alcance, presupuesto y aprobación humana.

## 4. Alcance de la 1.0

La 1.0 significa cumplir la [matriz de paridad](PARITY.md) acordada, no replicar cada experimento de Slack. Incluye mensajería completa, búsqueda, archivos, notificaciones, Canvas, Listas, Huddles, workflows básicos, agentes con MCP, SSO/SCIM, auditoría y clientes de escritorio y móvil.

No incluye: copiar la interfaz de Slack, usar sus API internas, revender su marca ni prometer paridad con funciones que Slack retire antes de la 1.0.

## 5. Experiencia

- Barra de espacios a la izquierda, barra lateral de canales y personas, conversación central y panel lateral para hilos, miembros o búsqueda.
- Paleta de comandos con `Ctrl/Cmd + K`.
- Cuatro temas propios sobre tokens CSS (Papel, Noche, Alto contraste y Nexo), cuatro acentos (coral, verde bosque, oro y violeta), densidad cómoda/compacta, tamaño de letra del chat, opción «seguir al sistema» y vista previa en vivo en **Ajustes**. La preferencia se guarda por persona en el servidor y se aplica antes del primer pintado, sin destello. Movimiento reducido respetado en todos los temas.
- Actualizaciones automáticas en la app de escritorio con el updater oficial de Tauri 2 y GitHub Releases: comprobación silenciosa al arrancar y cada 4 horas, diálogo propio con versión, notas, tamaño y progreso, instalación firmada y silenciosa con reinicio limpio, comprobación manual en **Ajustes** y en **Ayuda → Buscar actualizaciones**, y guía de publicación y reversión en [docs/UPDATES.md](UPDATES.md).
- Plantillas de espacio y canal con catálogo incluido, **Empezar en blanco** siempre disponible, biblioteca y editor propios por espacio y persona, vista previa, colores de canal, permisos de escritura y omisión de nombres repetidos con aviso claro; guía en [docs/TEMPLATES.md](TEMPLATES.md).
- Mensajes con envío optimista, estado de envío, edición en línea y acciones al pasar el ratón.
- Búsqueda global con FTS5 (`Ctrl/Cmd + Shift + F`), filtros por tipo, canal, persona y fecha, y salto al mensaje.
- Diseño accesible: foco visible, etiquetas, contraste y navegación por teclado.

## 6. Arquitectura objetivo

```text
Cliente web / escritorio / móvil
        │  HTTPS + WebSocket
        ▼
Gateway / API (Fastify)
        │
        ├── Servicio de mensajería ── Postgres
        ├── Presencia y caché ─────── Valkey
        ├── Archivos ──────────────── S3
        ├── Búsqueda ──────────────── OpenSearch
        ├── Voz y vídeo ───────────── LiveKit + coturn
        ├── Canvas ────────────────── Yjs + TipTap
        └── Workflows ─────────────── cola persistente
```

En la etapa actual todo vive en un proceso Node.js con SQLite. La separación se hará cuando las pruebas de carga muestren el límite.

## 7. Modelo de datos actual

- `users`: cuenta, perfil, estado, hash de contraseña y preferencias de apariencia (`appearance_theme`, `appearance_accent`, `appearance_density`, `appearance_chat_font`).
- `sessions`: hash del token, caducidad y usuario.
- `workspaces`: espacio, slug, invitación y creador.
- `workspace_members`: rol base (`owner`/`admin`/`member`), fecha de entrada y suspensión (`suspended_at`, `suspended_by`).
- `workspace_roles`: roles base y propios por espacio, con nombre, color, permisos JSON, `builtin` y `builtin_key`; `workspace_member_roles` guarda las asignaciones (incluido el rol base) para que una persona tenga varios roles propios.
- `channels`: canal público, privado o DM; `last_seq` por canal, `color` decorativo opcional, permiso de escritura `post_permission` (`everyone` o `moderators`), archivado y `permission_overrides` JSON con reglas por rol y persona para escribir, reaccionar, abrir hilos, invitar y gestionar. Los DMs de grupo usan `dm_group = 1` (el 1:1 queda en `0` con `dm_key`), `dm_name` opcional y `dm_color` opcional.
- `channel_access_roles` y `channel_access_users`: roles y personas con acceso a un canal privado; `channel_members` se sincroniza con esas listas y con las asignaciones de roles.
- `creation_templates`: plantillas de creación de espacio o canal por ámbito (`workspace` o `user`), con autor, nombre, descripción y datos JSON validados (canales, notas, listas o ajustes de canal); las plantillas incluidas viven en `packages/shared/src/templates.ts`.
- `channel_members`: rol (`owner` en el creador de un grupo DM), `last_read_seq` y fecha de entrada.
- `drafts`: borrador por persona, canal e hilo (`thread_id = ''` para el compositor principal), con contenido y marcas de creación/actualización.
- `messages`: contenido, autor, `parent_id`, `seq`, `client_msg_id`, edición y borrado.
- `reactions`: emoji por mensaje y usuario.
- `files`: metadatos, almacenamiento local y vínculo al mensaje.
- `pinned_messages`: mensajes fijados por canal, quién los fijó y cuándo.
- `saved_messages`: mensajes guardados por persona dentro de un espacio, con `tag`, `note` y `updated_at`.
- `search_fts`: tabla virtual FTS5 con vistas y triggers para mensajes, temas de foro, notas, listas y personas; los mensajes raíz de foro se indexan como tema y sus respuestas como mensaje.
- `automation_rules`: reglas por espacio con nombre, descripción, disparador y configuración JSON, acciones JSON, estado y creador.
- `automation_runs`: historial de ejecuciones con disparador, resumen, estado, error, pasos JSON y fechas.
- `automation_audit`: registro append-only de acciones de automatizaciones.
- `workspace_invites`: enlaces de invitación con etiqueta, caducidad, máximo de usos, usos, estado y revocación; el `invite_code` antiguo queda como invitación por defecto.
- `workspace_members.suspended_at`: suspensión temporal; la pertenencia suspendida no cuenta para acceso, listas ni eventos.
- `channel_favorites`: canales favoritos y su orden por persona y espacio.
- `custom_emojis`: emojis del espacio con nombre normalizado, clave de archivo y MIME; las reacciones guardan `:nombre:`.
- `workspace_audit`: registro de ajustes, invitaciones, miembros, canales, emojis, copias, exportaciones e importaciones del espacio.
- `backup_runs`: historial de copias de seguridad (tipo manual/automática, estado, carpeta, tamaño, duración, error, quién la lanzó y fecha). El panel muestra las últimas 20.

La secuencia es por canal. Los mensajes raíz y las respuestas comparten secuencia; el cliente ordena y agrupa por `parent_id`.

## 8. Permisos

- Un usuario debe pertenecer al espacio para ver canales, personas y búsqueda.
- Un usuario debe pertenecer al canal para leer o escribir mensajes y archivos.
- Los canales privados no aparecen en el catálogo de descubrimiento.
- Solo el autor edita su mensaje; el autor o quien tenga `moderateMessages` o `manageChannel` efectivo en el canal puede borrarlo (el propietario siempre puede).
- Las invitaciones se aceptan con sesión; el registro con invitación crea la cuenta y une al espacio en una transacción.
- Los archivos se sirven solo a miembros del canal o a quien los subió antes de adjuntarlos; las vistas previas, descargas y peticiones con `Range` usan esa misma comprobación.
- Solo `owner` y `admin` crean, editan, duplican, activan, pausan y borran automatizaciones; el resto de miembros ve solo las reglas, ejecuciones y auditoría de canales a los que pertenece.
- Los permisos efectivos del espacio son la unión del rol base y de todos los roles propios asignados; `owner` siempre conserva todos, aunque tenga roles propios o se edite el rol base de miembro. Los permisos son `manageChannels`, `manageMembers`, `removeMembers`, `createInvites`, `manageAgents`, `moderateMessages`, `viewAudit` y `useCalls`. `owner` es inmutable; `admin` y `member` permiten editar sus permisos; los roles propios se crean, editan y borran con nombre y color. Solo `owner` y `admin` asignan roles propios y cambian el rol base; solo `owner` transfiere la propiedad. Los roles base conservan la jerarquía: nadie suspende, expulsa ni cambia su propio rol, y solo `owner` toca a `owner` o a otro `admin`.
- Los ajustes generales, icono, copias, plantillas del espacio, fuente de importación y subida o borrado de emojis siguen reservados a `owner`/`admin`; invitaciones, suspensión/expulsión, agentes, auditoría y canales (incluida la lista de emojis del panel) usan sus permisos granulares. `GET /api/workspaces/:id/admin` filtra las secciones y la interfaz oculta pestañas y acciones sin permiso, pero la comprobación real está en cada ruta.
- Cada canal puede heredar o sobrescribir escribir, reaccionar, abrir hilos, invitar y gestionar el canal. Sin sobrescritura, cualquier miembro con acceso puede escribir, reaccionar, abrir hilos e invitar; gestionar el canal requiere `manageChannels` o ser su creador (y el propietario siempre puede). Con sobrescritura, la regla de roles y personas sustituye a la herencia. Los agentes son miembros y se someten a las mismas reglas. `useCalls` se comprueba al unirse y listar llamadas.
- Los canales privados solo son visibles para las personas y roles permitidos en `channel_access_roles`/`channel_access_users`; el propietario no entra automáticamente en canales privados ajenos. `channel_members` se sincroniza al cambiar accesos, roles o asignaciones.
- La política `allow_member_channel_creation` decide si cualquier miembro crea canales o solo los administradores; con `manageChannels` también se puede crear, archivar y configurar. Los canales archivados son de solo lectura (mensajes, reacciones, temas y unión) hasta desarchivarlos.
- Las plantillas incluidas se pueden usar y duplicar, no editar ni borrar. Solo `owner` y `admin` crean, editan, duplican y borran plantillas del espacio (con auditoría); cada persona gestiona sus plantillas personales dentro del espacio y solo las ve su autor. Ninguna plantilla de otro espacio o de otra persona es accesible.
- En canales con `post_permission = 'moderators'`, también en los de chat, solo quien tiene `manageChannel` efectivo (propietario, administradores, `manageChannels` o creador) puede escribir mensajes; el resto recibe 403 con un mensaje claro y ve un banner de solo lectura. Una denegación de escritura por `permission_overrides` muestra el mismo tipo de aviso.
- Un miembro suspendido o expulsado pierde el acceso al momento: deja de aparecer en bootstrap, canales y búsqueda, y recibe `workspace.access_revoked` en directo.
- Los emojis personalizados solo los suben y borran administradores; se validan por bytes mágicos (PNG/JPEG/GIF/WebP, sin SVG), con límite de 128 KB y 100 por espacio. Al borrar uno se eliminan sus reacciones, su archivo y se avisa al espacio.
- En un DM de grupo (hasta 20 miembros) cualquier miembro añade personas del espacio; solo quien creó el grupo o `owner`/`admin` del espacio puede quitar a otra persona; cualquiera puede salir; al salir el creador la propiedad pasa al miembro más antiguo y, si sale la última persona, el canal se borra. El 1:1 no admite altas ni bajas. Los agentes solo responden en un grupo si se les menciona.
- Los borradores son privados de cada persona: solo su autor los lee, escribe o borra, siempre que pertenezca al canal; al enviar un mensaje en ese compositor (principal o hilo) el borrador se elimina. La exportación e importación propia conserva `dm_group`/`dm_name`/`dm_color` opcionales.

## 9. Tiempo real

- WebSocket autenticado por cookie de sesión.
- Eventos de mensaje, reacción, borrado, presencia, escritura, perfil y refresco de espacio.
- El cliente aplica eventos al canal activo y refresca el bootstrap cuando cambia la estructura.
- `clientMsgId` evita duplicados si el cliente reintenta un envío.
- Al reconectar, el cliente vuelve a pedir bootstrap y mensajes.
- Las automatizaciones emiten `automations.refresh` al cambiar reglas o ejecuciones y `automation.notification` al avisar a una persona.
- Las notificaciones emiten `notification.created` (con el aviso, `broadcast` para `@aquí`/`@canal` y `system`, calculado en servidor según No molestar y horario de silencio) y `notifications.refresh`; el cliente agrupa los avisos consecutivos del mismo canal en una sola notificación nativa tras 1,5 s sin más mensajes, abre el mensaje exacto al pulsar y pide un resumen único al volver o reconectar.
- La administración emite `workspace.access_revoked` (con motivo `removed` o `suspended`) al expulsar o suspender, y `favorites.updated` al cambiar los favoritos de una persona; al recibir el corte, el cliente limpia el espacio activo, muestra un aviso y recarga sus espacios (o el estado vacío si no queda ninguno).

## 10. Rendimiento

Metas p95 para la 1.0: eco local < 50 ms, acuse < 200 ms, entrega < 300 ms, cambio de canal en caché < 100 ms, búsqueda < 300 ms, carga inicial < 2 s, 60 fps y < 400 MB de RAM en escritorio.

En esta etapa se mide lo que se puede repetir en local:

- `pnpm bundle:check` falla si el bundle web supera 263 KB de JS gzip, 58 KB de CSS gzip o 320 KB en total. Medido el 26 de diciembre de 2026 tras el hito de roles y permisos por canal: 260,19 KB JS (883,82 KB sin comprimir), 57,01 KB CSS (288,14 KB sin comprimir) y 317,21 KB en total (gzip).
  - **Roles y permisos por canal (263/58/320 KB, antes 258/57/315 KB):** el cliente suma +7,00 KB de JS y +1,92 KB de CSS gzip (y el total +8,93 KB). El JS añade `lib/permissions.ts` (etiquetas, resolución de roles y personas, resúmenes legibles de permisos heredados o personalizados, acceso privado y limpieza de sobrescrituras), el modal perezoso `ChannelPermissionsModal` (11 KB de JS y 5,6 KB de CSS que se cargan solo al abrir permisos de canal desde la cabecera o administración), la pestaña **Roles y permisos** y el editor de roles y roles por persona en `WorkspaceAdminPanel`, los métodos de roles y permisos en `api.ts`, el aviso de solo lectura y la llamada desactivada sin `useCalls` en `ChatView`/`ForumView`, y los permisos efectivos en `App.tsx`. El CSS añade `permissions.css` (privacidad, acceso por roles y personas, tarjetas de permisos con modo heredar/personalizar, chips y foco) y estilos de tarjetas de rol, guía, canales y asignación en `admin.css`, todo con tokens de tema. No hay librerías nuevas: los iconos reutilizan `lucide-react` y los componentes existentes. El presupuesto sube 5 KB JS, 1 KB CSS y 6 KB en total; queda con margen de 2,81 KB JS, 0,99 KB CSS y 2,79 KB total.
  - **Notificaciones finas y no molestar (258/57/315 KB, antes 248/56/304 KB):** el cliente suma +9,11 KB de JS y +0,43 KB de CSS gzip (y el total +9,55 KB). El JS añade en `lib/notifications.ts` los niveles por canal y espacio, el cálculo de señales de mención y palabras clave, la agrupación en una notificación del sistema con título y cuerpo útiles, el batcher de 1,5 s por conversación y los contadores de no leídos y menciones; `lib/sounds.ts` genera los patrones de sonido por tipo con Web Audio API; `lib/desktop.ts` añade la acción de marcar como leído, el badge del icono (App Badge API en navegador y badge/overlay 32×32 en Tauri) y el registro de acciones; `App.tsx` integra el lote de avisos, el badge, los overrides por canal/espacio, los contadores y el refresco al cambiar agentes o niveles; `HeaderMoreMenu`, `Sidebar`, `ChatView`, `NotificationInbox`, `NotificationsPanel`, `WorkspaceRail` y `api.ts` añaden los menús de canal y espacio, los días y la zona horaria de No molestar, «hasta mañana», la prueba de sonidos, la lista de agentes silenciados, los puntos de menciones y el chip de `@aquí`/`@canal`. El CSS añade los estilos de días, sonidos, agentes, radios de menú, punto de menciones, badge y menú del espacio en `notifications.css`, `features.css` y `redesign.css`. No hay librerías nuevas: los sonidos usan Web Audio API, los iconos reutilizan `lucide-react` y el badge de Windows se dibuja con un mapa de píxeles propio. El presupuesto sube 10 KB JS, 1 KB CSS y 11 KB en total; queda con margen de 4,81 KB JS, 1,91 KB CSS y 6,72 KB total.
  - **Plantillas de espacio y canal (248/56/304 KB, antes 234/53/287 KB):** el cliente suma +13,23 KB de JS y +2,70 KB de CSS gzip (y el total +15,92 KB). El JS añade el catálogo y las utilidades de vista previa, creación y conflictos en `lib/templates.ts` (compartido con el servidor desde `packages/shared/src/templates.ts`), `TemplatePreview` con `ColorOptions` y `WritePermissionOptions`, los modales de crear espacio y crear canal con selector de plantillas, vista previa y aviso de nombre repetido, los métodos de plantillas en `api.ts`, el botón **Plantillas** y los puntos de color de canal en la barra lateral y la cabecera, el banner de solo lectura en canales moderados y `TemplatesModal` perezoso (23,50 KB de JS y 8,11 KB de CSS que solo se descargan al abrir la biblioteca o el editor). `CreateModals` queda en el trozo principal porque separarlo en un trozo perezoso aumentaba el total por el código compartido con `App.tsx`. El CSS añade `templates.css` (perezoso con la biblioteca), los estilos de la vista previa, los selectores de color y permiso, los puntos de color y el banner. No hay librerías nuevas: los iconos reutilizan `lucide-react` y la escritura de plantillas, la validación y la vista previa son propias. El presupuesto sube 14 KB JS, 3 KB CSS y 17 KB en total; queda con margen de 3,92 KB JS, 1,34 KB CSS y 5,27 KB total.
  - **Actualizaciones automáticas (234/53/287 KB, antes 228/52/280 KB):** el cliente suma +3,52 KB de JS y +0,95 KB de CSS gzip. El JS añade el diálogo perezoso `UpdateModal` (2,43 KB gzip de JS y 0,91 KB de CSS en `updates.css`, solo al abrir el aviso o pulsar **Buscar actualizaciones**), `lib/updates.ts` (formato de tamaño y fechas, limpieza de notas, porcentaje de progreso, versión pospuesta y máquina de estados), la escucha del progreso y la comprobación silenciosa de `App.tsx` al arrancar y cada 4 horas, el comando en la paleta y la sección de versión y actualizaciones en `AppearanceModal`. El CSS añade los estilos del diálogo y de la sección en Ajustes. No hay librerías nuevas en el cliente: el plugin `tauri-plugin-updater` y `serde_json` son Rust y no entran en el bundle web; los iconos reutilizan `lucide-react`. El presupuesto sube 6 KB JS, 1 KB CSS y 7 KB en total, y queda con margen de 3,15 KB JS, 1,04 KB CSS y 4,19 KB total.
  - **Temas y apariencia (228/52/280 KB, antes 225/47/272 KB, medición histórica):** 227,33 KB JS (760,57 KB sin comprimir), 51,01 KB CSS (256,22 KB sin comprimir) y 278,34 KB en total; el cliente sumó +2,94 KB de JS y +4,34 KB de CSS gzip. el cliente suma +2,94 KB de JS y +4,34 KB de CSS gzip. El JS añade `lib/appearance.ts` (validación, resolución de «seguir al sistema», caché local y aplicación de tokens), el modal perezoso `AppearanceModal` con vista previa en vivo y el estado/efectos de `App.tsx` para guardar de forma optimista en `PATCH /api/me/appearance` con reversión si falla; el CSS añade los cuatro temas, los 16 bloques de tema × acento, el tamaño de letra del chat y los estilos del selector en `tokens.css`, `appearance.css` y `base.css`. No hay librerías nuevas: los iconos reutilizan `lucide-react` y la escritura de tokens es propia. El presupuesto sube 3 KB JS, 5 KB CSS y 8 KB en total; el CSS sube más porque los temas necesitan sus propias escalas de color y el foco visible con contraste AA en cada combinación. Queda con margen de 0,67 KB JS, 0,99 KB CSS y 1,66 KB total.
  - **Verificación de contraste:** `scripts/check-contrast.mjs` (`pnpm contrast:check`, incluido en `pnpm check`) lee `tokens.css` y comprueba 2.580 pares de texto y fondo de los cuatro temas y los 16 acentos con WCAG AA (4,5:1 texto normal, 3:1 texto grande y elementos no textuales). No usa librerías externas.
  - **Vistas previas de archivos (225/47/272 KB, antes 218/45/262 KB, medición histórica):** 224,39 KB JS (750,64 KB sin comprimir), 46,67 KB CSS (229,59 KB sin comprimir) y 271,06 KB en total.
  - **Vistas previas de archivos (225/47/272 KB, antes 218/45/262 KB):** el cliente suma +6,70 KB de JS y +2,52 KB de CSS gzip. `FileViewer` es un trozo perezoso nuevo de 4,00 KB de JS y 2,35 KB de CSS gzip (visor de imágenes con zoom, PDF con páginas/zoom/teclado, vídeo y audio con velocidad, texto/Markdown y tabla CSV con límites, avisos para tipos no soportados o grandes y modal accesible); solo se descarga al abrir un adjunto. El trozo principal crece 2,70 KB de JS por la clasificación compartida de tipos y MIME, los botones de adjunto, las miniaturas perezosas con `IntersectionObserver` y `Suspense`/`React.lazy` en `MessageItem`; `app.css` crece 0,17 KB para las tarjetas de miniatura de proporción estable y `file-viewer.css` aporta los 2,35 KB de CSS perezosos. No hay librerías nuevas: los iconos reutilizan `lucide-react` y el parseo CSV, el contador de páginas, los tiempos y el zoom son propios. Los límites suben 7 KB de JS, 2 KB de CSS y 10 KB en total, y quedan con margen de 0,61 KB JS, 0,33 KB CSS y 0,94 KB total.
  - **DMs de grupo y borradores (218/45/262 KB, antes 213/44/256 KB):** el cliente suma +5,13 KB de JS y +0,72 KB de CSS gzip respecto al hito 0.2.1 (y +0,02 KB JS y +0,01 KB CSS tras ajustar el avatar del selector). El JS añade el panel propio del grupo (`GroupPanel`, trozo perezoso de 2,43 KB gzip que solo se descarga al abrir los detalles de un grupo), la pestaña **Grupo** con búsqueda y selección múltiple en el selector de nuevo mensaje de `Sidebar`, el autoguardado y la restauración de borradores en `Composer` con la caché local de `lib/drafts.ts`, el indicador **Borrador** en la lista de conversaciones y en los hilos, la cabecera de grupo en `ChatView` y los textos de grupo en `AppModals` y la paleta de comandos. El CSS crece por los estilos del selector de grupo, el indicador de borrador, el botón de descartar y el panel de grupo. No hay librerías nuevas: los iconos reutilizan `lucide-react` y la lógica de grupo y borradores es propia. Los límites suben 5 KB de JS, 1 KB de CSS y 6 KB en total, y quedan con margen de 0,31 KB JS, 0,85 KB CSS y 0,16 KB total, más ajustados que los 0,46/0,58/0,04 KB del hito anterior.
  - **Pulido de interfaz 0.2.1 (213/44/256 KB, sin cambios de límite):** el cliente suma +0,86 KB de JS y +0,02 KB de CSS gzip respecto al hito 0.2.0 (212,54/43,42/255,96 KB). El JS añade el menú reutilizable **Más acciones** (`HeaderMoreMenu`), la trampa de foco compartida (`lib/focus.ts`) usada por modales, paleta de comandos y sala de llamadas, el desplazamiento de la pestaña activa de administración y los ajustes de Listas, Programados, Actividad y Copias. El CSS crece solo 0,02 KB porque las reglas nuevas (menú móvil, paneles superpuestos, compositor y acciones táctiles) se compensaron eliminando reglas duplicadas o sobrescritas por `redesign.css` en `app.css`; el selector de archivo y la barra de pestañas usan estilos globales. No hay librerías nuevas. Los márgenes quedan en 0,46 KB JS, 0,58 KB CSS y 0,04 KB total: los límites de 213/44/256 KB no se relajan.
  - **Instalador de escritorio 0.2.0 (213/44/256 KB, antes 213/44/255 KB):** el cliente suma +1,08 KB de JS y +0,15 KB de CSS gzip respecto al hito anterior (211,68/43,40/255,07 KB). El incremento está en `lib/desktop.ts` y `App.tsx` (estado de conexión de escritorio, título con versión, apertura de enlaces externos en el navegador y descarga por bloques con diálogo nativo para el ZIP de exportación y adjuntos) y en los estilos `.desktop-status*` de `Sidebar.tsx`/`app.css`. No hay librerías nuevas: los comandos de escritorio son Rust y el servidor incluido va como recurso del instalador. Solo sube 1 KB el límite total para acomodar el código nuevo; los límites de JS (213 KB) y CSS (44 KB) no cambian. Los márgenes quedan en 1,32 KB JS, 0,60 KB CSS y 0,93 KB total, todos menores que los 2,40/0,75/1,15 KB del hito anterior, así que la comprobación no se relaja: el código nuevo se compactó en `desktop.ts` y cualquier regresión futura salta antes.
  - **Importación desde Slack y Discord (213/44/255 KB, antes 207/42/249 KB):** el cliente suma +5,40 KB de JS y +1,75 KB de CSS gzip. `SourceImportPanel` es un trozo perezoso nuevo (4,32 KB de JS y 1,71 KB de CSS gzip) con la selección de origen, análisis, resumen previo, progreso cancelable y resultado; solo se descarga al abrir el importador desde acceso o administración. `WorkspaceAdminPanel` añade la pestaña **Importar** con su carga perezosa (9,40 KB de JS y 2,36 KB de CSS gzip) y el trozo principal crece por los selectores de origen en `AuthScreen`, los métodos de `api.ts` y los estilos de `auth.css`. No hay librerías nuevas: el ZIP, los parsers y la transacción viven en el servidor. El presupuesto queda con margen de 2,40 KB JS, 0,75 KB CSS y 1,15 KB total.
  - **Copias, exportación e importación (207/42/249 KB, antes 205/42/247 KB):** el cliente suma +2,08 KB de JS y +0,41 KB de CSS gzip. La pestaña **Copias** (última copia, programación, historial, botón de copia y descarga ZIP) vive en `WorkspaceAdminPanel`, que sigue en carga perezosa: su trozo pasa de 7,80 a 9,43 KB gzip de JS y de 2,05 a 2,43 KB de CSS. El resto del incremento (el trozo principal pasa de 130,19 a 131,46 KB gzip de JS) viene de la pantalla de acceso con el flujo de importación (`AuthScreen`), los métodos de `api.ts` y los estilos de `auth.css`; no hay trozos nuevos ni librerías añadidas (el ZIP se lee y escribe en el servidor). El presupuesto queda con margen de 1,81 KB JS, 0,50 KB CSS y 2,31 KB total.
  - **Acceso remoto (205/42/247 KB, sin cambio en su hito):** sumó +0,83 KB de JS y +0,02 KB de CSS gzip y quedó en 203,11 KB JS, 41,09 KB CSS y 244,20 KB total. El presupuesto 205/42/247 KB se había revisado en administración desde 191/39/230 KB: `WorkspaceAdminPanel` y `ProfileModal` se cargan con `React.lazy` (el detalle histórico está en el README y en el historial de git).
- `pnpm remote:check` valida la configuración de acceso remoto (proxies de confianza, URL pública HTTPS, cookies, CORS, candidatos ICE, TURN, `.env`, herramientas instaladas y coincidencia con `/api/config` del servidor en marcha) y sale con código 1 si hay errores.
- `pnpm perf` arranca el servidor compilado con una base temporal y mide un flujo real. Medido (p95): acuse 1,46 ms, carga de mensajes 4,18 ms, búsqueda global FTS5 6,78 ms, actividad 2,26 ms, bootstrap 2,05 ms, guardar nota 1,21 ms, cargar nota 0,60 ms, cargar lista 0,72 ms, actualizar fila 2,16 ms, programar mensaje 1,58 ms y crear recordatorio 1,01 ms.
- `search-perf.test.ts` crea una base temporal con 10.000 mensajes en 8 canales, construye el índice FTS5 mediante triggers y mide 20 consultas HTTP reales: p50 3,85 ms y p95 4,14 ms (el objetivo es p95 < 300 ms). Supera con holgura la meta local de búsqueda en esta escala, aunque sigue siendo una medición de un equipo sin carga concurrente.
- En el navegador, `window.__nexoPerf.summary()` registra cambio de canal desde caché (p95 14,3–27 ms), acuse de envío (p95 7,3 ms) y carga inicial (20,8–54,4 ms) en mediciones locales con pocos datos.
- El cliente evita volver a pedir canales ya cacheados, pinta las listas con `content-visibility`, carga los paneles pesados con `React.lazy` y memoiza los mensajes.

Son cifras de un equipo local, no de escala. Las pruebas de carga formales con 10.000 usuarios concurrentes y 200 mensajes/s llegan con la fase 9.

## 11. Agentes

Un agente tendrá:

- Identidad propia y pertenencia a canales.
- Token de alcance mínimo por acción.
- Límites de mensajes, tiempo y gasto.
- Modo de prueba y bandeja de aprobaciones.
- Auditoría y trazas de cada herramienta.
- Defensa ante instrucciones maliciosas dentro de mensajes, archivos o Canvas.
- Entrega a una persona cuando no pueda resolver.

La interfaz será REST, eventos, WebSocket, SDK TypeScript/Python y MCP. Hay una primera implementación ACP con agentes como miembros, límites, modo de prueba, políticas de aprobación y auditoría; las automatizaciones pueden mencionar agentes y respetan esos mismos límites, modo de prueba y aprobaciones. Faltan SDK y MCP.

## 12. Fases

| Fase | Resultado                                            | Estado                                                         |
| ---- | ---------------------------------------------------- | -------------------------------------------------------------- |
| F0   | Definición, marca, licencias, paridad y ADR          | Hecha en lo esencial                                           |
| F1   | Monorepo, verificación local, diseño, cuentas, roles | Parcial                                                        |
| F2   | Mensajería, archivos, búsqueda global, invitaciones  | Alpha local                                                    |
| F3   | Búsqueda dedicada, cuotas, retención, exportación    | Parcial (FTS5 local, copias y exportación/importación propias) |
| F4   | Huddles, Clips, voz y vídeo                          | Parcial (WebRTC y acceso remoto)                               |
| F5   | Canvas y Listas                                      | Parcial (primera versión)                                      |
| F6   | Workflows                                            | Parcial (automatizaciones locales)                             |
| F7   | Agentes, SDK y MCP                                   | Parcial (ACP y control)                                        |
| F8   | SSO/SCIM, auditoría, federación, importador          | Pendiente                                                      |
| F9   | Escritorio, móvil, escala y alta disponibilidad      | Parcial (instalador Windows 0.2.1 con servidor incluido)       |

## 13. Riesgos

| Riesgo                                        | Mitigación                                                                                                                                                             |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SQLite no escala a un equipo grande           | Camino documentado a Postgres; medir antes                                                                                                                             |
| Un solo proceso pierde presencia al reiniciar | Reintentos y bootstrap al reconectar; Valkey en fase posterior                                                                                                         |
| Búsqueda FTS5 local no cubre escala grande    | Medido con 10.000 mensajes (p95 ~4 ms); OpenSearch queda como camino de escala                                                                                         |
| Permisos incompletos                          | Pruebas de aislamiento y revisión obligatoria                                                                                                                          |
| Complejidad de agentes                        | Empezar con herramientas de solo lectura y aprobaciones                                                                                                                |
| Copia de recursos de Slack                    | Guía clean-room y revisión de licencias                                                                                                                                |
| Instalador sin firma de código                | Aviso claro de SmartScreen; las actualizaciones automáticas ya van firmadas con la clave del updater (independiente de Authenticode), que queda para el siguiente hito |
| Datos locales sin cifrado propio              | Cifrado de disco del sistema como mitigación temporal; cifrado en reposo en los siguientes hitos                                                                       |

## 14. Definición de terminado

Una función está terminada cuando:

1. Tiene flujo de interfaz y API.
2. Respeta permisos y tiene prueba de aislamiento si aplica.
3. Tiene estados de carga, vacío y error.
4. Pasa lint, tipos, pruebas y build.
5. Está documentada en la matriz de paridad.
6. Se probó en el navegador o se indicó explícitamente qué no se pudo probar.

## 15. Siguientes hitos

El instalador de Windows 0.2.1 (`releases/Nexo_0.2.1_x64-setup.exe`, 29 033 802 bytes / 27,69 MiB, SHA-256 `1df6f27453af2befbaf295bfc4b305779b5b1cd508bb44f56d62b8e25e2712fc`) incluye el pulido de interfaz y deja la app instalable, usable de punta a punta y con los datos en `%LOCALAPPDATA%\NexoData`. Se instala ejecutando el `.exe` con doble clic (o en silencio con `/S`) sin pedir administrador. No está firmado con un certificado de pago, así que SmartScreen puede avisar: **Más información → Ejecutar de todas formas**. El desinstalador elimina programa, accesos directos y claves de registro (incluida `HKCU\Software\Nexo`) y conserva solo los datos de usuario. El detalle está en [docs/DESKTOP.md](DESKTOP.md).

El hito de **actualizaciones automáticas** ya está implementado en `dev`: el updater oficial de Tauri 2 consulta `releases/latest/download/latest.json`, verifica la firma minisign del proyecto, muestra un diálogo propio con notas, tamaño y progreso, instala en silencio y reinicia sin tocar `%LOCALAPPDATA%\NexoData`; la comprobación manual está en **Ajustes** y en **Ayuda → Buscar actualizaciones**. La release 0.4.0 se prepara después de fusionar la PR con `pnpm release`; el proceso de claves, publicación y reversión está en [docs/UPDATES.md](UPDATES.md). Quien venga de 0.3.0 recibe la 0.4.0 por el updater; quien venga de 0.2.1 o anterior debe instalar la 0.4.0 una vez a mano, porque esas versiones no incluyen el updater.

El hito de **plantillas de espacio y canal** también está implementado en `dev`: catálogo de cuatro plantillas de espacio y cinco de canal, creación guiada con vista previa, biblioteca y editor propios con permisos por rol, migración v15 y aviso claro de nombres repetidos; la guía está en [docs/TEMPLATES.md](TEMPLATES.md).

El hito de **roles y permisos por canal** está implementado en `dev`: roles propios con nombre, color y ocho permisos, varios roles por persona, permisos por canal con herencia y sobrescritura, canales privados por personas y roles, panel **Roles y permisos** con guía y tarjetas, modal **Permisos del canal**, comprobaciones en servidor y migración v17. Las invitaciones por correo, los alias de roles, los permisos por mensaje o archivo y las llamadas reales con dos clientes quedan para hitos siguientes.

El hito de **notificaciones finas y no molestar** está implementado en `dev`: nivel por canal y por espacio (todo, solo menciones y palabras clave, o nada) desde el menú del canal, el menú del espacio y Ajustes; No molestar por persona con horas, días (ISO 1–7), zona horaria y atajos de 30 minutos, 1 hora y hasta mañana; `@aquí`/`@canal`; palabras clave; agentes silenciados; contadores con punto de menciones y badge de la app; notificación agrupada por conversación con clic al mensaje y marcado de leído; y sonidos propios con silencio total. Quedan expresamente para hitos siguientes:

- **Firma de código de Windows** (Authenticode): el instalador y el ejecutable siguen sin certificado de pago y SmartScreen avisa aunque las actualizaciones vayan firmadas con la clave del updater.
- **Cifrado** de los datos en reposo y de las copias de seguridad, y cifrado adicional de extremo a extremo si se añade.
- **Agentes en llamadas:** participación de agentes en llamadas de voz y vídeo, además de las mejoras de llamadas grandes con un SFU como LiveKit.
- Instaladores firmados para macOS y Linux y app móvil con Expo.
