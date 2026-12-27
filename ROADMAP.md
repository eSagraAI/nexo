# Hoja de ruta de Nexo

Nexo avanza por fases. Cada fase termina con algo que se puede usar y verificar, no con una lista de deseos. La [matriz de paridad](docs/PARITY.md) es la referencia para decidir qué significa «terminado».

## Principios

1. **Local primero.** El modo por defecto funciona en un ordenador, sin cuentas de terceros ni servicios de pago.
2. **Diseño propio.** No copiamos código, marca, iconos, textos ni recursos de Slack.
3. **Permisos antes que funciones.** Cada nueva capacidad debe respetar el aislamiento entre espacios y canales.
4. **Medir antes de escalar.** Primero un monolito modular claro; después separamos gateway, medios, búsqueda y workers cuando la carga lo justifique.
5. **Agentes con control.** Un agente es un miembro con identidad, permisos, límites y auditoría, no un atajo sin supervisión.

## Fase 0 — Definición y clean-room

**Estado: completada en lo esencial.**

- [x] Marca provisional Nexo, paleta, tipografía y logo propios.
- [x] Licencia AGPL-3.0 para servidor y web; Apache-2.0 prevista para SDK/CLI.
- [x] Guía de contribución, código de conducta y política de seguridad.
- [x] Matriz de paridad y modelo de datos inicial.
- [x] Decisiones de arquitectura documentadas.
- [ ] Auditoría legal completa antes de una 1.0 pública.

## Fase 1 — Cimientos

**Estado: parcial, suficiente para el alpha local.**

- [x] Monorepo TypeScript con pnpm.
- [x] Verificación local con lint, tipos, pruebas y build (`pnpm check` / `pnpm verify`).
- [x] Sistema de diseño y componentes accesibles.
- [x] Temas y apariencia (hito propio): Papel, Noche, Alto contraste y Nexo sobre tokens CSS; acentos coral, verde bosque, oro y violeta; densidad y tamaño de letra del chat; selector con vista previa en vivo y «seguir al sistema»; preferencia por persona en servidor, aplicada sin destello en web y Tauri; contraste AA verificado (`pnpm contrast:check`).
- [x] Cuentas, sesiones, invitaciones, espacios y roles base.
- [x] Aislamiento entre espacios probado en la API.
- [ ] Banderas de función y observabilidad con métricas y trazas.
- [ ] Docker Compose para un nodo y guía de despliegue.
- [x] Copias de seguridad y restauración documentadas y probadas.

## Fase 2 — Mensajería

**Estado: alpha interna con paridad alta en el día a día. Faltan detalles de paridad.**

- [x] Canales públicos y privados.
- [x] Mensajes directos 1:1.
- [x] Hilos, respuestas y panel lateral.
- [x] Menciones, reacciones, edición y borrado.
- [x] Archivos e imágenes.
- [x] Búsqueda global FTS5 con filtros por tipo, canal, persona y fecha (hito de búsqueda global).
- [x] Presencia, escritura y no leídos con barra de salto al primer no leído, separador «Nuevo» y memoria de posición por canal.
- [x] Mensajes fijados por canal con panel propio.
- [x] Mensajes guardados por persona (marcadores) con etiqueta propia, nota corta, búsqueda y privacidad.
- [x] Bandeja de actividad con menciones, hilos y no leídos.
- [x] Notificaciones del sistema en la app de escritorio y en el navegador (si se concede permiso), con preferencias por persona, palabras clave, centro de notificaciones, No molestar, horario de silencio y resumen al volver sin conexión (hito de notificaciones).
- [x] Notificaciones finas y no molestar: nivel por canal y por espacio (todo, solo menciones y palabras clave, o nada) desde el menú del canal, el menú del espacio y Ajustes; No molestar con horas, días, zona horaria y atajos de 30 min, 1 hora y hasta mañana; `@aquí`/`@canal`; notificación agrupada por conversación con clic al mensaje y marcar como leído; contadores por canal y espacio con punto de menciones y badge de la app; sonidos propios con silencio total; agentes silenciados (hito de notificaciones finas y no molestar).
- [x] Roles y permisos por canal: roles propios con nombre, color y ocho permisos, varios roles por persona, permisos por canal con herencia y sobrescritura, canales privados por personas y roles, panel «quién puede hacer qué», comprobaciones en servidor y migración v17 (hito de roles y permisos por canal).
- [x] Rediseño de la interfaz: barra lateral con secciones y favoritos, cabecera con miembros y búsqueda, mensajes agrupados, separadores de día, compositor con menciones y formato, paneles de hilo y búsqueda, paleta, menús contextuales, esqueletos y modo compacto real.
- [x] Compositor con formato (negrita, cursiva, tachado, código, bloque de código, citas, títulos, enlaces), autocompletado de menciones y atajos de teclado.
- [x] Mensajes directos de grupo con 2 o más personas, nombre generado o editable, color, añadir/quitar miembros, salir, permisos y panel propio (hito de DMs de grupo y borradores).
- [x] Vistas previas de archivos con visor propio para imágenes, PDF, vídeo, audio, texto, Markdown y CSV pequeños, miniaturas perezosas y rangos HTTP (hito de vistas previas de archivos).
- [x] Enlaces permanentes a notas, listas y temas de foro con tarjeta de vista previa en el chat.
- [x] Enlaces permanentes a mensajes concretos (`/m/:id`) con salto al canal y al día, resaltado, apertura de hilo y tarjeta con autor, canal y texto.
- [x] Envío programado y recordatorios con panel propio y cancelación.
- [x] Borradores por persona y conversación (canal, DM, grupo o hilo) con autoguardado local y en servidor, restauración, indicador en la lista y borrado al enviar o descartar (hito de DMs de grupo y borradores).
- [x] Emojis personalizados del espacio (hito de administración y personalización).
- [x] Plantillas de espacio y canal con catálogo incluido, biblioteca y editor propios por espacio y persona, vista previa, permisos por rol, colores de canal y guía en `docs/TEMPLATES.md` (hito de plantillas de espacio y canal).
- [ ] Comandos de barra y grupos de usuarios.
- [ ] Editor enriquecido con barra completa y vista previa.

## Hito — Foros (dentro de la fase 2)

**Estado: completado.**

