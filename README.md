# Nexo

> Conversaciones que mueven cosas.

Nexo es una alternativa open source a Slack, pensada para funcionar en tu propio ordenador, sin depender de servicios de pago. Une mensajería, canales, hilos, archivos y búsqueda en una interfaz propia, rápida y tranquila. El proyecto nace con una idea sencilla: las conversaciones y el contexto de tu equipo deberían vivir en un sitio que puedas entender, ejecutar y controlar.

**Estado:** alpha local (`0.1.0`). El servidor y el cliente web funcionan en un solo proceso, con SQLite integrado. No hay servicios externos obligatorios. Hay app de escritorio para Windows con Tauri 2.

## Lo que ya funciona

- Cuentas con correo y contraseña, sesiones con cookie `HttpOnly` y cierre de sesión.
- Espacios de trabajo con roles `owner`, `admin` y `member`, aislamiento entre espacios y pruebas de API.
- Invitaciones por enlace o código; al registrarte con una invitación entras al espacio que te invita.
- Canales públicos y privados, creación, unión a canales públicos, salida y gestión de miembros.
- Mensajes directos 1:1.
- Mensajes en tiempo real por WebSocket, con envío optimista, `clientMsgId` para evitar duplicados y reconexión. Al cambiar a un canal ya cargado no se vuelve a pedir al servidor.
- Hilos, respuestas, contador de respuestas y panel lateral.
- Reacciones con emojis, edición en línea desde la interfaz y borrado de mensajes.
- Mensajes fijados por canal (cualquier miembro los fija o los quita) con su panel **Fijados** en la cabecera.
- Mensajes guardados por persona, persistentes y privados, con su panel **Guardados**.
- Bandeja de actividad unificada: menciones, respuestas a tus hilos y canales con mensajes sin leer, con filtros y salto al mensaje.
- Archivos de hasta 10 MB, imágenes en línea y descarga protegida por permisos.
- Búsqueda local con filtros por canal y autor, resaltado de coincidencias y salto al mensaje.
- Menciones con resaltado, contador de no leídos y separador de mensajes nuevos.
- Presencia en línea, indicador de escritura y actualización de perfiles.
- Tema claro/oscuro, densidad cómoda/compacta, paleta de comandos que ejecuta acciones reales (canales, bandeja, guardados, fijados, búsqueda, tema, densidad, notificaciones) y atajos de teclado con ayuda visible (`?`). El tema sigue al sistema si no eliges uno.
- Rediseño de interfaz con identidad propia: barra lateral con secciones plegables (Favoritos, Canales, Mensajes directos, Personas), cabecera con miembros y búsqueda, mensajes agrupados por autor, separadores de día fijos, acciones flotantes, menú contextual con clic derecho, estados vacíos y esqueletos de carga.
- Compositor con barra de formato, autocompletado de menciones con `@` y atajos (`Ctrl/Cmd+B`, `I`, `E`).
- Notificaciones del escritorio: nativas en la app de Windows y con la API del navegador si concedes permiso.
- App de escritorio para Windows con Tauri 2: ventana propia, icono, menú, bandeja del sistema, instancia única y notificaciones nativas.
- Interfaz adaptable: en móvil la conversación ocupa el ancho, la navegación es un cajón lateral y los paneles se abren a pantalla completa.
- Listas largas con pintado diferido (`content-visibility`), paneles pesados con carga perezosa y componentes de mensaje memoizados.
- Diseño propio con Manrope y Newsreader, sin recursos de Slack.

## Lo que todavía no está

Nexo no es todavía un reemplazo completo de Slack. Están en la hoja de ruta: Huddles y vídeo, Clips, Canvas, Listas, workflows, agentes y MCP, SSO/SCIM, auditoría y retención, federación entre espacios, importador de Slack, notificaciones push, aplicación móvil y firma de los instaladores. La [matriz de paridad](docs/PARITY.md) dice qué está hecho, qué es parcial y qué falta.

## Empezar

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

Abre <http://127.0.0.1:4000>. El servidor sirve el cliente compilado y la API desde el mismo origen.

