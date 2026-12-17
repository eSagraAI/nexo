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
- Tema claro/oscuro, densidad cómoda/compacta y movimiento reducido.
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

- `users`: cuenta, perfil, estado y hash de contraseña.
- `sessions`: hash del token, caducidad y usuario.
- `workspaces`: espacio, slug, invitación y creador.
- `workspace_members`: rol y fecha de entrada.
- `channels`: canal público, privado o DM; `last_seq` por canal.
- `channel_members`: rol, `last_read_seq` y fecha de entrada.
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
- `workspace_audit`: registro de ajustes, invitaciones, miembros, canales y emojis del espacio.

La secuencia es por canal. Los mensajes raíz y las respuestas comparten secuencia; el cliente ordena y agrupa por `parent_id`.

## 8. Permisos

- Un usuario debe pertenecer al espacio para ver canales, personas y búsqueda.
- Un usuario debe pertenecer al canal para leer o escribir mensajes y archivos.
- Los canales privados no aparecen en el catálogo de descubrimiento.
- Solo el autor edita su mensaje; autor, `owner` o `admin` del espacio pueden borrarlo.
- Las invitaciones se aceptan con sesión; el registro con invitación crea la cuenta y une al espacio en una transacción.
- Los archivos se sirven solo a miembros del canal o a quien los subió antes de adjuntarlos.
- Solo `owner` y `admin` crean, editan, duplican, activan, pausan y borran automatizaciones; el resto de miembros ve solo las reglas, ejecuciones y auditoría de canales a los que pertenece.
- Solo `owner` y `admin` administran el espacio (ajustes, icono, invitaciones, emojis, archivar canales) y consultan la auditoría; solo `owner` cambia roles y transfiere la propiedad; los administradores pueden suspender o expulsar miembros, pero no al propietario ni a otros administradores; nadie se suspende, expulsa ni cambia su propio rol.
- La política `allow_member_channel_creation` decide si cualquier miembro crea canales o solo los administradores. Los canales archivados son de solo lectura (mensajes, reacciones, temas y unión) hasta desarchivarlos.
- Un miembro suspendido o expulsado pierde el acceso al momento: deja de aparecer en bootstrap, canales y búsqueda, y recibe `workspace.access_revoked` en directo.
- Los emojis personalizados solo los suben y borran administradores; se validan por bytes mágicos (PNG/JPEG/GIF/WebP, sin SVG), con límite de 128 KB y 100 por espacio. Al borrar uno se eliminan sus reacciones, su archivo y se avisa al espacio.

## 9. Tiempo real

- WebSocket autenticado por cookie de sesión.
- Eventos de mensaje, reacción, borrado, presencia, escritura, perfil y refresco de espacio.
- El cliente aplica eventos al canal activo y refresca el bootstrap cuando cambia la estructura.
- `clientMsgId` evita duplicados si el cliente reintenta un envío.
- Al reconectar, el cliente vuelve a pedir bootstrap y mensajes.
- Las automatizaciones emiten `automations.refresh` al cambiar reglas o ejecuciones y `automation.notification` al avisar a una persona.
- Las notificaciones emiten `notification.created` (con el aviso y `system`, calculado en servidor según No molestar y horario de silencio) y `notifications.refresh`; el cliente agrupa los avisos consecutivos del mismo canal y pide un resumen único al volver o reconectar.
- La administración emite `workspace.access_revoked` (con motivo `removed` o `suspended`) al expulsar o suspender, y `favorites.updated` al cambiar los favoritos de una persona; al recibir el corte, el cliente limpia el espacio activo, muestra un aviso y recarga sus espacios (o el estado vacío si no queda ninguno).

## 10. Rendimiento

Metas p95 para la 1.0: eco local < 50 ms, acuse < 200 ms, entrega < 300 ms, cambio de canal en caché < 100 ms, búsqueda < 300 ms, carga inicial < 2 s, 60 fps y < 400 MB de RAM en escritorio.

En esta etapa se mide lo que se puede repetir en local:

