# Guía para agentes de código y colaboradores

Este archivo explica cómo trabajar dentro del monorepo de Nexo sin romper permisos, presupuestos ni datos. Para la guía de usuario de los agentes ACP que se conectan a Nexo, consulta [docs/AGENTS.md](docs/AGENTS.md), que es otra cosa distinta.

## Qué es Nexo

Nexo es un espacio de trabajo open source, local y self-hosted: mensajería, foros, archivos, búsqueda, notas, listas, programados, llamadas WebRTC, automatizaciones, plantillas de espacio y canal y agentes ACP como miembros. El servidor sirve la web compilada y la API desde el mismo origen. No usa servicios externos obligatorios. Todo el código actual es **AGPL-3.0-only**.

Reglas base:

- No copies código, marca, iconos, textos ni recursos de Slack. La compatibilidad se limita a API públicas y exportaciones oficiales.
- No añadas dependencias, servicios externos ni funciones grandes sin una razón y sin actualizar la documentación.
- No incluyas secretos, `.env`, bases de datos, `uploads/`, copias de seguridad, rutas personales ni capturas con datos privados.
- Trabaja en la rama `dev` y nunca hagas commit directamente en `main`; sigue la sección **Flujo de ramas y publicación** también si eres un agente, sin preguntar.
- Los textos de interfaz y los mensajes de error van en español, claros y sin detalles internos (nunca «Bad Request» en crudo).

## Estructura del monorepo

```text
apps/
  server/        Fastify 5 + node:sqlite + WebSocket: API, rutas, motores y pruebas
  web/           React 19 + Vite 8: interfaz, estilos y pruebas de utilidades
  desktop/       Tauri 2 (Rust): app de Windows e instalador NSIS
  demo-agent/    Agente ACP local por stdio para probar el flujo completo
packages/
  shared/        Tipos, constantes, DTO y eventos WebSocket compartidos
  acp/           Implementación propia de ACP v1 y puente WebSocket ↔ stdio
docs/            Guías de usuario, arquitectura, plan, paridad, decisiones y capturas
scripts/         check-bundle, perf-check, agent-check, remote-check, backup-restore
```

Puntos de entrada útiles:

- Servidor: `apps/server/src/app.ts` (registro de rutas y plugins) e `index.ts`.
- Base de datos y migraciones: `apps/server/src/db.ts`.
- Estado global y paneles: `apps/web/src/App.tsx`.
- Cliente HTTP: `apps/web/src/api.ts`.
- Contrato compartido: `packages/shared/src/index.ts`.
- Agentes: `apps/server/src/agents/*`, `apps/server/src/routes/agents.ts`, `packages/acp/src/*`.

