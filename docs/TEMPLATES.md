# Plantillas de espacio y canal

Las plantillas permiten empezar un espacio o un canal con canales, descripciones, colores, permisos, fijados de bienvenida, guía y contenido inicial ya preparados. Se pueden crear, duplicar, editar y borrar plantillas propias, y **Empezar en blanco** sigue disponible siempre.

## Plantillas incluidas

### De espacio

| Plantilla             | Canales                                                      | Contenido inicial |
| --------------------- | ------------------------------------------------------------ | ----------------- |
| Proyecto de software  | anuncios, general, dev, bugs (foro), preguntas (foro), notas | 1 nota y 2 listas |
| Equipo pequeño        | general, anuncios, random, ayuda                             | 1 lista           |
| Comunidad open source | general, anuncios, ideas (foro), ayuda, off-topic            | 1 nota y 1 lista  |
| Con agentes           | general, agentes, tareas, resultados, incidencias            | 1 nota y 2 listas |

Cada canal de las plantillas trae descripción, color propio y ajustes sensatos; los canales de anuncios quedan con permiso de escritura solo para administradores. Los foros sirven para preguntas, ideas o incidencias. Las notas y listas se crean en los canales indicados si esos canales se crean en el espacio.

### De canal

| Plantilla     | Nombre propuesto | Enfoque                                                     |
| ------------- | ---------------- | ----------------------------------------------------------- |
| Anuncios      | `anuncios`       | Solo administradores publican; guía y fijados de bienvenida |
| Proyecto      | `proyecto`       | Coordinación de trabajo, guía corta y fijados               |
| Soporte       | `soporte`        | Dudas y atención, con guía de cómo pedir ayuda              |
| Voz y llamada | `llamadas`       | Canal para organizar llamadas y compartir detalles          |
| Agentes       | `agentes`        | Trabajo con agentes: guía y fijados para pedir tareas       |

Todas incluyen descripción, color, permiso de escritura, fijados de bienvenida y una guía corta. En canales de tipo foro la guía y los fijados no se publican como mensajes: se aplican descripción, color y permiso de escritura.

## Dónde se usan

- **Crear espacio** (`Crear otro espacio`): elige una plantilla de espacio o **Empezar en blanco** (solo `#general`). La vista previa indica cuántos canales se crearán, qué notas y listas se añadirán y qué canales se omiten.
- **Crear canal** (`+` en Canales): elige una plantilla de canal, cambia el nombre si hace falta o crea el canal sin plantilla. Si el nombre ya existe en el espacio, aparece el aviso **Ya existe #nombre en este espacio** y el botón de crear se desactiva; no se crea un duplicado.
- **Plantillas** en la barra lateral: abre la biblioteca de plantillas incluidas, del espacio y personales. Desde ahí puedes crear, duplicar («Copia de …»), editar y borrar plantillas propias.
- **Gestionar plantillas** desde los modales de creación: abre la biblioteca directamente en el tipo correspondiente.
- La creación de espacios usa `POST /api/workspaces` con `templateId` y devuelve `{ workspaceId, applied }`.

## Vista previa y choques de nombre

- La vista previa muestra canales, tipos (chat, foro, privado), colores como punto decorativo, permiso de escritura, número de fijados, notas y listas iniciales.
- Si una plantilla de espacio no incluye `general`, la vista previa añade `#general` al principio (o lo sustituye si ya existe).
- Los canales con nombre repetido dentro de la plantilla, ya existentes en el espacio o con nombre no válido se marcan como **se omite** con un motivo claro. El resumen indica cuántos se crearán y cuántos se omiten.
- Las notas y listas cuyo canal se omite no se crean y se señalan en la vista previa.
- El servidor vuelve a normalizar los nombres y aplica la misma regla de omisión, así que una petición directa tampoco crea duplicados.

## Editor y permisos

- **Incluidas:** siempre disponibles, no se editan ni se borran; se pueden duplicar para crear una copia propia.
- **Del espacio:** las crean, editan, duplican y borran solo `owner` y `admin` del espacio; el resto de miembros las ve y las usa para crear espacios o canales.
- **Personales:** cada persona crea, edita, duplica y borra las suyas; solo son visibles para su autor dentro de ese espacio.
- Los cambios en plantillas del espacio se registran en la auditoría (`template.created`, `template.updated`, `template.deleted`). Las plantillas personales no se auditan.
- Límites: nombre de 60 caracteres, descripción de 160, hasta 12 canales, 8 notas y 8 listas por plantilla de espacio; 4 fijados y guía de 600 caracteres por canal; contenido de nota de 4.000 caracteres.
- Colores de canal: se muestran como punto o muestra decorativa junto al nombre, nunca como texto sobre el color.

## Persistencia y API

- Migración v15: añade `channels.color` (texto no nulo, por defecto `''`) y la tabla `creation_templates` (id, espacio opcional, tipo `workspace`/`channel`, ámbito `workspace`/`user`, autor, nombre, descripción, datos JSON, fechas y unicidad por ámbito). `scripts/backup-restore.mjs` acepta esquemas hasta v15.
- Endpoints:
  - `GET /api/workspaces/:id/templates?kind=workspace|channel`: lista plantillas del espacio y personales visibles, e incluye `canManageWorkspace`.
  - `POST /api/workspaces/:id/templates`: crea una plantilla (`kind`, `scope`, `name`, `description`, `data`).
  - `PATCH /api/templates/:id`: edita una plantilla propia o del espacio (administradores).
  - `DELETE /api/templates/:id`: borra una plantilla propia o del espacio (administradores).
  - `POST /api/workspaces/:id/channels`: acepta `templateId` y aplica fijados, guía y permiso de escritura.
  - `POST /api/workspaces`: acepta `templateId` y aplica canales, notas y listas.
- Los canales con `post_permission = 'moderators'` también bloquean la escritura en canales de chat para quien no es administrador del espacio ni creador del canal (403 con mensaje claro). La interfaz muestra un banner de solo lectura en el chat.

## Pruebas y capturas

- Servidor: `apps/server/test/templates.test.ts` (8 pruebas: migración v15, creación con cada plantilla incluida, empezar en blanco, choques y `#general`, permisos por rol, validación y aislamiento, creación de canales con plantilla y permiso de escritura).
- Cliente: `apps/web/src/lib/templates.test.ts` (16 pruebas: catálogo, vista previa de espacio y canal, choques, normalización, borradores, nombre de copia y render de vistas previas).
- Capturas en `docs/screenshots/`:
  - `plantillas-espacio-escritorio.png`: crear espacio con **Proyecto de software** y vista previa.
  - `plantillas-canal-escritorio.png`: crear canal con la plantilla **Anuncios** y vista previa.
  - `plantillas-biblioteca-escritorio.png`: biblioteca de plantillas.
  - `plantillas-editor-escritorio.png`: editor de una copia de plantilla con vista previa.
  - `plantillas-movil.png`: selector de plantilla de espacio en móvil.

![Crear espacio con una plantilla](screenshots/plantillas-espacio-escritorio.png)

![Crear canal con una plantilla](screenshots/plantillas-canal-escritorio.png)

![Biblioteca de plantillas](screenshots/plantillas-biblioteca-escritorio.png)

![Editor de una plantilla](screenshots/plantillas-editor-escritorio.png)

![Plantillas en móvil](screenshots/plantillas-movil.png)