- [x] Canales de tipo foro al crear un canal, con permiso de publicación para todos los miembros o solo moderadores.
- [x] Lista de temas con título, autor, etiquetas, número de respuestas, última actividad y estado (abierto, resuelto, cerrado); filtros por etiqueta, estado y autor, orden por actividad o recientes y buscador dentro del foro.
- [x] Página de tema con mensaje inicial y respuestas en orden, reutilizando las funciones del chat: edición, reacciones, menciones, adjuntos y menciones a agentes.
- [x] Citar una respuesta, marcar la solución, fijar una respuesta, suscribirse al tema y silenciarlo.
- [x] Moderación básica: cerrar y reabrir, editar título y etiquetas, mover un tema a otro foro y borrar temas con confirmación.
- [x] Auditoría del foro (`forum_audit`): creación del canal, temas, respuestas aceptadas o fijadas, cambios de estado, movimientos, borrados, suscripciones y permisos, visible en **Ajustes y auditoría**.
- [x] Agentes de tipo foro: un agente miembro del foro responde dentro del tema cuando se le menciona, con streaming y aprobaciones humanas, sin rehacer el puente ACP.
- [x] Pruebas de integración del servidor y unitarias del cliente, presupuesto de bundle y latencias propias del foro en `pnpm perf`.

## Hito — Notas, listas, programados y enlaces (fases 2 y 5)

**Estado: completado.**

- [x] Notas compartidas por canal, tema de foro y DM con bloques de título, párrafo, lista, casilla, código, cita, enlace, tabla simple e imagen; las imágenes son enlaces URL.
- [x] Edición concurrente por WebSocket con merge de texto de tres vías por bloque (sin CRDT) en el servidor, cursores y presencia de quién mira o escribe.
- [x] Historial de versiones con vista previa, restauración (crea versión nueva) y guardado manual o automático.
- [x] Listas por canal con columnas de texto, persona, fecha, estado y etiqueta; plantillas en blanco, tareas, proyecto y reunión.
- [x] Asignación de filas, filtro, orden, comentarios y vencimiento por fila; borrado permitido al creador o a administradores.
- [x] Inserción de una vista de nota o de lista en un mensaje del chat.
- [x] Mensajes programados a hora concreta y recordatorios sobre mensajes, con ticker en un solo proceso del servidor, panel propio y cancelación.
- [x] Tarjetas de vista previa al pegar enlaces internos a notas, listas y temas de foro.
- [x] Paneles nuevos con carga perezosa, presupuesto de bundle revisado con justificación escrita, pruebas de servidor y cliente con dos usuarios reales en edición concurrente, mediciones y capturas de escritorio y móvil.

## Hito — Llamadas de voz y vídeo (fase 4)

**Estado: completado en lo esencial (malla para grupos pequeños).**

- [x] Iniciar llamada en un canal de chat y en un DM, con participantes, quién habla, silenciar micrófono, activar cámara, compartir pantalla, minimizar y colgar.
- [x] WebRTC directo en malla con señalización propia por WebSocket, tope claro de 6 participantes y aviso al llegar al límite; sin servicios de pago.
- [x] Rejilla de vídeo adaptable, pantalla compartida destacada en escritorio y panel desplegable en móvil.
- [x] Tono y aviso al entrar alguien, aviso en el canal al empezar, confirmación antes de unirte si ya estás en otra llamada y estado «En llamada» junto al nombre en barra lateral, personas y mensajes.
- [x] Fallback de solo escuchar con explicación en pantalla si el navegador niega micrófono o cámara, y textos claros para errores de pantalla.
- [x] Mensaje final en el canal con duración y todas las personas que participaron.
- [x] Carga perezosa de `CallRoom` y su CSS, presupuesto de bundle revisado con justificación, accesibilidad por teclado y regiones en vivo.
- [x] Pruebas automáticas de señalización, permisos, tope, avisos y lógica de cliente, más prueba manual documentada con dos navegadores reales y capturas de escritorio y móvil.
- [x] Guía para levantar coturn open source en local (`NEXO_TURN_URL`, `NEXO_TURN_USERNAME`, `NEXO_TURN_CREDENTIAL`) en [docs/CALLS.md](docs/CALLS.md).
- [ ] SFU LiveKit para llamadas grandes (la malla actual es para grupos pequeños).
- [ ] Grabación, transcripción, audio del sistema al compartir pantalla y moderación/roles de llamada.

## Hito — Búsqueda global, enlaces permanentes y marcadores (fases 2 y 3)

**Estado: completado.**

- [x] Búsqueda global con FTS5 de SQLite y atajo `Ctrl/Cmd + Shift + F`: mensajes, temas de foro, notas, listas y personas, con filtros por tipo, canal, persona y fecha (hoy, esta semana, rango), resultados agrupados, coincidencias resaltadas sin distinguir tildes, navegación con teclado y permisos por canal.
- [x] Enlaces permanentes `/m/:id`: copiar desde el menú del mensaje, saltar al canal y al entorno del mensaje, resaltarlo y abrir el hilo si es una respuesta; tarjeta de vista previa con autor, canal y texto al pegarlo en el chat.
- [x] Marcadores privados en **Guardados** con etiqueta propia, nota corta, búsqueda por texto, filtros por etiqueta, edición, borrado y apertura del mensaje.
- [x] No leídos con barra «Ir al primer mensaje no leído», separador «Nuevo» y memoria de la posición de desplazamiento por canal.
- [x] `SearchPanel`, `SavedPanel` y `BookmarkModal` con carga perezosa; presupuesto del bundle revisado a 170/34/204 KB gzip con justificación en `docs/PLAN.md`.
- [x] Pruebas automáticas de búsqueda con filtros y permisos, enlaces permanentes, marcadores y no leídos, más prueba de rendimiento con 10.000 mensajes (p95 4,14 ms) y prueba manual con dos cuentas.
- [x] Capturas revisadas en escritorio y móvil y documentación actualizada (README, ROADMAP, paridad, arquitectura y plan).

## Hito — Notificaciones (fases 2 y 9)

**Estado: completado en lo esencial.**

