# Nexo

**Español** · [English](README.en.md) · [Português](README.pt-BR.md) · [简体中文](README.zh-CN.md)

> Conversaciones que mueven cosas.

**Nexo** es una alternativa open source a Slack, pensada para funcionar en tu propio ordenador o servidor, sin depender de servicios de pago. Reúne mensajería, foros, hilos, archivos, búsqueda, notas, listas, llamadas, automatizaciones y agentes como miembros en una interfaz propia, rápida y tranquila.

La idea es sencilla: las conversaciones y el contexto de tu equipo deberían vivir en un sitio que puedas entender, ejecutar y controlar. Nexo guarda todo en SQLite y en una carpeta local de archivos, se sirve desde un solo proceso y no necesita servicios externos obligatorios.

**Estado:** alpha local `0.3.0`. Licencia [AGPL-3.0-only](LICENSE). Se instala en Windows con un instalador propio o se arranca desde el código con Node.js 24 y pnpm 11.

## Novedades en 0.3.0

- **Actualizaciones automáticas firmadas:** la app de escritorio comprueba al arrancar y cada 4 horas, muestra versión, notas, tamaño y progreso, instala en silencio con la firma del updater de Tauri 2 y reinicia sin tocar tus datos. Guía en [docs/UPDATES.md](docs/UPDATES.md).
- **Visor de archivos propio:** imágenes con zoom, PDF con páginas y teclado, vídeo y audio con controles y velocidad, y texto, Markdown y CSV pequeños (hasta 256 KB), sin salir de la app. Guía en [docs/FILES.md](docs/FILES.md).
- **Temas y apariencia:** cuatro temas (Papel, Noche, Alto contraste y Nexo), cuatro acentos, densidad cómoda o compacta, tamaño de letra y seguir al sistema, guardado por persona.
- **Mensajes directos de grupo:** hasta 20 miembros, con nombre y color propios, añadir, quitar y salir.
- **Borradores automáticos:** se guardan solos por persona en cada canal, DM o hilo.

Notas completas de la versión: [docs/releases/0.3.0.md](docs/releases/0.3.0.md). Si vienes de 0.2.1, instala la 0.3.0 una vez a mano: la 0.2.1 no incluía el updater y a partir de 0.3.0 las siguientes versiones llegan solas.

## Capturas

![Búsqueda global en Nexo](docs/screenshots/busqueda-escritorio.png)

<p>
  <img src="docs/screenshots/llamadas-escritorio.png" alt="Llamada de voz y vídeo con pantalla compartida" width="49%">
  <img src="docs/screenshots/notificaciones-escritorio.png" alt="Centro de notificaciones con menciones y palabras clave" width="49%">
</p>
<p>
  <img src="docs/screenshots/notas-panel-escritorio.png" alt="Nota colaborativa abierta junto al chat" width="49%">
  <img src="docs/screenshots/automatizaciones-escritorio.png" alt="Panel de automatizaciones con reglas e historial" width="49%">
</p>

Hay más capturas en [docs/screenshots](docs/screenshots), incluidas de los cuatro temas (Papel, Noche, Alto contraste y Nexo), del selector de apariencia, de móvil, de la pasada de pulido 0.2.1, de las notificaciones finas y no molestar y de los roles y permisos por canal.

## Qué incluye