### Primeros pasos dentro de Nexo

1. Crea una cuenta. Se crea un espacio llamado «Espacio de tu nombre» con el canal `#general`.
2. Crea canales públicos o privados desde la barra lateral.
3. Abre el perfil de otra persona para iniciar un mensaje directo.
4. Usa **Invitar** para copiar el enlace del espacio y compartirlo.
5. Pulsa `Ctrl/Cmd + K` para abrir la paleta de comandos o `?` para ver todos los atajos.

Los datos se guardan en `data/nexo.db` y `data/uploads/`. Puedes cambiar la carpeta con `NEXO_DATA_DIR`.

## App de escritorio para Windows (Tauri 2)

La app abre la misma web de Nexo en una ventana propia con WebView2, icono de marca, menú nativo en español, bandeja del sistema, instancia única y notificaciones nativas. No duplica la lógica: se conecta al servidor de Nexo que tengas arrancado.

### Requisitos

- Windows 10 u 11 con **WebView2** (viene con Windows 11 y con Edge actualizado).
- **Rust** estable para Windows (`x86_64-pc-windows-msvc`).
- **Visual Studio Build Tools 2022** con la carga de trabajo «Desarrollo para escritorio con C++» y el Windows SDK.
- **Node.js 24** y **pnpm 11** para compilar la web.

Comprueba en una terminal nueva que responden `cargo --version` y `rustc --version`. Si acabas de instalar Rust, abre otra terminal para que se actualice el PATH.

### Compilar y ejecutar

1. Arranca el servidor en una terminal y déjala abierta:

   ```bash
   pnpm install
   pnpm build
   pnpm start
   ```

   Queda escuchando en `http://127.0.0.1:4000`.

2. En otra terminal, compila y abre la app:

   ```bash
   pnpm desktop:build
   ```

   El primer build descarga dependencias de Rust y tarda varios minutos; los siguientes son mucho más rápidos. El ejecutable queda en `apps/desktop/src-tauri/target/release/nexo-desktop.exe` y el instalador NSIS en `apps/desktop/src-tauri/target/release/bundle/nsis/`.

   Para generar solo el ejecutable sin instalador usa `pnpm desktop:app`.

3. Para desarrollar la interfaz con recarga en caliente: `pnpm dev` en una terminal y `pnpm desktop:dev` en otra. Si el servidor no está en `http://127.0.0.1:4000`, define `NEXO_URL` antes de lanzar la app:

   ```powershell
   $env:NEXO_URL = "http://127.0.0.1:4000"
   pnpm desktop:dev
   ```

### Cómo se comporta

- Al abrirse comprueba que el servidor responda. Si no está, muestra un diálogo nativo con **Reintentar** y **Salir** y explica cómo arrancarlo.
- Cerrar la ventana con la X la oculta en la **bandeja del sistema**. Un clic en el icono de la bandeja la vuelve a mostrar; el menú de la bandeja tiene **Abrir Nexo**, **Ocultar Nexo** y **Salir**. `Ctrl+Q` o **Nexo → Salir de Nexo** cierran del todo.
- Menú nativo: **Nexo** (recargar, salir), **Editar** (deshacer, rehacer, cortar, copiar, pegar, seleccionar todo), **Ir** (paleta, actividad, guardados, búsqueda en el canal), **Ver** (recargar, pantalla completa, tema, modo compacto) y **Ayuda** (atajos, acerca de).
- Los atajos del menú se suman a los de la web (`Ctrl+K` paleta, `Ctrl+Shift+F` búsqueda, `?` atajos y el resto en la ayuda de la app).
- Las notificaciones nativas usan el permiso del sistema. Actívalas en el menú de tu avatar o en la paleta (`Ctrl+K` → «notificaciones»). Solo se avisa de mensajes nuevos ajenos cuando el canal no está enfocado.
- El tema sigue al de Windows si no has elegido uno en la app.
- Si abres la app dos veces, se enfoca la ventana existente.
- La app necesita el servidor de Nexo. Por defecto apunta a `http://127.0.0.1:4000`; puedes cambiarlo con la variable de entorno `NEXO_URL` (por ejemplo `http://192.168.1.20:4000`). Si usas un origen distinto de `127.0.0.1` o `localhost`, añádelo a `remote.urls` en `apps/desktop/src-tauri/capabilities/default.json` y vuelve a compilar.

