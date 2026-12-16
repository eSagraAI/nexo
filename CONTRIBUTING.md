# Contribuir a Nexo

Gracias por querer mejorar Nexo. Este proyecto es pequeño y prefiere cambios claros, revisables y con una razón concreta.

## Antes de empezar

- Lee la [hoja de ruta](ROADMAP.md) y la [matriz de paridad](docs/PARITY.md).
- Para cambios grandes, abre primero una propuesta que explique el problema, la solución y el impacto en permisos y datos.
- No copies código, marca, iconos, textos ni recursos de Slack. La compatibilidad se limita a sus API públicas y exportaciones oficiales.
- Respeta la licencia: servidor y web son AGPL-3.0-only; los futuros SDK y CLI serán Apache-2.0.

## Entorno

Requisitos: Node.js 24 o superior y pnpm 11.

```bash
pnpm install
pnpm dev
```

El cliente queda en <http://127.0.0.1:5173> y la API en `127.0.0.1:4000`.

## Comprobaciones

Antes de enviar un cambio, ejecuta:

```bash
pnpm check
```

Ese comando corre Biome, typecheck, pruebas y build. Si solo tocaste una parte, puedes usar:

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

No desactives una prueba ni ocultes un error para que pase. Si una expectativa está mal, explica por qué y ajústala con una prueba que describa el comportamiento correcto.

## Estilo

- TypeScript estricto, módulos ESM y comillas simples.
- Componentes de React con funciones y props tipadas.
- Nombres de clases CSS en inglés y textos de interfaz en español.
- Mensajes de error claros, en español y sin datos internos.
- Comentarios solo cuando expliquen una decisión que el código no muestra.
- Respeta `prefers-reduced-motion` y los estados de foco visibles.

## Datos y permisos

- Toda ruta nueva debe comprobar la sesión y la pertenencia al espacio o canal.
- No devuelvas datos de un espacio a quien no pertenece a él.
- Los archivos se sirven solo a miembros del canal o a quien los subió.
- Añade una prueba de aislamiento si el cambio toca permisos, búsqueda o archivos.

## Commits y revisión

- Un cambio, una intención. Evita mezclar refactorizaciones grandes con funciones nuevas.
- Escribe el mensaje en presente y explica el porqué, no solo el qué.
- Incluye pruebas cuando cambie el comportamiento.
- No hagas commit de `data/`, `.env`, `dist/` ni `node_modules/`.

## Seguridad

No publiques vulnerabilidades en un issue público. Sigue [SECURITY.md](SECURITY.md).

## Conducta

Al participar aceptas el [código de conducta](CODE_OF_CONDUCT.md).
