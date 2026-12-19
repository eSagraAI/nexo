# Contribuir a Nexo

Gracias por querer mejorar Nexo. Es un proyecto pequeño y prefiere cambios claros, revisables y con una razón concreta. Para detalles de arquitectura, convenciones y recetas paso a paso, lee primero [AGENTS.md](AGENTS.md).

## Antes de empezar

- Lee la [hoja de ruta](ROADMAP.md) y la [matriz de paridad](docs/PARITY.md).
- Para cambios grandes, abre primero una propuesta con la plantilla de ideas que explique el problema, la solución y el impacto en permisos y datos.
- No copies código, marca, iconos, textos ni recursos de Slack. La compatibilidad se limita a sus API públicas y exportaciones oficiales.
- Respeta la licencia: el código actual del monorepo es **AGPL-3.0-only**. Al enviar una contribución aceptas que se publique bajo esa misma licencia. Los futuros SDK, CLI y especificaciones podrán usar Apache-2.0 si se separan del repositorio.
- No publiques vulnerabilidades en un issue público. Sigue [SECURITY.md](SECURITY.md).

## Entorno

Requisitos: **Node.js 24 o superior** y **pnpm 11**.

```bash
pnpm install
pnpm dev
```

El cliente queda en <http://127.0.0.1:5173> y la API en `127.0.0.1:4000`. Para probar la versión compilada: `pnpm build && pnpm start` y abre <http://127.0.0.1:4000>.

Para la app de escritorio y el instalador de Windows hacen falta Rust, Visual Studio Build Tools 2022 con C++ y el Windows SDK; consulta [docs/DESKTOP.md](docs/DESKTOP.md). El instalador se genera con `pnpm desktop:build` en `releases/` (ignorado por git) y se adjunta a la release correspondiente.

## Comprobaciones

Antes de enviar un cambio, ejecuta:

```bash
pnpm check   # o su alias pnpm verify
```

Ese comando corre Biome (lint), typecheck, pruebas, build, presupuesto del bundle, mediciones del servidor y mediciones de agentes. Si solo tocaste una parte, puedes usar `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` o `pnpm bundle:check`, pero antes de abrir un pull request conviene ejecutar `pnpm check` completo. La verificación se hace siempre en local.

Para que la verificación se ejecute sola antes de cada commit, activa el hook opcional incluido:

```bash
git config core.hooksPath .githooks
```

El hook ejecuta `pnpm verify` (alias de `pnpm check`). Se puede saltar en una ocasión puntual con `git commit --no-verify`.

No desactives una prueba ni ocultes un error para que pase. Si una expectativa está mal, explica por qué y ajústala con una prueba que describa el comportamiento correcto. El presupuesto del bundle (213 KB JS, 44 KB CSS, 256 KB total gzip) no se relaja sin justificarlo en `docs/PLAN.md`.

## Ramas y flujo de trabajo

- La rama de trabajo diaria es `dev`: todos los cambios van primero ahí.
- Nunca hagas commit directamente en `main`. `main` solo contiene versiones estables y está protegida en GitHub: exige una pull request, no admite force push ni borrado y no usa checks de CI.
- Para pasar cambios a `main`, abre una pull request de `dev` a `main` que describa el cambio y cómo lo has verificado con `pnpm check` (o `pnpm verify`) en local.
- Verifica en local con `pnpm check` o `pnpm verify` antes de confirmar y antes de abrir la pull request. No hay CI en la nube.
- Las releases salen de un tag anotado sobre un commit de `main` (`v0.2.1`, `v0.2.2`…). No muevas ni borres tags ya publicados.
- No incluyas secretos ni reescribas el historial compartido.
- Si hay que arreglar algo urgente en `main`: crea una rama de arreglo desde `main` (`git switch -c fix/<tema> main`), abre una pull request a `main` y, cuando se fusione, baja el cambio a `dev` (`git switch dev && git merge main` o un cherry-pick).
- Si eres un agente, sigue este mismo flujo sin preguntar: trabaja y haz commit en `dev`, verifica en local, sube `dev` y abre la pull request a `main` cuando el cambio esté listo.

Flujo habitual:

```bash
git fetch origin
git switch dev          # si no existe en local: git switch -c dev --track origin/dev
# cambios y commits en dev
pnpm check              # o pnpm verify
git push origin dev
gh pr create --base main --head dev --title "..." --description "..."
```

## Estilo

- TypeScript estricto, módulos ESM, comillas simples y formato de Biome.
- Componentes de React con funciones y props tipadas. Paneles pesados con carga perezosa y CSS propio.
- Nombres de clases CSS en inglés y textos de interfaz en español.
- Mensajes de error claros, en español y sin datos internos.
- Comentarios solo cuando expliquen una decisión que el código no muestra.
- Respeta `prefers-reduced-motion`, el foco visible y los estados de carga, vacío y error.
- Accesibilidad mínima: `aria-label` en iconos, `aria-modal` en diálogos, Escape para cerrar y foco atrapado en modales.

## Datos y permisos

- Toda ruta nueva debe comprobar la sesión y la pertenencia al espacio o canal.
- No devuelvas datos de un espacio a quien no pertenece a él.
- Los archivos se sirven solo a miembros del canal o a quien los subió.
- Añade una prueba de aislamiento si el cambio toca permisos, búsqueda, archivos o importación.
- No incluyas en el repositorio secretos, `.env`, bases de datos, `uploads/`, copias de seguridad ni rutas personales.

## Commits y pull requests

- Un cambio, una intención. Evita mezclar refactorizaciones grandes con funciones nuevas.
- Trabaja en `dev` y abre la pull request de `dev` a `main`; los arreglos urgentes salen de una rama creada desde `main`.
- Explica en la pull request qué cambia y cómo lo has verificado en local.
- Escribe el mensaje en presente y explica el porqué, no solo el qué.
- Incluye pruebas cuando cambie el comportamiento y actualiza la documentación afectada.
- Completa la plantilla de pull request y comprueba que `pnpm check` (o `pnpm verify`) pasa en local.
- No hagas commit directo en `main`, no reescribas el historial compartido y no muevas ni borres tags publicados.
- No hagas commit de `data/`, `.env`, `dist/`, `node_modules/`, `releases/` ni capturas con datos privados.

## Releases

Las versiones se preparan en `dev` y se publican desde `main`:

1. Prepara los cambios en `dev`: actualiza la versión en todos los paquetes y en la app de escritorio, `CHANGELOG.md` y las notas en `docs/releases/<versión>.md`.
2. Verifica con `pnpm check` y, si cambia algo de la app de escritorio, ejecuta `pnpm desktop:build`.
3. Fusiona `dev` en `main` mediante una pull request; `main` debe quedar en el commit estable de la versión.
4. Crea el tag anotado `v<versión>` (por ejemplo `v0.2.2`) sobre ese commit de `main` y súbelo.
5. Publica la release de GitHub desde el tag y adjunta el instalador con su SHA-256 y requisitos.
6. No muevas ni borres tags ya publicados (`v0.2.1`, etc.) ni publiques sin decisión expresa.

## Seguridad y conducta

Sigue [SECURITY.md](SECURITY.md) para vulnerabilidades. Al participar aceptas el [código de conducta](CODE_OF_CONDUCT.md).