- [x] Preferencias por persona: solo menciones y respuestas a mis hilos, todo lo de canales que sigo o nada; ajustes por canal y por tema de foro (`todo`, `solo menciones`, `silenciado`), con prioridad tema > canal > modo general.
- [x] Palabras clave propias (hasta 30) que avisan en canales en Todo o Solo menciones y palabras clave (no en Nada), sin distinguir tildes ni mayúsculas y respetando límites de palabra.
- [x] Centro de notificaciones con leído/no leído, filtros de menciones, hilos y lo demás, salto al mensaje, marcar todo como leído y atajos de teclado (`Esc` cierra).
- [x] No molestar manual con duración opcional o sin límite y estado visible junto al nombre en barra lateral, personas y mensajes; horario de silencio con zona horaria.
- [x] Notificaciones del sistema (navegador y app Windows) que respetan No molestar y silencio en servidor y cliente; al pulsarlas abren el mensaje concreto (en Windows, mientras el aviso está en pantalla).
- [x] Resumen único al volver sin conexión o tras reconectar, agrupación de avisos consecutivos del mismo canal y badge de no leídos sin una notificación por mensaje.
- [x] Panel y bandeja con `React.lazy`, estilos propios, revisión en escritorio y móvil, presupuesto del bundle revisado a 191/39/230 KB gzip con justificación.
- [x] Pruebas automáticas de reglas, jerarquía, palabras clave, silencio, No molestar, agrupación, filtros y gating del sistema; prueba manual con dos cuentas reales y sondeo WebSocket en vivo.
- [ ] Push móvil/escritorio, correo y sonido configurable (fuera del alcance de este hito).

## Hito — Roles y permisos por canal (fases 1, 2 y 9)

**Estado: completado en código, documentación y pruebas; verificado con `pnpm check` y prueba manual en navegador con servidor temporal.**

- [x] Roles propios por espacio con nombre, color y permisos (`manageChannels`, `manageMembers`, `removeMembers`, `createInvites`, `manageAgents`, `moderateMessages`, `viewAudit`, `useCalls`), además de los roles base `owner`/`admin`/`member`; `owner` inmutable y permisos de `admin`/`member` editables.
- [x] Varios roles propios por persona (unión de permisos con el rol base), asignación solo owner/admin, sincronización al cambiar rol base o transferir propiedad y limpieza al borrar un rol.
- [x] Permisos por canal de escribir, reaccionar, abrir hilos, invitar y gestionar, con herencia del espacio y sobrescritura por roles y personas; el propietario siempre conserva todo.
- [x] Canales privados con acceso por roles y personas, sincronización de `channel_members`, privacidad frente al propietario y comprobaciones en servidor para mensajes, reacciones, hilos, foros, archivo, administración, agentes y llamadas.
- [x] Interfaz propia en Administrar espacio (pestaña **Roles y permisos** con guía, tarjetas por rol y por canal, editor de roles y roles por persona en Miembros) y modal **Permisos del canal** desde la cabecera y administración; aviso de solo lectura y llamada desactivada sin `useCalls`; tokens de tema y tarjetas, sin tablas apretadas.
- [x] Migración v17 (`workspace_roles`, `workspace_member_roles`, `channel_access_roles`, `channel_access_users`, `channels.permission_overrides`) que siembra roles base, asignaciones y accesos privados en espacios existentes; `SUPPORTED_SCHEMA_VERSION = 17`.
- [x] Pruebas: 15 nuevas de servidor en `roles-permissions.test.ts` (incluye denegaciones de los ocho permisos, agentes, canales privados, overrides, llamadas y migración v16→v17) y 3 de cliente en `lib/permissions.test.ts`; presupuesto revisado a 263/58/320 KB con justificación, documentación y seis capturas nuevas en `docs/screenshots/`.
- [ ] Llamadas reales con dos clientes, invitaciones por correo, alias de roles y permisos por mensaje o por archivo (fuera del alcance de este hito).

## Hito — Notificaciones finas y no molestar (fases 2 y 9)

**Estado: completado en código, documentación y pruebas; verificado con `pnpm check` y prueba manual en navegador con servidor temporal.**

- [x] Nivel por canal y por espacio (**Todo**, **Solo menciones y palabras clave** o **Nada**) desde el menú del canal, el menú del espacio y Ajustes de notificaciones, con el mismo estado y prioridad tema > canal > espacio.
- [x] No molestar por persona con horas, días ISO 1–7, zona horaria IANA y atajos de 30 minutos, 1 hora y hasta mañana (08:00 locales del día siguiente calculado en servidor), más sin límite; guardado en servidor.
- [x] `@aquí`/`@canal` como menciones con `broadcast` según el nivel del canal y palabras clave que avisan en Todo y Solo menciones y palabras clave, no en Nada.
- [x] Entrega agrupada por conversación (batcher de 1,5 s), sin duplicar toasts, título y cuerpo útiles, clic que marca el grupo como leído y abre el mensaje exacto, y acción Marcar como leído en Tauri.
- [x] Contador sin leer por canal y por espacio con punto de menciones aparte y badge del icono y del título; excluye mensajes propios y de agentes silenciados.
- [x] Sonidos propios por tipo de aviso con Web Audio API, silencio total, tema activo y movimiento reducido, sin librerías nuevas.
- [x] Migración v16 (`quiet_days`, `sound_enabled`, `muted_agents`, `notifications.broadcast`), pruebas de servidor (135 en 21 archivos) y cliente (141 en 25 archivos), presupuesto revisado a 258/57/315 KB gzip con justificación en `docs/PLAN.md`, documentación y seis capturas nuevas en `docs/screenshots/`.
- [ ] Probar en Windows real las acciones nativas de notificación de Tauri y el badge de overlay, y validar la salida de audio en distintos dispositivos.

## Hito — Administración y personalización del espacio (fases 1 y 2)

**Estado: completado.**