- **Mensajería:** canales públicos y privados, mensajes directos 1:1 y de grupo (desde **Nuevo mensaje → Grupo**, con 2 o más personas y hasta 20 miembros, nombre generado o propio, color, añadir/quitar miembros y salir del grupo), hilos, menciones, reacciones, edición, borrado, adjuntos de hasta 10 MB, fijados, guardados privados con etiqueta y nota, borradores que se guardan solos por persona y conversación (canal, DM o hilo) con indicador **Borrador** en la lista, y enlaces permanentes a mensajes (`/m/:id`) que saltan al canal y al mensaje.
- **Plantillas de espacio y canal:** al crear un espacio o un canal se elige una plantilla lista (Proyecto de software, Equipo pequeño, Comunidad open source, Con agentes; o Anuncios, Proyecto, Soporte, Voz y llamada y Agentes) con canales, descripciones, colores, permisos, fijados de bienvenida, guía y notas o listas iniciales; **Empezar en blanco** sigue disponible. Biblioteca y editor propios para ver, duplicar, crear, editar y borrar plantillas del espacio (solo administradores) o personales (cada persona), con vista previa y aviso claro cuando un nombre ya existe y se omite. Guía en [docs/TEMPLATES.md](docs/TEMPLATES.md).
- **Vistas previas de archivos:** visor propio sin salir de la app para imágenes (zoom, ajustar y descargar), PDF (páginas, zoom y navegación por teclado), vídeo y audio (controles, tiempo y velocidad) y texto, Markdown y CSV pequeños (hasta 256 KB); miniaturas perezosas de imágenes y PDF en el chat, aviso claro para tipos no soportados o demasiado grandes, permisos de canal, rangos HTTP, descarga y apertura en pestaña. Guía breve en [docs/FILES.md](docs/FILES.md).
- **Foros:** canales de tipo foro con temas, etiquetas, filtros, respuestas, citas, solución aceptada, respuesta fijada, suscripciones, moderación y auditoría propia.
- **Búsqueda global:** índice FTS5 de SQLite en mensajes, temas, notas, listas y personas, con filtros por tipo, canal, persona y fecha, resultados agrupados y resaltado. Respeta los permisos de cada canal.
- **Notas tipo Canvas:** notas por canal, tema de foro o DM, documento por bloques (títulos, párrafos, listas, casillas, código, citas, enlaces, tablas e imágenes por URL), edición concurrente por bloque, presencia e historial de versiones.
- **Listas:** tablas por canal con columnas configurables (texto, persona, fecha, estado, etiqueta), plantillas, filtros, orden, comentarios y fecha límite.
- **Programados y recordatorios:** envío de mensajes a una hora concreta y recordatorios sobre mensajes, con panel propio y cancelación.
- **Llamadas de voz y vídeo:** audio, cámara y pantalla compartida en canales y DM para hasta 6 personas con WebRTC en malla, sin servicios de pago. Para llamadas entre redes se usan candidatos ICE de Tailscale o coturn.
- **Notificaciones:** nivel por canal y por espacio (todo, solo menciones y palabras clave, o nada) desde el menú del canal, el del espacio y Ajustes; palabras clave sin distinguir tildes; `@aquí` y `@canal`; No molestar por persona con 30 min, 1 hora, hasta mañana (08:00 locales) u horas, días de la semana y zona horaria; una sola notificación agrupada por conversación con clic al mensaje y marcar como leído; contadores por canal y espacio, punto de menciones y badge del icono; sonidos propios por tipo con silencio total; agentes silenciados; centro de notificaciones, resumen al reconectar y avisos nativos del navegador o de Windows.
- **Agentes ACP como miembros:** un agente tiene usuario, avatar, chip de agente y permisos por canal; lee el historial reciente, responde en streaming, pide aprobaciones humanas y se puede detener. Incluye puente WebSocket ↔ stdio, agente de demostración local y presets para Claude Code y Codex. Los límites de turnos, tokens y coste, el modo de prueba, las políticas de aprobación, la defensa ante instrucciones maliciosas y la auditoría viven en el servidor.
- **Automatizaciones:** reglas por espacio con disparadores de mensaje, foro, lista y horario; acciones encadenadas para enviar mensajes, crear filas, abrir temas, avisar a personas y mencionar agentes; vista previa, historial, límite por minuto, anti-bucle, permisos de administrador y auditoría.
- **Roles y permisos por canal:** roles propios con nombre, color y ocho permisos (canales, miembros, expulsar, invitaciones, agentes, moderar, auditoría y llamadas), varios roles por persona, permisos por canal de escribir, reaccionar, abrir hilos, invitar y gestionar con herencia y sobrescritura, canales privados por personas y roles, panel «quién puede hacer qué» con tarjetas y modal de permisos del canal; todo comprobado en el servidor.
- **Administración del espacio:** ajustes, miembros, roles, invitaciones gestionadas con caducidad y usos, canales, emojis personalizados, perfil con avatar y estado, favoritos y auditoría de acciones administrativas.
- **Copias, exportación e importación:** copias automáticas y manuales en caliente de SQLite y `uploads/`, restauración validada con copia previa, exportación ZIP portable del espacio sin secretos e importación desde Slack (ZIP estándar) o Discord (DiscordChatExporter).
- **Acceso remoto:** Cloudflare Tunnel y Tailscale Serve/Funnel con proxies de confianza, cookies `Secure`, URL pública, CORS acotado y comprobación de origen en WebSocket.
- **Escritorio Windows:** app Tauri 2 con servidor y Node.js incluidos, datos en `%LOCALAPPDATA%\NexoData`, bandeja del sistema, instancia única, diálogo nativo para guardar descargas, enlaces externos en el navegador, notificaciones y llamadas.
- **Apariencia:** cuatro temas propios sobre tokens CSS (Papel, Noche, Alto contraste y Nexo), cuatro acentos (coral, verde bosque, oro y violeta), densidad cómoda o compacta, tamaño de letra del chat y opción «seguir al sistema», con vista previa en vivo en **Ajustes de apariencia**. La preferencia se guarda por persona en el servidor y se aplica al cargar sin destello, también en escritorio Tauri; el contraste AA se verifica con `pnpm contrast:check` y se respeta el movimiento reducido.
- **Actualizaciones automáticas:** la app de escritorio para Windows usa el updater oficial de Tauri 2 y GitHub Releases. Comprueba al arrancar y cada 4 horas, muestra un diálogo propio con notas, tamaño y progreso, instala firmado y en silencio, reinicia sin tocar `%LOCALAPPDATA%\NexoData` y permite buscar actualizaciones y ver la versión actual en **Ajustes** o en **Ayuda → Buscar actualizaciones**. Guía de claves, publicación y reversión en [docs/UPDATES.md](docs/UPDATES.md).
- **Interfaz adaptable:** barra lateral con búsqueda rápida, paleta de comandos (`Ctrl/Cmd+K`), atajos de teclado, diseño móvil con menú de acciones secundarias, paneles perezosos, foco atrapado en diálogos y modo de movimiento reducido.