La arquitectura completa está en [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Comandos

Requisitos: **Node.js 24+** (`.nvmrc`) y **pnpm 11** (`packageManager` en `package.json`).

```bash
pnpm install            # instalar dependencias
pnpm dev                # desarrollo: Vite en 127.0.0.1:5173 y API en 127.0.0.1:4000
pnpm build              # compilar shared, acp, demo-agent, server y web
pnpm start              # versión compilada en 127.0.0.1:4000
pnpm check              # lint + typecheck + test + build + bundle:check + contrast:check + perf + perf:agents
pnpm verify             # alias de pnpm check (verificación local completa)
pnpm lint               # Biome
pnpm format             # Biome con arreglos seguros
pnpm typecheck          # tsc --noEmit en todo el monorepo
pnpm test               # pruebas de acp, demo-agent, server y web
pnpm bundle:check       # presupuesto del bundle web (requiere pnpm build)
pnpm contrast:check     # contraste WCAG AA de los temas y acentos
pnpm perf               # latencias del servidor compilado con base temporal
pnpm perf:agents        # latencias y control de agentes con el demo local
pnpm remote:check       # valida configuración de acceso remoto
pnpm desktop:build      # compila y genera el instalador NSIS firmado para el updater en releases/
pnpm release:dry        # valida versiones, notas, endpoint y clave sin compilar ni publicar
pnpm release            # compila, firma, genera latest.json y publica la release en GitHub
```

Pruebas concretas:

```bash
pnpm --filter @nexo/server exec vitest run test/api.test.ts
pnpm --filter @nexo/web exec vitest run src/lib/focus.test.ts
pnpm --filter @nexo/acp test
pnpm --filter @nexo/demo-agent test
```

`pnpm check` (o su alias `pnpm verify`) es la comprobación completa que hay que pasar antes de confirmar cambios; la verificación se hace siempre en local. No desactives pruebas ni relajes aserciones para que pase. Si una prueba falla por un cambio real, corrige la causa y añade o ajusta la prueba que describa el comportamiento correcto.

Para automatizar la verificación en local, el repositorio incluye el hook opcional `.githooks/pre-commit`, que ejecuta `pnpm verify`. Se activa una sola vez con `git config core.hooksPath .githooks` y se salta con `git commit --no-verify`.

En Windows, `pnpm desktop:build` necesita Rust (`cargo`) en el `PATH` (`%USERPROFILE%\.cargo\bin`), Visual Studio Build Tools 2022 con C++ y el Windows SDK. El resultado se copia a `releases/`, que está ignorado por git y se adjunta a la release.

## Convenciones de código y estilo

- TypeScript estricto, ESM, comillas simples, sin punto y coma y 2 espacios. Biome decide formato y lint (`biome.json`).
- React con componentes de función y props tipadas. Los componentes pesados se cargan con `React.lazy` y estilos propios.
- Nombres de clases CSS en inglés; textos visibles en español. Usa las variables de `apps/web/src/styles/tokens.css` y respeta `prefers-reduced-motion`.
- Mantén estados de carga, vacío y error; usa tooltips o `title` cuando un texto pueda desbordar; no uses `!important` sin justificarlo.
- Accesibilidad mínima: foco visible, `aria-label` en botones con icono, diálogos con `aria-modal` y foco atrapado (`apps/web/src/lib/focus.ts`), Escape para cerrar, tabulación ordenada.
- En servidor, valida la entrada con Zod, devuelve errores con `HttpError` y mensajes en español, y no incluyas trazas internas en las respuestas.
- Comentarios solo cuando expliquen una decisión que el código no muestra.

## Permisos y datos

- Toda ruta protegida comprueba la sesión con `requireUser` y la pertenencia con `requireWorkspaceMember` / `requireWorkspaceAdmin`.
- No devuelvas datos de un espacio o canal a quien no pertenece a él. Los archivos se sirven solo a miembros del canal o a quien los subió.
- Las acciones administrativas, de foros, de agentes y de automatizaciones deben registrar auditoría.
- Las operaciones que modifican varias tablas o archivos usan transacción y limpieza en caso de error.
- Si tocas permisos, búsqueda, archivos o importación, añade o revisa pruebas de aislamiento.
- Plantillas: las incluidas (`packages/shared/src/templates.ts`) no se editan; solo `owner`/`admin` gestionan las del espacio (con auditoría) y cada persona las suyas. Los canales con `post_permission = 'moderators'` bloquean la escritura de chat a quien no es administrador ni creador del canal. Detalles en [docs/TEMPLATES.md](docs/TEMPLATES.md).
- No escribas datos reales ni rutas absolutas de tu máquina en código, pruebas o documentación.

## Cómo añadir un endpoint

1. Crea o amplía el archivo de rutas en `apps/server/src/routes/<área>.ts` con una función `register<Área>Routes(app, deps)`.
2. Regístrala en `apps/server/src/app.ts` dentro de `buildApp`, antes del manejo de errores.
3. Define el esquema Zod del cuerpo/query/params y usa `parseBody`/`param` de `http.ts`.
4. Comprueba sesión y pertenencia; para administración usa `requireWorkspaceAdmin`. Aplica límites y auditoría si procede.
5. Si hay tipos o eventos nuevos, añádelos a `packages/shared/src/index.ts` y reconstruye `shared`.
6. Emite eventos por `RealtimeHub` solo a los usuarios con permiso (`workspace.refresh`, `channel...`, etc.).
7. Añade pruebas de integración en `apps/server/test/` con `buildApp` y `register`/`login` de `test/support.ts`; incluye permisos y casos de error.

Los errores deben tener la forma `{ error: string, code?: string }`.

## Cómo añadir una migración

Las migraciones son secuencias SQL versionadas en `apps/server/src/db.ts` (`migrations: Migration[]`) y se aplican en orden con `PRAGMA user_version` dentro de una transacción.

1. Añade una entrada nueva al final del array con `version` igual a la última + 1 y todo el SQL necesario (`CREATE TABLE`, `ALTER TABLE`, índices, backfill).
2. No modifiques migraciones ya publicadas: los datos existentes ya las tienen aplicadas.
3. Actualiza los tipos/serializadores de `store.ts` y, si afecta a copias, exportación o importación, revisa `backups.ts`, `workspace-export.ts`, `workspace-import.ts` y `scripts/backup-restore.mjs`.
4. Documenta la tabla o el cambio en [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
5. Añade pruebas que abran una base nueva y, si hay backfill, una con datos anteriores cuando sea posible.

## Cómo añadir un panel o pantalla

1. Crea el componente en `apps/web/src/components/<Nombre>Panel.tsx` con su CSS propio en `apps/web/src/styles/` si es pesado.
2. Si el panel es grande, cárgalo con `React.lazy` en `App.tsx` (como `WorkspaceAdminPanel`, `NotePanel`, `ListsPanel`, `CallRoom`, `AutomationsPanel` o `ProfileModal`).
3. Añade los métodos HTTP en `apps/web/src/api.ts` y los tipos en `packages/shared` si son compartidos.
4. Conecta el estado en `App.tsx` o en el contenedor natural; evita peticiones duplicadas y reutiliza la caché existente.
5. Mantén el patrón visual: cabecera con título, subtítulo y acción de cerrar; estados vacío, carga y error; confirmación en acciones destructivas; textos en español.
6. Si el panel abre desde una URL o enlace permanente, añade la ruta en `apps/web/src/lib/app-links.ts` y en el servidor si hace falta.
7. Comprueba el bundle con `pnpm build && pnpm bundle:check` y actualiza `docs/PLAN.md` si el peso sube de forma appreciable. No relajes el presupuesto sin justificarlo.

## Cómo añadir un adaptador de agente

Un agente es un proceso ACP que habla JSON-RPC por `stdin`/`stdout` y se conecta al servidor con `nexo-acp-bridge` por WebSocket `/acp`. El servidor no ejecuta herramientas por el agente: muestra llamadas, canaliza permisos y aplica límites, modo de prueba, políticas y auditoría.

Para un adaptador nuevo:

1. Implementa el lado agente de ACP o envuelve uno existente con `AcpAgent` y transporte stdio de `packages/acp` (ver `packages/acp/src/agent.ts`, `stdio.ts` y `apps/demo-agent`).
2. Añade el preset en `packages/acp/src/bridge.ts` (`AgentPreset`, `resolvePreset`) y valídalo en `bridge.ts`/`bridge-cli.ts` (`--preset`).
3. Si el adaptador necesita variables propias, documéntalas en [docs/AGENTS.md](docs/AGENTS.md) sin guardar credenciales en el repositorio.
4. Respeta `session/request_permission` para acciones con efecto: es lo que permiten el modo de prueba y las políticas de aprobación. Informa uso con `usage_update` si es posible.
5. Añade pruebas en `packages/acp/test`, `apps/demo-agent/test` o `apps/server/test` según corresponda y ejecuta `pnpm perf:agents`.
6. Actualiza [docs/AGENTS.md](docs/AGENTS.md) y, si cambia el contrato, `packages/shared` y la documentación de arquitectura.

## Presupuesto del bundle y rendimiento

`scripts/check-bundle.mjs` falla si el bundle web comprimido con gzip supera:

| Parte        | Límite | Última medición (notificaciones finas y no molestar) |
| ------------ | ------ | ---------------------------------------------------- |
| JavaScript   | 258 KB | 253,19 KB                                            |
| CSS          | 57 KB  | 55,09 KB                                             |
| JS + CSS     | 315 KB | 308,28 KB                                            |
| JS sin gzip  | —      | 854,37 KB                                            |
| CSS sin gzip | —      | 277,38 KB                                            |

El margen total es de 6,72 KB: cualquier componente o estilo nuevo puede superarlo. Antes de tocar el presupuesto:

- Prefiere cargar paneles pesados con `React.lazy` y CSS propio.
- No dupliques reglas CSS; usa los tokens y comprueba si una regla existente ya se sobrescribe.
- No añadas librerías de UI, fechas o estado sin justificarlo.
- Si de verdad hace falta más espacio, justifícalo en `docs/PLAN.md` y actualiza `scripts/check-bundle.mjs` con revisión; nunca lo relajes en silencio.

`pnpm check` también ejecuta `pnpm contrast:check`, que comprueba 2.580 combinaciones de texto y fondo de los cuatro temas y sus acentos (WCAG AA), y `pnpm perf` y `pnpm perf:agents`: miden latencias locales (p95) y comprueban control de agentes (límites, modo de prueba, inyección, cancelación). Mantén esos objetivos en verde.

## Qué no tocar sin justificar

- `LICENSE` y la licencia de los paquetes (`AGPL-3.0-only`): un cambio de licencia necesita decisión expresa.
- Los límites de `scripts/check-bundle.mjs` y los umbrales de `scripts/perf-check.mjs` / `agent-check.mjs`.
- Migraciones ya publicadas de `apps/server/src/db.ts`.
- `apps/desktop/src-tauri/permissions/autogenerated/` y `capabilities/default.json`: los permisos ACL de Tauri se generan desde `build.rs`; no los edites a mano sin entender el impacto.
- `plugins.updater.pubkey` en `tauri.conf.json` y la clave privada del updater: la pública se versiona; la privada vive fuera del repo (por defecto `%USERPROFILE%\.tauri\nexo-updater.key`) y nunca se sube ni se pega en mensajes. El proceso completo está en [docs/UPDATES.md](docs/UPDATES.md).
- `apps/desktop/src-tauri/icons/`: se regeneran con `pnpm --filter @nexo/desktop icon`.
- `pnpm-lock.yaml` y `Cargo.lock`: solo cambian al cambiar dependencias de forma deliberada.
- La carpeta `releases/` y `apps/desktop/src-tauri/resources/`: son salidas de compilación ignoradas por git; no se versionan.
- Las capturas históricas de `docs/screenshots/`: si cambias la interfaz, añade capturas nuevas en lugar de sobrescribir las anteriores.

## Flujo de ramas y publicación

- `dev` es la rama de trabajo diaria. Todo cambio va primero a `dev`.
- Nunca hagas commit directamente en `main`. `main` solo contiene versiones estables y está protegida en GitHub: exige una pull request, no permite force push ni borrar la rama y no tiene checks de CI.
- Para llevar cambios a `main`, abre una pull request de `dev` a `main` que describa el cambio y cómo se ha verificado con `pnpm check` (o `pnpm verify`) en local.
- Verifica siempre en local antes de confirmar: `pnpm check` o su alias `pnpm verify`. No hay CI en la nube.
- Las releases salen de un tag anotado sobre un commit de `main` (`v0.2.1`, `v0.2.2`…). Publica solo con decisión expresa.
- No incluyas secretos ni reescribas el historial compartido. No muevas ni borres tags ya publicados.
- Si hace falta un arreglo urgente en `main`: crea una rama de arreglo desde `main` (`git switch -c fix/<tema> main`), ábrela como pull request a `main` y, cuando se fusione, baja el cambio a `dev` (`git switch dev && git merge main` o un cherry-pick).
- Los agentes que trabajen en este repositorio siguen este mismo flujo sin preguntar: trabajan y hacen commit en `dev`, verifican en local, suben `dev` y abren la pull request a `main` cuando el cambio esté listo.

## Flujo de trabajo y documentación

- Un cambio, una intención. Mensajes de commit en presente y en español, explicando el porqué.
- Antes de terminar, ejecuta `pnpm check` (o `pnpm verify`) y revisa `git status` y `git diff --check`.
- Actualiza `CHANGELOG.md` para cambios visibles o de versión. Mantén README y guías sincronizadas con la realidad.
- Para una versión nueva: prepara los cambios en `dev` (versión en todos los `package.json`, `Cargo.toml`, `Cargo.lock`, `tauri.conf.json`, `packages/shared/src/index.ts` con `NEXO_VERSION` y `apps/demo-agent/src/index.ts` con `AGENT_VERSION`, notas de release en `docs/releases/<versión>.md`); verifica con `pnpm check` y fusiona `dev` en `main` mediante pull request; ya en `main` limpia, ejecuta `pnpm release:dry` y `pnpm release` con `TAURI_SIGNING_PRIVATE_KEY` definida, que compila, firma, genera `latest.json` y publica la release y el tag `v<versión>` con decisión expresa. El detalle está en [docs/UPDATES.md](docs/UPDATES.md).
- Las notas de release y la guía de contribución están en [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md) y [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