- [x] Panel **Administrar espacio** con carga perezosa y CSS propio, seis pestañas accesibles con teclado (Ajustes, Miembros, Invitaciones, Canales, Emojis y Auditoría) y disponible para `owner`/`admin`.
- [x] Ajustes del espacio: nombre, icono (1 MB, raster por bytes mágicos), descripción, color y política de creación de canales; cada cambio queda en `workspace_audit`.
- [x] Invitaciones gestionadas: etiqueta, caducidad (incluidas horas personalizadas), máximo de usos, estados activa/agotada/caducada/revocada, copiar enlace y revocar; el código antiguo se conserva como invitación por defecto.
- [x] Miembros: roles dueño/administrador/miembro, cambio de rol y transferencia de propiedad solo por el dueño, suspensión, reactivación, expulsión, presencia y estado. El expulsado o suspendido pierde el acceso al momento mediante `workspace.access_revoked` y el cliente pasa al estado sin espacios o al siguiente espacio.
- [x] Canales: creación pública/privada según la política del espacio, archivar y desarchivar con modo solo lectura en chat y foros, sección **Archivados** y favoritos ordenables por persona guardados en el servidor (`favorites.updated`).
- [x] Perfil y estado: nombre visible, cargo, biografía corta, avatar (2 MB) y estado con emoji, texto y caducidad opcional; visible junto al nombre en barra lateral, Personas y mensajes, con ocultación automática al caducar.
- [x] Emojis personalizados: subida por administradores con validación real de formato (PNG/JPEG/GIF/WebP, 128 KB, hasta 100), búsqueda en el selector, uso en reacciones y `:nombre:`, copiar código y borrado seguro con limpieza de reacciones y archivo.
- [x] Interfaz: `WorkspaceAdminPanel` y `ProfileModal` con `React.lazy` y CSS propio, trampa de foco en modales, revisión en escritorio y móvil, presupuesto del bundle revisado a 205/42/247 KB gzip con justificación en `docs/PLAN.md`.
- [x] Pruebas automáticas de permisos, ajustes y auditoría, invitaciones, membresía con corte de acceso en directo, canales privados, archivado, favoritos, perfil/estado y emojis; prueba manual con dos cuentas reales y capturas; README, matriz de paridad y arquitectura actualizados.
- [ ] Invitaciones por correo, emojis animados o alias por emoji y auditoría de mensajes/sesiones (los roles granulares y los permisos por canal se completaron en el hito siguiente).

## Hito — Acceso remoto con Cloudflare Tunnel y Tailscale (fases 1 y 4)

**Estado: completado en lo esencial (acceso web por túneles; llamadas entre redes con Tailscale/coturn).**

- [x] Servidor detrás de proxy o túnel: cabeceras reenviadas (`CF-Connecting-IP`, `X-Forwarded-For`, `X-Forwarded-Proto`, `X-Forwarded-Host`) aceptadas solo desde `NEXO_TRUSTED_PROXIES`; IP real del limitador sin falsificación; `COOKIE_SECURE=auto` marca `Secure` con el HTTPS real; WebSocket `/ws` por `wss://` con comprobación de origen.
- [x] `NEXO_PUBLIC_URL` opcional para enlaces de invitación y permanentes, `GET /api/config` y `inviteUrl` en la invitación; `NEXO_CORS_ORIGINS` configurable manteniendo el comportamiento local.
- [x] Llamadas entre redes: candidato ICE automático con la IP `100.x` de Tailscale cuando el WebSocket entra por Tailscale, `NEXO_ICE_EXTRA_CANDIDATES` opcional y guía de combinación de Tailscale + coturn; aviso en la sala si la conexión es HTTP fuera de localhost.
- [x] Guías paso a paso en `docs/REMOTE.md`: Cloudflare Tunnel (con dominio y túnel rápido `trycloudflare` solo para pruebas), Tailscale Serve/Funnel, variables por caso, comprobaciones y combinación con coturn; enlazadas desde README y `docs/CALLS.md`.
- [x] `pnpm remote:check`: valida proxies, URL pública, cookies, CORS, candidatos ICE, TURN, proxies y herramientas instaladas, y compara la configuración con el servidor en marcha.
- [x] Pruebas automáticas de cabeceras reenviadas, proxies de confianza, orígenes permitidos, IP real del limitador, URL pública, cookies y candidatos ICE; documentación y changelog actualizados.
- [ ] Servicios de medios dedicados (SFU LiveKit y TURN gestionado o efímero) para llamadas grandes y NAT muy restrictiva.

## Hito — Automatizaciones (fases 5 y 6)

**Estado: completado en lo esencial (motor local sin cola persistente).**

- [x] Panel **Automatizaciones** para administradores: crear, activar, pausar, editar, duplicar y borrar reglas con nombre, descripción, disparador y acciones encadenadas; historial con hora, resultado y error; auditoría.
- [x] Disparadores por mensaje (palabra, persona y etiqueta), tema o respuesta de foro, fila añadida o actualizada de lista y hora fija o diaria.
- [x] Acciones para enviar mensaje, crear fila, abrir tema, avisar a una persona y mencionar a un agente con contexto; plantillas con datos del disparo y vista previa antes de activar.
- [x] Seguridad: solo `owner`/`admin` crean y editan; las menciones a agentes respetan límites, modo de prueba y aprobaciones; anti-bucle por cadena (máx. 5), límite de 10 ejecuciones por minuto por regla y auditoría (`automation_audit`).
- [x] Editor visual por bloques con `React.lazy` para panel y editor; usable con teclado y revisado en móvil; presupuesto del bundle revisado a 181/36/217 KB gzip con justificación.
- [x] Pruebas automáticas de cada disparador y acción, anti-bucle, límite por minuto, permisos, aislamiento de canales privados, agente en modo prueba/aprobación/límite e historial; prueba manual con dos cuentas y agente demo; capturas de escritorio y móvil.
- [ ] Cola persistente, reintentos y acciones adicionales (reacción, archivo, formulario) para workflows avanzados.

## Hito — Importación desde Slack y Discord (fases 2 y 8)

**Estado: completado en lo esencial (importa exportaciones estáticas; sin API ni cuentas de Slack o Discord).**

