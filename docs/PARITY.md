# Matriz de paridad con Slack

Esta matriz define qué significa «terminado» para Nexo. No es una copia de la interfaz de Slack: es una lista de capacidades con implementación propia.

Estados: **Hecho** (funciona y está probado), **Parcial** (hay una base utilizable, faltan partes), **Pendiente** (no implementado).

## Mensajería

| Capacidad                         | Estado    | Notas                                                                                                                                                                                                                  |
| --------------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Espacios de trabajo               | Hecho     | Crear, invitar, cambiar de espacio y aislamiento probado; dueño/admin editan nombre, icono, descripción, color y política de creación de canales con auditoría (`workspace_audit`)                                     |
| Roles base                        | Parcial   | `owner`, `admin`, `member`; cambio de rol y transferencia de propiedad (dueño), suspensión y expulsión con corte de acceso al momento; sin roles granulares                                                            |
| Canales públicos                  | Hecho     | Crear (según política del espacio), descubrir, unirse, salir, archivar/desarchivar (solo lectura)                                                                                                                      |
| Canales privados                  | Hecho     | Crear, añadir miembros y archivar; no aparecen en descubrimiento; se prueba el 404/403 para quien no es miembro                                                                                                        |
| Canales favoritos                 | Hecho     | Estrella por persona, sección **Favoritos** en la barra lateral y orden con flechas ↑/↓ guardado en servidor                                                                                                           |
| Mensajes directos 1:1             | Hecho     | Se crean desde una persona                                                                                                                                                                                             |
| Mensajes directos de grupo        | Pendiente | —                                                                                                                                                                                                                      |
| Hilos                             | Hecho     | Panel lateral, respuestas, contador                                                                                                                                                                                    |
| Menciones                         | Hecho     | Resaltado, no leídos y bandeja de menciones en Actividad                                                                                                                                                               |
| Reacciones                        | Hecho     | Emojis permitidos, alternar reacción y emojis personalizados del espacio                                                                                                                                               |
| Edición y borrado                 | Hecho     | Autor edita; autor o moderador borra                                                                                                                                                                                   |
| Archivos                          | Parcial   | Hasta 10 MB, imágenes en línea; sin vistas previas ni cuotas                                                                                                                                                           |
| Fijados y marcadores              | Hecho     | Fijados por canal; guardados privados por persona con etiqueta, nota corta, búsqueda, filtro por etiqueta y edición; canales favoritos ordenables en la barra lateral                                                  |
| Enlaces permanentes               | Hecho     | `/m/:id` copiable desde el menú: salta al canal y al día, resalta el mensaje y abre el hilo si es respuesta; `/notes/:id`, `/lists/:id` y `/forum/topics/:id`                                                          |
| Borradores                        | Pendiente | —                                                                                                                                                                                                                      |
| Envío programado y recordatorios  | Hecho     | Mensaje a hora concreta y recordatorio sobre un mensaje; panel propio, ticker del servidor en un solo proceso y cancelación                                                                                            |
| Vista previa de enlaces internos  | Hecho     | Tarjeta al pegar `/notes/:id`, `/lists/:id`, `/forum/topics/:id` o `/m/:id` (autor, canal y texto); también nota o lista insertada                                                                                     |
| Emojis personalizados             | Hecho     | Subida por administradores (PNG/JPEG/GIF/WebP por bytes mágicos, 128 KB, hasta 100), nombre normalizado, búsqueda, uso en reacciones y `:nombre:`, copiar código y borrado seguro con limpieza de reacciones y archivo |
| Comandos de barra                 | Pendiente | —                                                                                                                                                                                                                      |
| Grupos de usuarios                | Pendiente | —                                                                                                                                                                                                                      |
| Bandeja de no leídos              | Hecho     | Bandeja de actividad; barra «Ir al primer mensaje no leído», separador «Nuevo» y memoria de posición por canal                                                                                                         |
| Preferencias de notificación      | Hecho     | Modo global (todo, solo menciones e hilos, nada), ajustes por canal y por tema de foro (todo, solo menciones, silenciado) con prioridad tema > canal > modo global                                                     |
| Palabras clave                    | Hecho     | Hasta 30 palabras o frases propias por persona; avisan aunque el canal esté silenciado, sin distinguir tildes ni mayúsculas y con límites de palabra                                                                   |
| Centro de notificaciones          | Hecho     | Bandeja con leído/no leído, filtros de menciones, hilos y lo demás, salto al mensaje, marcar todo como leído, agrupación de avisos consecutivos del mismo canal y cierre con `Esc`                                     |
| No molestar y horario de silencio | Hecho     | No molestar manual con duración opcional o sin límite y estado visible junto al nombre; horario de silencio con zona horaria; ambos bloquean las notificaciones del sistema en servidor y cliente                      |
| Resumen al volver sin conexión    | Hecho     | Un único aviso con lo perdido (total, tipos y canales) al volver o reconectar, sin una notificación por mensaje; acción para abrir la bandeja                                                                          |
| Notificaciones del sistema        | Hecho     | Navegador y app de Windows con permiso; respetan No molestar y silencio; al pulsarlas abren el mensaje concreto (en Windows mientras el aviso está en pantalla); sin push ni correo                                    |
| Presencia                         | Hecho     | En línea por WebSocket                                                                                                                                                                                                 |
| Indicador de escritura            | Hecho     | Por canal                                                                                                                                                                                                              |
| Perfiles y estado                 | Hecho     | Nombre visible, cargo, biografía corta (160), avatar raster (2 MB) y estado con emoji, texto (60) y caducidad opcional; visible junto al nombre en barra lateral, Personas y mensajes y se oculta al caducar           |
| Invitaciones                      | Hecho     | Enlaces/códigos con etiqueta, caducidad (horas personalizadas incluidas), máximo de usos (hasta 10 000), estados activa/agotada/caducada/revocada, revocación inmediata y registro con invitación                      |