### Lo que todavía no está

Nexo es honestamente una alpha. No incluye grabación, transcripción ni moderación de llamadas, Clips, workflows con cola persistente, SDK, servidor MCP, SSO/SCIM, retención configurable, federación entre espacios, notificaciones push ni app móvil nativa con Expo. El instalador de Windows no está firmado, así que SmartScreen avisa. Las llamadas funcionan en malla para grupos pequeños (máximo 6 participantes y sin SFU LiveKit); las imágenes de las notas son enlaces URL; las vistas previas de texto, Markdown y CSV están limitadas a 256 KB y los tipos no soportados (ZIP, Office, SVG, HTML) se ofrecen para descarga; las copias son locales y no van cifradas; los programados, recordatorios y automatizaciones usan un planificador en un solo proceso. La [matriz de paridad](docs/PARITY.md) dice qué está hecho, qué es parcial y qué falta.

## Instalar en Windows

La app de escritorio incluye Node.js, el servidor y la web compilada dentro del instalador: no hace falta instalar Node ni pnpm para usarla.

1. Descarga `Nexo_0.3.0_x64-setup.exe` desde la página de **Releases** del repositorio (el instalador se adjunta como archivo de la release; no se versiona en git). Si compilas desde el código, `pnpm desktop:build` lo deja en `releases/Nexo_0.3.0_x64-setup.exe`.
2. Ejecuta el `.exe` con doble clic. Si Windows SmartScreen muestra «Windows protegió su PC», pulsa **Más información** y después **Ejecutar de todas formas**. El instalador no está firmado con un certificado de pago; es el aviso esperado si has descargado el archivo de una fuente fiable.
3. Sigue el asistente (en español o inglés). La instalación es por usuario en `%LOCALAPPDATA%\Nexo`, sin pedir administrador, y crea accesos directos en el escritorio y el menú Inicio. También admite instalación silenciosa con `/S`.
4. Abre **Nexo** y crea tu cuenta y tu espacio. Los datos se guardan en `%LOCALAPPDATA%\NexoData` y se conservan al actualizar, desinstalar o reinstalar.

- **Requisitos:** Windows 10 u 11 de 64 bits. WebView2 viene con Windows 11 y Edge actualizado; si falta, el instalador descarga el bootstrapper oficial de Microsoft (requiere conexión en ese caso).
- **Archivo:** `Nexo_0.3.0_x64-setup.exe`, adjunto en la release v0.3.0 junto al paquete firmado del updater y `latest.json`. GitHub muestra el tamaño de cada archivo adjunto.
- **Verificación:** no hay un SHA-256 fijo publicado en las notas de la release, porque el instalador se compila al publicar; el paquete de actualización sí va firmado con la clave del updater de Tauri y la app lo verifica antes de instalar.
- **Actualizar y desinstalar:** desde 0.3.0 Nexo se actualiza solo desde GitHub Releases (0.2.1 no incluye el updater, así que la primera vez hay que instalar 0.3.0 a mano). La actualización manual sigue funcionando: cierra Nexo del todo (**Nexo → Salir de Nexo**), ejecuta el instalador nuevo encima y se conservan los datos. Para desinstalar, usa **Aplicaciones instaladas** o `%LOCALAPPDATA%\Nexo\uninstall.exe`; `%LOCALAPPDATA%\NexoData` no se borra automáticamente.