- [x] Importación de Slack desde el ZIP de exportación estándar: canales públicos y privados si vienen, DMs y grupos, usuarios con nombre y correo si aparece, mensajes con fecha y autor, formato básico, menciones y enlaces internos convertidos a Nexo, hilos, reacciones, bots como miembros sin acceso y adjuntos si los binarios están en `files/`.
- [x] Importación de Discord desde JSON o ZIP de DiscordChatExporter: canales de texto, autores, fechas, adjuntos relativos en `_Files`, respuestas citadas en el texto, reacciones, emojis personalizados, menciones, bots y canales de foro o hilos tratados como canales de texto normales con aviso.
- [x] Pantalla de importación reutilizable en **Administrar espacio → Importar** y en la pantalla de acceso de una instalación vacía junto al ZIP propio: subir, analizar, resumen previo de canales/mensajes/usuarios/archivos y avisos, progreso con cancelación sin dejar el espacio a medias y resumen final de lo omitido y por qué.
- [x] Usuarios importados como miembros con autoría conservada y sin inicio de sesión hasta recibir una invitación que reclama el perfil; límites de subida, ZIP y adjuntos; protección contra ZIP corruptos, rutas maliciosas, bombas y JSON inválidos; sin importar tokens, contraseñas ni integraciones.
- [x] Guía `docs/IMPORT.md` con exportación paso a paso de Slack y Discord, qué se importa y qué no, foros de Discord como canales normales, límites y seguridad; enlazada desde README; `PARITY.md`, `ROADMAP.md`, `CHANGELOG.md` y `docs/PLAN.md` actualizados.
- [x] Fixtures reales de ambos formatos, 6 pruebas de integración, `SourceImportPanel` en trozo perezoso y presupuesto del bundle revisado a 213/44/255 KB gzip con justificación.
- [ ] Integraciones activas, llamadas, Huddles, Clips, Canvas y listas de Slack, hilos nativos de foros de Discord y adjuntos enlazados a la CDN de Discord (no se descargan).

## Hito — Instalador de escritorio 0.2.0 para Windows (fase 9)

**Estado: completado en lo esencial (instalador por usuario sin firma y actualización manual).**

- [x] Versión 0.2.0 en todos los paquetes, `Cargo.toml`, `Cargo.lock`, `tauri.conf.json`, título de la ventana, pantalla de acceso, estado de escritorio y `GET /api/health` (`{"name":"Nexo","version":"0.2.0"}`).
- [x] Instalador NSIS por usuario (`currentUser`) con producto `Nexo`, editor `Nexo`, icono propio, textos en español e inglés, accesos directos en escritorio y menú Inicio; archivo final `releases/Nexo_0.2.0_x64-setup.exe` (28 997 777 bytes / 27,65 MiB; SHA-256 `555573a7899caa97e5a8410acfa2dbc3dea477322bb635e739ef94071b0bf876`), copia idéntica del bundle NSIS. Gancho NSIS `NSIS_HOOK_POSTUNINSTALL` (`nsis/hooks.nsh`) para borrar siempre `HKCU\Software\Nexo` al desinstalar aunque se conserven los datos.
- [x] Servidor incluido como recurso: Node.js 24, servidor desplegado con dependencias (`pnpm deploy --legacy`) y web compilada en `resources/`. La app instalada arranca el servidor en `127.0.0.1:4000`, reutiliza un Nexo que ya escuche ahí, elige un puerto libre si el 4000 está ocupado por otro servicio, espera a que esté listo y detiene el servidor hijo al salir.
- [x] Datos estables en `%LOCALAPPDATA%\NexoData` (`nexo.db`, `uploads/`, `backups/`, `server.log`), fuera de la carpeta del programa (`%LOCALAPPDATA%\Nexo`), con `NEXO_DATA_DIR` como alternativa.
- [x] Escritorio: estado de conexión y versión en la barra lateral, título `Nexo 0.2.0`, **Acerca de** con versión/servidor/datos, enlaces externos abiertos en el navegador, descargas con diálogo nativo (ZIP de exportación y adjuntos, por bloques, con Descargas como carpeta inicial), subida de archivos, avisos de llamada y notificaciones nativas.
- [x] Permisos ACL de Tauri para los comandos propios (`desktop_info`, `open_external`, `pick_save_path`, `write_download_chunk`, `desktop_quit`) generados desde `build.rs` y declarados en `capabilities/default.json`.
- [x] Prueba real del artefacto final: instalación silenciosa como usuario y apertura desde el acceso directo del menú Inicio, cuenta nueva, espacio inicial y segundo espacio, mensajes, foro con tema y respuesta, adjunto subido y descargado con diálogo nativo, notificaciones, notificación nativa, llamada con permiso de micrófono y aviso, exportación ZIP con diálogo nativo abierto en Descargas y contenido verificado, enlace externo abierto en el navegador y URL no permitida rechazada, cierre limpio, reapertura sin pérdida de datos, reutilización de servidor existente en el puerto 4000, puerto ocupado por otro servicio, y desinstalación limpia (`/S`) que elimina programa, accesos directos, entrada de desinstalación y `HKCU\Software\Nexo`, conservando `%LOCALAPPDATA%\NexoData`.
- [x] Documentación: `docs/DESKTOP.md`, README, `docs/PLAN.md`, `docs/PARITY.md`, `ROADMAP.md` y `CHANGELOG.md` con ruta, tamaño y SHA-256 del instalador, instalación, aviso de SmartScreen, actualización manual, datos y desinstalación.
- [ ] **Para los siguientes hitos:** firma de código del instalador; cifrado de datos en reposo y copias; agentes en llamadas; instaladores para macOS y Linux. (Las actualizaciones automáticas se completaron en el hito posterior de actualizaciones automáticas.)

## Hito — Pulido de interfaz 0.2.1 (fases 2, 8 y 9)

**Estado: completado; instalador 0.2.1 compilado y interfaz recorrida en escritorio y móvil.**

- [x] Menú **Más acciones** en cabecera móvil (≤720 px) para chat y foro; botón de canal de Programados sin doble `#` y subtítulo legible; compositor móvil sin desbordes con herramientas principales visibles; acciones de mensaje táctiles sin pastilla blanca.
- [x] Paneles flotantes superpuestos entre 1041 y 1560 px sin estrechar el chat; **Listas** con **Fecha límite** integrada y sin **Vencimiento** duplicado; **Actividad** con punto de no leído sin tapar la hora y tooltips en textos largos; **Administración** con pestaña activa visible, sin scrollbar nativa y selector de archivo estilizado; tamaños legibles en la auditoría de copias.
- [x] Foco atrapado con `trapTabKey` compartido en modales, paleta de comandos y sala de llamadas; `aria-modal` y restauración del foco previo en paleta y llamada.
- [x] Capturas antes/después en `docs/screenshots/pulido-0.2.1/`.
- [x] Presupuesto sin relajar (213/44/256 KB): 212,54 KB JS, 43,42 KB CSS y 255,96 KB total gzip; reglas CSS duplicadas podadas en `app.css` y justificación en `docs/PLAN.md`.
- [x] Versión `0.2.1` en paquetes, Tauri, título de ventana, `NEXO_VERSION`, `AGENT_VERSION` y `/api/health`; instalador `releases/Nexo_0.2.1_x64-setup.exe` (29 033 802 bytes / 27,69 MiB, SHA-256 `1df6f27453af2befbaf295bfc4b305779b5b1cd508bb44f56d62b8e25e2712fc`) con recursos actualizados.
- [x] Pruebas nuevas de foco, Listas y auditoría de copias; `pnpm check` en verde.
- [ ] **Prueba manual recomendada:** instalar `Nexo_0.2.1_x64-setup.exe` en limpio o sobre 0.2.0, recorrer escritorio/móvil y desinstalar (la verificación funcional completa del instalador se hizo sobre 0.2.0).