## Foros

| Capacidad                              | Estado    | Notas                                                                                                           |
| -------------------------------------- | --------- | --------------------------------------------------------------------------------------------------------------- |
| Canales de tipo foro                   | Hecho     | Se elige chat o foro al crear el canal; público o privado                                                       |
| Temas con título, etiquetas y estado   | Hecho     | Título, etiquetas normalizadas (hasta 5), estado abierto/resuelto/cerrado y contador de respuestas              |
| Lista, filtros, orden y buscador       | Hecho     | Filtros por etiqueta, estado y autor; orden por actividad o recientes; búsqueda en título y contenido           |
| Respuestas con funciones de chat       | Hecho     | Reutilizan mensajes: edición, reacciones, menciones, adjuntos, guardados y no leídos                            |
| Citar respuesta                        | Hecho     | `quoteMessageId` en la respuesta; se muestra la cita con autor y extracto                                       |
| Solución y respuesta fijada            | Hecho     | La acepta o fija el autor del tema o un moderador; se refleja en la lista y en el tema                          |
| Suscribirse y silenciar un tema        | Hecho     | Preferencia por persona y tema (`subscribed`/`muted`)                                                           |
| Permisos de publicación                | Hecho     | Todos los miembros o solo moderadores; quién no puede publicar ve el foro en solo lectura                       |
| Moderación básica                      | Hecho     | Cerrar/reabrir, editar título y etiquetas, mover a otro foro y borrar con confirmación; rol o creador del canal |
| Auditoría del foro                     | Hecho     | `forum_audit` con canal, tema, acciones y permisos; visible solo para moderadores                               |
| Agentes en temas                       | Hecho     | Un agente miembro responde dentro del tema al ser mencionado, con streaming, aprobaciones y auditoría           |
| Foros anidados y etiquetas gestionadas | Pendiente | —                                                                                                               |

## Búsqueda y datos