Guía completa de escritorio, compilación, SmartScreen, actualizaciones y desinstalación: [docs/DESKTOP.md](docs/DESKTOP.md) y [docs/UPDATES.md](docs/UPDATES.md). Notas de esta versión: [docs/releases/0.3.0.md](docs/releases/0.3.0.md).

## Arrancar desde el código

Requisitos: **Node.js 24 o superior** (usa `node:sqlite`) y **pnpm 11**.

```bash
pnpm install
pnpm dev
```

Abre <http://127.0.0.1:5173>. El servidor de desarrollo escucha en `127.0.0.1:4000` y Vite hace proxy de `/api` y `/ws`.

Para probar la versión de producción:

```bash
pnpm build
pnpm start
```

Abre <http://127.0.0.1:4000>. El servidor sirve el cliente compilado y la API desde el mismo origen. Los datos se guardan en `./data/nexo.db` y `./data/uploads/`; puedes cambiarlo con `NEXO_DATA_DIR`. Para configurar puerto, copias, acceso remoto o agentes, copia `.env.example` a `.env` (Nexo funciona sin configuración adicional).

Comprobaciones del proyecto (lint, tipos, pruebas, build, presupuesto del bundle y mediciones):

```bash
pnpm check   # o su alias pnpm verify
```

La verificación se ejecuta siempre en tu máquina. Si quieres que se ejecute antes de cada commit, activa el hook opcional incluido con `git config core.hooksPath .githooks` (se salta con `git commit --no-verify`).

Ramas y releases: la rama de trabajo es `dev`; los cambios entran en `main` solo con una pull request de `dev` a `main`, y `main` guarda únicamente versiones estables. Las releases salen de un tag anotado en `main` (`v0.3.0`, `v0.3.1`…). Consulta [CONTRIBUTING.md](CONTRIBUTING.md) y [AGENTS.md](AGENTS.md).

Para compilar la app de escritorio y el instalador en Windows hacen falta Rust, Visual Studio Build Tools 2022 con «Desarrollo para escritorio con C++» y el Windows SDK. Después: `pnpm desktop:build`. Los detalles están en [docs/DESKTOP.md](docs/DESKTOP.md).

### Primeros pasos

1. Crea una cuenta. Se crea un espacio llamado «Espacio de tu nombre» con el canal `#general`.
2. Crea canales públicos o privados desde la barra lateral.
3. Abre el perfil de otra persona para iniciar un mensaje directo.
4. Usa **Invitar** para copiar el enlace del espacio.
5. Pulsa `Ctrl/Cmd + K` para abrir la paleta de comandos o `?` para ver los atajos.

## Usarlo en remoto (Cloudflare Tunnel y Tailscale)

Nexo puede salir de tu ordenador sin abrir puertos del router con **Cloudflare Tunnel** (`cloudflared`) o **Tailscale Serve/Funnel**. El servidor acepta cabeceras reenviadas solo desde proxies de confianza, usa la IP real del cliente en el limitador, marca las cookies `Secure` cuando llega por HTTPS real y comprueba el origen del WebSocket.

Configuración mínima si el túnel corre en la misma máquina:

```bash
HOST=127.0.0.1
PORT=4000
NEXO_TRUSTED_PROXIES=127.0.0.1,::1
NEXO_PUBLIC_URL=https://nexo.tudominio.com
COOKIE_SECURE=auto
```

Valida la configuración con `pnpm remote:check` y sigue la guía paso a paso en [docs/REMOTE.md](docs/REMOTE.md). Las llamadas de voz y vídeo necesitan además una ruta para el audio y el vídeo: Tailscale o coturn; Cloudflare Tunnel y Tailscale Funnel no transportan WebRTC por sí solos. Lo explicamos en [docs/CALLS.md](docs/CALLS.md).

Antes de exponer Nexo a Internet, lee [SECURITY.md](SECURITY.md): esta versión no verifica correos, no recupera contraseñas y no cifra los datos en reposo.

## Copias, importación y agentes

