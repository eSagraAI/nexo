# Cambios de Nexo

## Sin publicar — 2026-12-16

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
- Sin Huddles, Clips, Canvas, Listas, workflows, agentes, SSO/SCIM, federación ni importador de Slack.
- Sin aplicaciones de escritorio o móvil.
- Sin verificación de correo, recuperación de contraseña, auditoría ni cifrado en reposo.
- La búsqueda usa `LIKE`, no un índice de texto completo.