| Capacidad                   | Estado    | Notas                                                                                                                                                                                                                        |
| --------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Búsqueda de mensajes        | Hecho     | FTS5 global en mensajes, temas, notas, listas y personas; filtros por tipo, canal, persona y fecha; resultados agrupados, resaltado y teclado                                                                                |
| Búsqueda con permisos       | Hecho     | Solo canales a los que perteneces; personas limitadas a miembros del canal al filtrar                                                                                                                                        |
| Salto al mensaje            | Hecho     | Carga alrededor de la secuencia (`aroundSeq`), enlaces permanentes y salto al primer no leído                                                                                                                                |
| Exportación de espacio      | Pendiente | —                                                                                                                                                                                                                            |
| Retención configurable      | Pendiente | —                                                                                                                                                                                                                            |
| Auditoría                   | Parcial   | Auditoría del espacio (`workspace_audit`) para ajustes, icono, política de canales, invitaciones, miembros, canales y emojis; auditorías propias de foros, agentes y automatizaciones; falta ampliarla a mensajes y sesiones |
| Copias de seguridad guiadas | Pendiente | SQLite y `uploads/` se pueden copiar a mano                                                                                                                                                                                  |

## Colaboración

| Capacidad             | Estado    | Notas                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Huddles de audio      | Parcial   | Llamadas de voz en canal y DM con WebRTC en malla (máx. 6 participantes), señalización propia por WebSocket, aviso en el canal, tono al entrar, estado «En llamada», confirmación si ya estás en otra llamada y mensaje final con duración y participantes; sin grabación, transcripción, moderación ni SFU LiveKit                                                                                                                              |
| Huddles de vídeo      | Parcial   | Vídeo en malla con rejilla adaptable, cámara bajo demanda y pantalla compartida destacada (panel desplegable en móvil); los permisos denegados se explican y se puede seguir escuchando; coturn open source opcional documentado en `docs/CALLS.md`                                                                                                                                                                                              |
| Compartir pantalla    | Hecho     | Pantalla compartida por WebRTC en la llamada, destacada en escritorio y en un panel desplegable en móvil; sin audio del sistema ni grabación                                                                                                                                                                                                                                                                                                     |
| Clips                 | Pendiente | —                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Canvas                | Hecho     | Nota compartida por canal, tema de foro y DM; editor propio por bloques (títulos, listas, casillas, código, citas, enlaces, tablas e imágenes), edición concurrente por WebSocket con merge de texto por bloque sin CRDT, cursores y presencia, historial de versiones con ver y restaurar; imágenes por URL; sin Yjs/TipTap ni comentarios dentro de la nota                                                                                    |
| Listas                | Hecho     | Tabla por canal con columnas de texto, persona, fecha, estado y etiqueta; plantillas, asignación, filtro, orden, comentarios y vencimiento por fila; vista insertada en mensajes; disparadores y acciones de automatización sobre filas; faltan vistas guardadas                                                                                                                                                                                 |
| Workflows             | Parcial   | Panel **Automatizaciones** con reglas, disparadores por mensaje (palabra, persona, etiqueta), foro, lista y horario; acciones encadenadas para enviar mensajes, crear filas, abrir temas, avisar a personas y mencionar agentes con contexto; vista previa, historial, anti-bucle, límite por minuto, permisos de administrador y auditoría; faltan cola persistente, reintentos, disparadores por reacción/formulario y acciones sobre archivos |
| Aplicaciones y bots   | Parcial   | Agentes ACP como miembros; sin apps de terceros ni webhooks                                                                                                                                                                                                                                                                                                                                                                                      |
| Agentes               | Parcial   | ACP por WebSocket, permisos por canal, streaming, herramientas, aprobaciones humanas con políticas por agente y canal, auditoría, respuesta en temas de foro, límites y presupuesto, modo de prueba y defensa básica ante inyección; faltan SDK/MCP, trazas y entrega a una persona                                                                                                                                                              |
| SDK TypeScript/Python | Pendiente | —                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Servidor MCP          | Pendiente | —                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Cliente MCP           | Pendiente | —                                                                                                                                                                                                                                                                                                                                                                                                                                                |

## Empresa y escala