- **Copias de seguridad y restauración:** copias automáticas cada 24 h y manuales desde **Administrar espacio → Copias**, retención configurable, restauración validada con `pnpm backup:restore` y exportación ZIP portable del espacio. Guía en [docs/BACKUP.md](docs/BACKUP.md).
- **Importar desde Slack o Discord:** desde **Administrar espacio → Importar** o en una instalación vacía; análisis previo, progreso cancelable, resumen de avisos y usuarios importados sin acceso hasta recibir una invitación. Guía en [docs/IMPORT.md](docs/IMPORT.md).
- **Agentes ACP:** crea un agente en **Agentes**, copia el token y conecta el demo local con `pnpm agent:demo -- --token nexo_ag_…` o un adaptador de Claude Code o Codex. Guía en [docs/AGENTS.md](docs/AGENTS.md).

## Stack

| Capa        | Tecnología                                                            |
| ----------- | --------------------------------------------------------------------- |
| Monorepo    | pnpm workspaces, TypeScript 7, Biome 2                                |
| Servidor    | Node.js 24, Fastify 5, Zod 4, `node:sqlite` (SQLite con WAL y FTS5)   |
| Tiempo real | WebSocket con `@fastify/websocket`                                    |
| Voz y vídeo | WebRTC en malla en el navegador, coturn opcional                      |
| Agentes     | ACP v1 (JSON-RPC), puente WebSocket ↔ stdio propio                    |
| Cliente     | React 19, Vite 8, CSS propio, Manrope y Newsreader                    |
| Escritorio  | Tauri 2 (Rust y WebView2)                                             |
| Pruebas     | Vitest 5, Biome y `tsc --noEmit`; verificación local con `pnpm check` |

No hay Postgres, Valkey, S3, OpenSearch ni Docker en esta etapa. La decisión está en [ADR 0001](docs/DECISIONS/0001-local-first-sqlite.md) y la arquitectura completa en [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Documentación

- [Notas de release 0.3.0](docs/releases/0.3.0.md) y [cambios](CHANGELOG.md)
- [App de escritorio para Windows](docs/DESKTOP.md)
- [Actualizaciones automáticas: claves, publicación y reversión](docs/UPDATES.md)
- [Acceso remoto con Cloudflare Tunnel y Tailscale](docs/REMOTE.md)
- [Llamadas de voz y vídeo y coturn](docs/CALLS.md)
- [Vistas previas de archivos](docs/FILES.md)
- [Plantillas de espacio y canal](docs/TEMPLATES.md)
- [Copias de seguridad, restauración y exportación](docs/BACKUP.md)
- [Importar desde Slack y Discord](docs/IMPORT.md)
- [Agentes ACP](docs/AGENTS.md)
- [Arquitectura](docs/ARCHITECTURE.md)
- [Plan de producto y presupuestos](docs/PLAN.md)
- [Matriz de paridad con Slack](docs/PARITY.md) y [hoja de ruta](ROADMAP.md)
- [Guía para agentes de código y colaboradores](AGENTS.md)
- [Contribuir](CONTRIBUTING.md), [seguridad](SECURITY.md) y [código de conducta](CODE_OF_CONDUCT.md)

## Licencia y créditos

Nexo se distribuye bajo **GNU Affero General Public License v3.0 only** (`AGPL-3.0-only`); consulta [LICENSE](LICENSE). Todo el código actual del monorepo, incluido el paquete `@nexo/acp`, usa esa licencia. Si en el futuro los SDK, la CLI y las especificaciones se separan como paquetes independientes, podrán publicarse bajo **Apache-2.0** para facilitar su integración, pero esa decisión todavía no está aplicada a este repositorio.

Nexo no contiene código, marca, iconos, textos ni recursos de Slack. No está afiliado ni patrocinado por Slack Technologies. La compatibilidad se limita a API públicas y exportaciones oficiales.

Gracias a los proyectos open source que lo hacen posible: [Node.js](https://nodejs.org), [SQLite](https://sqlite.org), [Fastify](https://fastify.dev), [React](https://react.dev), [Vite](https://vite.dev), [Tauri](https://tauri.app), [Rust](https://www.rust-lang.org), [Zod](https://zod.dev), [lucide](https://lucide.dev), [Manrope](https://fonts.google.com/specimen/Manrope) y [Newsreader](https://fonts.google.com/specimen/Newsreader) (SIL Open Font License), [Vitest](https://vitest.dev), [Biome](https://biomejs.dev) y [pnpm](https://pnpm.io). Gracias también a [DiscordChatExporter](https://github.com/Tyrrrz/DiscordChatExporter) y a las herramientas open source que hacen fáciles las exportaciones y las pruebas.