## Hito — DMs de grupo y borradores (fase 2)

**Estado: completado; verificado con pruebas automáticas y `pnpm check` en verde.**

- [x] DMs de grupo con 2 o más personas además del 1:1: nombre generado con los nombres de pila o editable (máx. 60), color de paleta compartida o determinista, avatar con iniciales, hasta 20 miembros y sin deduplicación por `dm_key`.
- [x] Permisos de grupo: cualquier miembro añade personas del espacio; quien creó el grupo o `owner`/`admin` del espacio puede quitar a otras personas; cualquiera puede salir; al salir el creador la propiedad pasa al miembro más antiguo y al salir la última persona se borra el canal. Aislamiento del espacio y del grupo con 404/403. El 1:1 sigue intacto. Sin conversión a canal privado (decisión del hito).
- [x] Los grupos aparecen en la barra lateral, el selector de nuevo mensaje y la paleta, y funcionan como cualquier conversación en no leídos, menciones, notificaciones, actividad, búsqueda, notas, listas, llamadas, programados, exportación e importación. Los agentes solo responden en grupos si se les menciona; Slack `mpims.json` se importa como grupo.
- [x] Interfaz de creación: pestañas **Directo** y **Grupo** en **Nuevo mensaje**, búsqueda de personas sin distinguir tildes, selección múltiple con chips, recuento, botón **Crear grupo** (mínimo 2) y estados vacíos; cabecera de grupo con avatar, color, contador y subtítulo; `GroupPanel` perezoso con edición de nombre y color, miembros con estados y chips, añadir, quitar con confirmación y salir del grupo.
- [x] Borradores por persona y conversación (canal, DM, grupo o hilo): tabla `drafts`, `GET/PUT /api/channels/:id/drafts`, resumen en bootstrap y limpieza al enviar; autoguardado local inmediato y en servidor con 600 ms de espera, restauración al abrir, volcado con `keepalive` al desmontar, indicador **Borrador** con extracto en la lista de conversaciones y en el panel de hilo, y botón **Descartar**.
- [x] Pruebas nuevas: 5 de servidor (creación, edición, permisos, conversación y borradores) y 9 de cliente (utilidades de grupo y caché/restauración de borradores). Totales: **115 de servidor y 80 de cliente**; `pnpm check` en verde.
- [x] Presupuesto del bundle revisado a **218/45/262 KB** gzip (medido 217,69/44,15/261,84 KB; margen 0,31/0,85/0,16 KB) con justificación en `docs/PLAN.md` y `AGENTS.md`; sin librerías nuevas. Documentación actualizada (README y traducciones, paridad, arquitectura, roadmap, plan y changelog).
- [ ] **Para los siguientes hitos:** conversión de grupo a canal privado, grupos de usuarios y comandos de barra.

## Hito — Vistas previas de archivos (fases 2 y 3)

**Estado: completado; verificado con pruebas automáticas y `pnpm check` en verde.**

- [x] Visor propio cargado con `React.lazy` y CSS propio: imágenes con zoom, ajustar y descargar; PDF con páginas, zoom y navegación por teclado; vídeo y audio con controles, tiempo y velocidad; texto y Markdown con desplazamiento; CSV con encabezado fijo, detección de delimitador y límite de 500 filas/50 columnas.
- [x] Modal accesible con foco atrapado, `Esc`, restauración del foco y bloqueo del desplazamiento; botones de descarga y abrir en pestaña; estados de carga, error y reintento; aviso claro para tipos no soportados o texto/CSV de más de 256 KB.
- [x] Miniaturas perezosas en el chat para imágenes y PDF con `IntersectionObserver`, placeholder de proporción estable y sin peticiones fuera de pantalla; los adjuntos se abren con botones en lugar de enlaces de descarga directa.
- [x] Servidor: mismo endpoint y comprobación de permisos de canal, rangos HTTP (`206`, `Accept-Ranges`, `Content-Range`, `416`), MIME inline seguro (sin HTML ni SVG) y `X-Frame-Options: SAMEORIGIN` solo para `/api/files/` para el visor PDF; texto/CSV grande se sirve como descarga.
- [x] Pruebas nuevas de servidor (rangos, permisos, MIME seguro y límites) y cliente (clasificación, CSV, PDF, tiempos y zoom), `pnpm check` en verde y presupuesto revisado a **225/47/272 KB** con justificación en `docs/PLAN.md` y `AGENTS.md`.
- [x] Documentación: README y traducciones, guía [docs/FILES.md](docs/FILES.md), paridad, arquitectura, roadmap, plan y changelog.
- [ ] **Para los siguientes hitos:** cuotas por espacio, más tipos de documento (ZIP/Office) y edición de archivos.

## Hito — Actualizaciones automáticas (fase 9)

**Estado: completado en código y verificado con pruebas, `cargo check` y `pnpm check`; la release 0.3.0 se compila y publica después de fusionar la PR.**

- [x] Updater oficial de Tauri 2 con GitHub Releases (`releases/latest/download/latest.json`), firma minisign propia y `createUpdaterArtifacts: true`; el instalador sigue sin firma Authenticode de Windows.
- [x] Comprobación silenciosa al arrancar y cada 4 horas; diálogo propio con versión, notas, tamaño, progreso y botones **Actualizar ahora** / **Más tarde**; «Más tarde» recuerda la versión.
- [x] Instalación en silencio, reinicio limpio, parada previa del servidor incluido y aviso legible con enlace a la release si falla; `%LOCALAPPDATA%\NexoData` no se toca.
- [x] Comprobación manual en **Ajustes**, en la paleta y en **Ayuda → Buscar actualizaciones**, con versión actual visible.
- [x] Script `pnpm release` con validación de versiones y notas, compilación firmada, `latest.json`, subida en borrador y publicación como latest; guía completa en `docs/UPDATES.md`.
- [x] Pruebas de versión, notas, tamaño, progreso, estados, versión pospuesta y render del diálogo y de Ajustes.
- [ ] Compilar y publicar la release 0.3.0 y probar una actualización real entre dos versiones (se hace tras fusionar la PR).
- [ ] Firma de código de Windows (Authenticode).