| Capacidad                     | Estado    | Notas                                                                             |
| ----------------------------- | --------- | --------------------------------------------------------------------------------- |
| SSO SAML/OIDC                 | Pendiente | —                                                                                 |
| SCIM                          | Pendiente | —                                                                                 |
| Auditoría y retención         | Pendiente | Retención pendiente; auditoría del espacio en **Búsqueda y datos**                |
| Federación entre espacios     | Pendiente | «Connect» propio en fase 8                                                        |
| Importador de Slack           | Pendiente | Solo exportaciones oficiales                                                      |
| Gateway separado              | Pendiente | Un proceso hoy                                                                    |
| Postgres/Valkey/S3/OpenSearch | Pendiente | Camino documentado, no implementado                                               |
| Alta disponibilidad           | Pendiente | —                                                                                 |
| Aplicación de escritorio      | Parcial   | Tauri 2 para Windows funcionando; falta firma e instaladores de otras plataformas |
| Aplicación móvil              | Pendiente | Expo en fase 9                                                                    |

## Acceso remoto y operación

| Capacidad                       | Estado    | Notas                                                                                                                                                                                                                                                                                                                               |
| ------------------------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Acceso por túnel HTTPS          | Hecho     | Funciona detrás de Cloudflare Tunnel (`cloudflared`) y Tailscale Serve/Funnel; cabeceras reenviadas aceptadas solo desde `NEXO_TRUSTED_PROXIES`, IP real del limitador, cookies `Secure` con HTTPS real, `NEXO_PUBLIC_URL` para enlaces e invitaciones, `NEXO_CORS_ORIGINS` y origen comprobado en `/ws`; guías en `docs/REMOTE.md` |
| Llamadas entre redes distintas  | Parcial   | Candidato ICE automático con IP `100.x` de Tailscale, `NEXO_ICE_EXTRA_CANDIDATES` y combinación Tailscale + coturn documentada; Cloudflare Tunnel/Funnel no transportan medios WebRTC; faltan SFU LiveKit, TURN gestionado y credenciales efímeras                                                                                  |
| Diagnóstico de acceso remoto    | Hecho     | `pnpm remote:check` valida proxies, URL pública, CORS, cookies, ICE/TURN, herramientas instaladas y coincidencia con `/api/config` del servidor en marcha                                                                                                                                                                           |
| Servicios de medios gestionados | Pendiente | Sin SFU ni TURN de pago; coturn y Tailscale son open source y gratuitos                                                                                                                                                                                                                                                             |

## Diseño y accesibilidad

| Capacidad                | Estado    | Notas                                                                                             |
| ------------------------ | --------- | ------------------------------------------------------------------------------------------------- |
| Tema claro/oscuro        | Hecho     | Variables CSS, preferencia guardada y seguimiento del tema del sistema                            |
| Densidad compacta        | Hecho     | Ajuste persistente                                                                                |
| Paleta de comandos       | Hecho     | `Ctrl/Cmd + K`; ejecuta canales, bandeja, notificaciones, tema y más                              |
| Atajos                   | Hecho     | Canales, actividad, guardados, búsqueda global (`Ctrl/Cmd+Shift+F`), tema, densidad y ayuda (`?`) |
| Foco visible y etiquetas | Parcial   | Base accesible; falta auditoría WCAG 2.2 AA                                                       |
| Movimiento reducido      | Hecho     | Regla global que anula animaciones, transiciones y scroll suave                                   |
| Modo de alto contraste   | Pendiente | —                                                                                                 |
| Traducciones             | Pendiente | Interfaz en español                                                                               |

## API y extensibilidad

| Capacidad           | Estado    | Notas                                                                             |
| ------------------- | --------- | --------------------------------------------------------------------------------- |
| API REST interna    | Hecho     | Usada por el cliente web                                                          |
| OpenAPI             | Pendiente | Contratos versionados en fase 7                                                   |
| Tokens de API       | Parcial   | Tokens de agente `nexo_ag_…` con hash y rotación; sin tokens de usuario genéricos |
| Webhooks            | Pendiente | —                                                                                 |
| Eventos versionados | Parcial   | Eventos WebSocket internos                                                        |
| CLI                 | Pendiente | —                                                                                 |

## Cómo actualizar esta matriz

Un cambio de estado requiere código, prueba y una nota en `CHANGELOG.md`. Si una función es parcial, la nota debe decir qué falta. No se marca «Hecho» solo porque exista una pantalla.