- `pnpm bundle:check` falla si el bundle web supera 205 KB de JS gzip, 42 KB de CSS gzip o 247 KB en total. Medido el 17 de diciembre de 2026 tras el acceso remoto y su verificación: 203,09 KB JS (681,36 KB sin comprimir), 41,09 KB CSS (204,86 KB sin comprimir) y 244,18 KB en total (gzip).
  - **Acceso remoto (mismo presupuesto, sin cambio):** el cliente suma +0,81 KB de JS y +0,02 KB de CSS gzip (sincronización de `publicUrl` en `App.tsx`, URL pública para enlaces, URLs ICE extra en `iceServers` del `RTCPeerConnection` con `buildCallIceConfig`/`openPeerConnection`, candidatos host de Tailscale, aviso de conexión insegura con su estilo en `calls.css` y el punto de inyección `location` de `CallRoom` para la prueba de render), sin trozos perezosos nuevos. El presupuesto 205/42/247 KB se mantiene y queda un margen de 1,91 KB JS, 0,91 KB CSS y 2,82 KB total.
  - **Justificación del presupuesto vigente (administración, antes 191/39/230 KB):** aquel hito añadió ~11,2 KB de JS y ~3,4 KB de CSS gzip. `WorkspaceAdminPanel` (7,80 KB gzip de JS + 2,05 KB de CSS) y `ProfileModal` (2,92 KB gzip de JS + 0,38 KB de CSS) se cargan con `React.lazy`, solo al abrir cada panel; el trozo principal quedó en 130,19 KB gzip (+3,14 KB) con favoritos en servidor, estado compartido, `:emoji:`, archivado, corte de acceso y estilos de avatar/estado/barra lateral. La justificación anterior (notificaciones: 181/36/217 → 191/39/230 KB) sigue en el historial de git y en el README.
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

| Fase | Resultado                                           | Estado                             |
| ---- | --------------------------------------------------- | ---------------------------------- |
| F0   | Definición, marca, licencias, paridad y ADR         | Hecha en lo esencial               |
| F1   | Monorepo, CI, diseño, cuentas, espacios, roles      | Parcial                            |
| F2   | Mensajería, archivos, búsqueda global, invitaciones | Alpha local                        |
| F3   | Búsqueda dedicada, cuotas, retención, exportación   | Parcial (FTS5 local)               |
| F4   | Huddles, Clips, voz y vídeo                         | Parcial (WebRTC y acceso remoto)   |
| F5   | Canvas y Listas                                     | Parcial (primera versión)          |
| F6   | Workflows                                           | Parcial (automatizaciones locales) |
| F7   | Agentes, SDK y MCP                                  | Parcial (ACP y control)            |
| F8   | SSO/SCIM, auditoría, federación, importador         | Pendiente                          |
| F9   | Escritorio, móvil, escala y alta disponibilidad     | Pendiente                          |

## 13. Riesgos

| Riesgo                                        | Mitigación                                                                     |
| --------------------------------------------- | ------------------------------------------------------------------------------ |
| SQLite no escala a un equipo grande           | Camino documentado a Postgres; medir antes                                     |
| Un solo proceso pierde presencia al reiniciar | Reintentos y bootstrap al reconectar; Valkey en fase posterior                 |
| Búsqueda FTS5 local no cubre escala grande    | Medido con 10.000 mensajes (p95 ~4 ms); OpenSearch queda como camino de escala |
| Permisos incompletos                          | Pruebas de aislamiento y revisión obligatoria                                  |
| Complejidad de agentes                        | Empezar con herramientas de solo lectura y aprobaciones                        |
| Copia de recursos de Slack                    | Guía clean-room y revisión de licencias                                        |

## 14. Definición de terminado

Una función está terminada cuando:

1. Tiene flujo de interfaz y API.
2. Respeta permisos y tiene prueba de aislamiento si aplica.
3. Tiene estados de carga, vacío y error.
4. Pasa lint, tipos, pruebas y build.
5. Está documentada en la matriz de paridad.
6. Se probó en el navegador o se indicó explícitamente qué no se pudo probar.