### Distribuir

El instalador NSIS no está firmado: Windows SmartScreen avisará al ejecutarlo. Para distribuirlo sin avisos hace falta un certificado de firma de código. El icono se regenera desde `apps/desktop/src-tauri/icons/icon.svg` con `pnpm --filter @nexo/desktop icon`.

## Stack

| Capa        | Tecnología                                  |
| ----------- | ------------------------------------------- |
| Monorepo    | pnpm workspaces, TypeScript 7               |
| Servidor    | Node.js 24, Fastify 5, Zod 4, `node:sqlite` |
| Tiempo real | WebSocket con `@fastify/websocket`          |
| Cliente     | React 19, Vite 8, CSS propio                |
| Escritorio  | Tauri 2 (Rust, WebView2)                    |
| Pruebas     | Vitest 5                                    |
| Calidad     | Biome 2, `tsc --noEmit`                     |
| CI          | GitHub Actions                              |

No hay Postgres, Valkey, S3, OpenSearch ni Docker en esta etapa. La decisión está documentada en [ADR 0001](docs/DECISIONS/0001-local-first-sqlite.md).

## Estructura

```text
apps/
  server/        API HTTP, WebSocket, SQLite, archivos
  web/           Cliente React, estilos y componentes
  desktop/       App de Windows con Tauri 2 (Rust)
packages/
  shared/        Tipos, constantes y eventos compartidos
docs/            Plan, paridad, arquitectura y decisiones
```

## Scripts

| Comando              | Qué hace                                                         |
| -------------------- | ---------------------------------------------------------------- |
| `pnpm dev`           | Compila `shared` y arranca servidor y cliente en modo desarrollo |
| `pnpm build`         | Compila `shared`, servidor y cliente                             |
| `pnpm start`         | Sirve la versión compilada en `127.0.0.1:4000`                   |
| `pnpm test`          | Pruebas del servidor y del cliente                               |
| `pnpm typecheck`     | Comprueba tipos en todo el monorepo                              |
| `pnpm lint`          | Biome sobre el repositorio                                       |
| `pnpm format`        | Aplica formato y arreglos seguros de Biome                       |
| `pnpm bundle:check`  | Falla si el bundle web supera el presupuesto de peso             |
| `pnpm perf`          | Mide latencias del servidor compilado con una base temporal      |
| `pnpm desktop:dev`   | Abre la app de escritorio en modo desarrollo                     |
| `pnpm desktop:build` | Compila la web y genera el ejecutable y el instalador de Windows |
| `pnpm desktop:app`   | Genera solo el ejecutable de Windows, sin instalador             |
| `pnpm check`         | Lint, tipos, pruebas, build, presupuesto de bundle y medición    |

## Rendimiento y presupuestos

`pnpm check` ejecuta dos comprobaciones automáticas después del build:

- **Presupuesto del bundle** (`scripts/check-bundle.mjs`): falla si el JavaScript o el CSS comprimidos con gzip superan su límite.
- **Objetivos locales** (`scripts/perf-check.mjs`): arranca el servidor compilado con una base SQLite temporal, ejecuta un flujo real y falla si el p95 supera el objetivo indicado.

Cifras medidas el 16 de diciembre de 2026 en este equipo (Node 24, SQLite local, base temporal). Cada ejecución varía unas décimas de milisegundo:

| Medida                                   | Resultado                           | Presupuesto |
| ---------------------------------------- | ----------------------------------- | ----------- |
| Bundle JS (gzip)                         | 112,59 KB (sin comprimir 377,70 KB) | 135 KB      |
| Bundle CSS (gzip)                        | 22,53 KB (sin comprimir 108,79 KB)  | 26 KB       |
| JS + CSS (gzip)                          | 135,11 KB                           | 161 KB      |
| Acuse del servidor al enviar (p95, n=40) | 1,27 ms                             | < 200 ms    |
| Carga de mensajes del canal (p95, n=20)  | 3,70 ms                             | < 150 ms    |
| Búsqueda local (p95, n=10)               | 11,61 ms                            | < 300 ms    |
| Bandeja de actividad (p95, n=10)         | 2,03 ms                             | < 300 ms    |
| Carga inicial o bootstrap (p95, n=10)    | 2,05 ms                             | < 2 s       |

Medidas de interfaz en Chromium local con `window.__nexoPerf.summary()` (escritorio 1360×860, build de producción y pocos mensajes):

| Medida                                          | Resultado                        | Presupuesto |
| ----------------------------------------------- | -------------------------------- | ----------- |
| Cambio de canal desde caché (p50 / p95)         | 7,5 / 12,1 ms (n=8)              | < 100 ms    |
| Acuse del servidor desde el cliente (p50 / p95) | 9,6 / 12,9 ms (n=3)              | < 200 ms    |
| Carga inicial hasta el primer espacio (1 carga) | 52,9 ms                          | < 2 s       |
| Búsqueda mostrada en la interfaz                | 0,4 ms (1 consulta, 1 resultado) | < 300 ms    |

App de escritorio medida en Windows con el servidor local en marcha (pantalla de acceso cargada):

| Medida                                                           | Resultado       | Presupuesto |
| ---------------------------------------------------------------- | --------------- | ----------- |
| Memoria privada de `nexo-desktop` y sus procesos WebView2 (suma) | 205,2 MB        | < 400 MB    |
| Ejecutable sin instalador / instalador NSIS                      | 5,6 MB / 2,2 MB | —           |

Son mediciones locales con pocos datos; no equivalen a las metas de 10.000 usuarios concurrentes de la fase 9. Para repetirlas: `pnpm build && pnpm perf` para el servidor, y en la app abierta ejecuta `window.__nexoPerf.summary()` en la consola del navegador.

## Configuración

Copia `.env.example` a `.env` solo si necesitas cambiar algo. Nexo funciona sin configuración adicional.

| Variable        | Por defecto | Uso                             |
| --------------- | ----------- | ------------------------------- |
| `HOST`          | `127.0.0.1` | Interfaz de escucha             |
| `PORT`          | `4000`      | Puerto del servidor             |
| `NEXO_DATA_DIR` | `./data`    | Base de datos y archivos        |
| `COOKIE_SECURE` | `false`     | Ponlo en `true` detrás de HTTPS |
| `LOG_LEVEL`     | `info`      | Nivel de registro de Fastify    |

## Seguridad y alcance

Nexo está diseñado para uso local o para un equipo pequeño en una red de confianza. Antes de exponerlo a Internet necesitas HTTPS, copias de seguridad, revisión de permisos y un despliegue con un proxy inverso. No hay verificación de correo, recuperación de contraseña, auditoría ni cifrado en reposo en esta versión. Lee [SECURITY.md](SECURITY.md) antes de publicarlo.

## Licencia

El servidor y el cliente web se distribuyen bajo **AGPL-3.0-only**. Consulta [LICENSE](LICENSE). Los futuros SDK, CLI y especificaciones usarán **Apache-2.0** para facilitar su integración.

Nexo no contiene código, marca, iconos, textos ni recursos de Slack. La compatibilidad se limita a sus API públicas y a las exportaciones oficiales cuando existan.

## Documentación

- [Plan de producto y fases](docs/PLAN.md)
- [Matriz de paridad con Slack](docs/PARITY.md)
- [Arquitectura](docs/ARCHITECTURE.md)
- [Decisiones de arquitectura](docs/DECISIONS/0001-local-first-sqlite.md)
- [Hoja de ruta](ROADMAP.md)
- [Contribuir](CONTRIBUTING.md)
- [Cambios](CHANGELOG.md)