## Hito — Plantillas de espacio y canal (fase 2)

**Estado: completado; verificado con pruebas automáticas, `pnpm check` en verde y prueba manual en el navegador.**

- [x] Cuatro plantillas de espacio incluidas («Proyecto de software», «Equipo pequeño», «Comunidad open source» y «Con agentes») con canales, descripciones, colores, permisos sensatos, notas y listas iniciales; **Empezar en blanco** siempre visible.
- [x] Cinco plantillas de canal incluidas (Anuncios, Proyecto, Soporte, Voz y llamada y Agentes) con descripción, color, permiso de escritura, fijados de bienvenida y guía corta.
- [x] Biblioteca y editor propios en la barra lateral: ver, duplicar, crear, editar y borrar plantillas del espacio (solo `owner`/`admin`, con auditoría) o personales (cada persona); las incluidas solo se duplican.
- [x] Vista previa de canales, notas, listas, permisos y fijados; los canales con nombre repetido, ya existente o inválido se omiten con un aviso claro y el servidor aplica la misma regla.
- [x] Migración v15 con `channels.color` y `creation_templates`; `POST /api/workspaces` y `POST /api/workspaces/:id/channels` aceptan `templateId`; rutas de plantillas con validación Zod y permisos; canales de chat con permiso solo para administradores bloquean la escritura al resto y muestran banner de solo lectura.
- [x] Pruebas de servidor (8) y cliente (16), presupuesto revisado a 248/56/304 KB con justificación en `docs/PLAN.md`, documentación y cinco capturas nuevas.
- [ ] Incluir el color de canal en la exportación e importación propias (hoy se conserva el valor por defecto) y en el importador de Slack o Discord.

## Fase 3 — Búsqueda, archivos y retención

**Estado: parcial, con búsqueda de texto completo local funcionando.**

- [x] Índice de texto completo con permisos por canal (FTS5 de SQLite; OpenSearch queda para escala mayor).
- [x] Vistas previas propias de imágenes, PDF, vídeo, audio, texto, Markdown y CSV pequeños con miniaturas perezosas, permisos, rangos HTTP y presupuesto revisado (hito de vistas previas de archivos).
- [ ] Cuotas, tipos permitidos y análisis de archivos.
- [ ] Retención configurable y exportación de un espacio.
- [ ] Almacenamiento S3 compatible para despliegues grandes.

## Fase 4 — Voz y vídeo

**Estado: parcial, con llamadas propias en malla WebRTC funcionando de extremo a extremo.**

- [x] Llamadas de audio y vídeo en canales y DM con WebRTC en malla, señalización propia y coturn opcional documentado.
- [x] Llamadas entre redes distintas: candidatos ICE de Tailscale (`100.x`), `NEXO_ICE_EXTRA_CANDIDATES` y guía de combinación Tailscale + coturn; aviso de conexión no segura en `http://` fuera de localhost.
- [x] Compartir pantalla (destacada en escritorio y desplegable en móvil).
- [ ] Migrar a LiveKit para llamadas grandes (más de 6 participantes).
- [ ] Grabación y transcripción.
- [ ] Agentes en llamadas (participación de agentes en voz y vídeo; siguiente hito).
- [ ] Clips de vídeo y audio.
- [ ] Controles de moderación y permisos por canal para llamadas.

## Fase 5 — Canvas y Listas

**Estado: parcial, con una primera versión propia funcionando de extremo a extremo.**

- [x] Canvas colaborativo con editor propio por bloques, WebSocket, merge de texto de tres vías, presencia y cursores.
- [x] Listas con columnas configurables, plantillas, asignación, filtro, orden, comentarios y vencimiento por fila.
- [x] Historial de versiones con ver y restaurar, y permisos por canal.
- [ ] Comentarios y menciones dentro de Canvas (las listas ya tienen comentarios por fila).
- [x] Automatizaciones de listas: disparadores al añadir o cambiar filas y acción para crear filas.
- [ ] Vistas guardadas.
- [ ] Migrar el editor a Yjs + TipTap si la edición colaborativa necesita más precisión.

## Fase 6 — Workflows

**Estado: parcial, con automatizaciones locales funcionando de extremo a extremo.**

- [x] Motor de automatizaciones local con reglas, disparadores, acciones encadenadas, historial y auditoría (sin cola persistente todavía).
- [x] Disparadores por mensaje, foro, lista y horario.
- [x] Acciones sobre canales, foros, listas, personas y agentes.
- [x] Historial de ejecuciones y límites anti-bucle y por minuto.
- [ ] Cola persistente y reintentos.
- [ ] Disparadores por reacción o formulario y acciones sobre archivos.

## Fase 7 — Agentes, SDK y MCP

**Estado: parcial, con agentes ACP y su control de seguridad funcionando de extremo a extremo en local.**

- [x] Protocolo ACP v1 por WebSocket (`/acp`) y puente a agentes locales por stdio (`packages/acp`).
- [x] Agentes como miembros: identidad, perfil, avatar, canales o DM, historial reciente, streaming con «escribiendo…» y permisos por canal.
- [x] Tokens de agente con alcance por espacio y canales, guardados como hash y con rotación; gestión solo para administradores.
- [x] Herramientas propias del agente visibles en el canal y aprobaciones humanas (`session/request_permission`) con tarjeta en el canal y bandeja en el panel Agentes.
- [x] Cancelación de turnos desde la interfaz, con texto parcial guardado y auditoría.
- [x] Auditoría de agentes (`agent_audit`): altas, tokens, conexiones, turnos, herramientas y aprobaciones.
- [x] Adaptadores preconfigurados para Claude Code y Codex por ACP, más un agente de demostración local gratuito.
- [x] Agentes en canales de foro: responden dentro del tema cuando se les menciona, con el título y estado del tema en el contexto, streaming y aprobaciones.
- [x] Límites y presupuesto por agente: turnos por hora y por día, tokens y coste diario si el adaptador informa uso, timeout por turno, avisos en el canal y en el panel **Agentes**.
- [x] Modo de prueba por agente: lee y propone, pero el servidor rechaza cualquier herramienta con efecto que pida permiso y muestra qué habría hecho.
- [x] Políticas de aprobación por agente y canal (`always`, `never`, `outside_test`), con prioridad de canal concreto y herramienta concreta.
- [x] Defensa ante instrucciones maliciosas: contenido marcado como no confiable, neutralización de intentos de inyección, auditoría de hallazgos y bloqueo de menciones cruzadas entre agentes.
- [x] Pruebas del puente, del flujo de agente y del control de seguridad, y medición de latencias (`pnpm perf:agents`).
- [ ] API REST versionada con OpenAPI (ya hay REST de agentes y eventos `agent.*` internos).
- [ ] SDK TypeScript y Python.
- [ ] Servidor MCP y cliente MCP.
- [ ] Trazas distribuidas de cada acción y permisos granulares por herramienta.
- [ ] Entrega a una persona de acciones de riesgo fuera de las aprobaciones del canal (bandeja dedicada, turnos de guardia).

## Fase 8 — Empresa y federación

- [ ] SSO SAML/OIDC y SCIM.
- [ ] Auditoría general, retención y políticas por espacio (foros y agentes ya tienen auditoría propia).
- [ ] Slack Connect propio: federación entre instalaciones de Nexo.
- [x] Importador de exportaciones de Slack (ZIP estándar) y de Discord (DiscordChatExporter), con análisis previo, avisos y cancelación; guía en `docs/IMPORT.md`.
- [ ] Roles granulares y grupos de usuarios.

## Fase 9 — Aplicaciones y escala

- [x] Aplicación de escritorio para Windows con Tauri 2 (ventana propia, icono, menú nativo, atajos, notificaciones, bandeja, tema del sistema y comprobación del servidor al arrancar).
- [x] Instalador Windows 0.2.1 por usuario con servidor incluido, arranque automático y datos en `%LOCALAPPDATA%\NexoData`; instalación, uso y desinstalación probados a fondo con 0.2.0 y 0.2.1 recompilado con el pulido (hitos del instalador de escritorio y del pulido).
- [x] Actualizaciones automáticas firmadas con el updater de Tauri 2 y GitHub Releases (hito de actualizaciones automáticas; la primera instalación de 0.3.0 desde 0.2.1 es manual).
- [ ] Firma de código de Windows del instalador (siguiente hito; SmartScreen sigue avisando).
- [ ] Cifrado en reposo de datos y copias (siguiente hito).
- [ ] Aplicación móvil con React Native y Expo.
- [ ] Gateway WebSocket separado y workers.
- [ ] Despliegue Kubernetes/Helm y recuperación a un punto en el tiempo.
- [ ] Pruebas de carga con 10.000 usuarios concurrentes y 200 mensajes/s.

## Métricas objetivo

Las metas se medirán con mediciones locales repetibles y pruebas de carga antes de una 1.0:

| Métrica                  | Objetivo p95 |
| ------------------------ | ------------ |
| Eco local del mensaje    | < 50 ms      |
| Acuse del servidor       | < 200 ms     |
| Entrega a otra persona   | < 300 ms     |
| Cambio de canal en caché | < 100 ms     |
| Búsqueda                 | < 300 ms     |
| Carga inicial            | < 2 s        |
| Animaciones              | 60 fps       |
| Memoria del escritorio   | < 400 MB     |

## Riesgos abiertos

- **Escala de SQLite.** Suficiente para un equipo pequeño; el camino a Postgres está documentado, pero no implementado.
- **Búsqueda.** FTS5 de SQLite funciona en local y está medido con 10.000 mensajes (p95 ~4 ms), pero el índice vive en el mismo proceso y no reemplaza a OpenSearch para despliegues grandes o federados.
- **Tiempo real.** Un solo proceso con hub en memoria; no hay puente entre réplicas todavía.
- **Llamadas.** La malla WebRTC funciona para hasta 6 participantes y necesita señalización en el mismo proceso; las llamadas activas se pierden si el servidor se reinicia y no hay grabación, transcripción, moderación ni credenciales TURN efímeras. En NAT estricta sin coturn configurado puede no haber conexión; la guía local está en `docs/CALLS.md`.
- **Automatizaciones.** El planificador y la ejecución corren en el proceso del servidor; no hay cola persistente ni reintentos, y los disparadores de mensaje ignoran agentes, DM y foros. Las acciones usan como actor a quien creó la regla.
- **Notificaciones.** No hay push ni correo externo por decisión del proyecto; el resumen al reconectar se calcula en el servidor a partir de la última marca guardada en `localStorage` de cada navegador y las notificaciones no leídas. En Windows, el plugin de notificaciones solo informa del clic mientras el aviso sigue en pantalla, no una vez movido al Centro de actividades.
- **Seguridad.** Faltan verificación de correo, recuperación de contraseña, auditoría general del espacio y límites distribuidos. Los foros tienen auditoría propia (`forum_audit`) y permisos de publicación/moderación; los agentes tienen auditoría propia (`agent_audit`), aprobaciones humanas, límites, modo de prueba y defensa básica ante inyección. Las notas y listas comprueban pertenencia al canal, pero no tienen auditoría propia ni cifrado en reposo.
- **Programados y notas.** El ticker de mensajes programados y recordatorios corre en el proceso del servidor; con varias réplicas hará falta un coordinador o cola persistente. La edición concurrente de notas usa merge de texto por bloque, no CRDT, y las imágenes son enlaces externos.
- **Agentes.** El puente y el flujo ACP funcionan y están medidos en loopback; la calidad y la latencia con Claude Code o Codex dependen de sus adaptadores y de sus modelos externos, que no se incluyen en el repositorio.
- **Clientes nativos y escritorio.** La app de escritorio de Windows (Tauri 2) tiene instalador 0.2.1 y funciona de punta a punta. Desde 0.3.0 se actualiza sola con firma del updater y GitHub Releases; el instalador sigue sin firma Authenticode (SmartScreen avisa) y la primera instalación de 0.3.0 desde 0.2.1 es manual. La firma de código, el cifrado en reposo y los agentes en llamadas quedan para los siguientes hitos, igual que la app móvil con Expo.
