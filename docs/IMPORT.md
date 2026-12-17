# Importar un espacio desde Slack o Discord

Nexo puede traer a un espacio existente —o crear la instalación— a partir de una exportación de **Slack** o de **Discord**. Solo se leen los archivos que subes: no hay conexión con las API de Slack o Discord, no se piden cuentas ni tokens de esas plataformas y no hay servicios de pago. Todo el proceso es open source y se ejecuta en tu servidor local.

La importación siempre tiene tres pasos: **subir → analizar → importar**. El análisis muestra un resumen previo (canales, mensajes, usuarios, archivos y avisos) sin tocar el espacio. La importación se hace en una única transacción: si cancelas o falla antes de guardar, el espacio queda exactamente igual que antes.

## Dónde se usa

- **Instalación vacía:** en la pantalla de acceso, pulsa **¿Tienes una copia? Importa un espacio desde Nexo, Slack o Discord** y elige **Slack** o **Discord**. Ahí mismo eliges el nombre, correo y contraseña de la cuenta de propietario. Si el correo coincide con una persona de la exportación, esa cuenta recupera su perfil, su nombre y la autoría de sus mensajes; si no, se crea una cuenta nueva.
- **Espacio existente:** en **Administrar espacio → Importar** (solo propietario o administradores). Los canales, usuarios y mensajes se añaden al espacio actual. El propietario o administrador que importa se añade a los canales importados para que los vea, y los canales nuevos que choquen de nombre con uno existente se renombran (`general-2`, `general-3`…).

La guía para importar una copia propia de Nexo está en [BACKUP.md](BACKUP.md).

## Exportar desde Slack

Slack ofrece la exportación de datos del espacio en un ZIP estándar. Los pasos exactos pueden variar según el plan y el rol:

1. Entra en Slack con una cuenta **propietaria o administradora** del espacio.
2. Abre la página de exportación de tu espacio: `https://TU-ESPACIO.slack.com/services/export`. También puedes llegar desde **Configuración y administración → Importar/Exportar datos** (o el menú equivalente de tu plan).
3. Elige el rango de fechas. Para traer todo el historial, selecciona todas las fechas disponibles.
4. Si tu plan y tu rol lo permiten, activa las opciones para incluir todos los mensajes de canales públicos, canales privados y conversaciones directas. Slack incluye los canales públicos en los que participas o todos los públicos según la opción; los canales privados, DMs y grupos solo aparecen si la exportación los incluye (por ejemplo, en exportaciones corporativas o según el plan).
5. Pide la exportación y espera el correo o el aviso de Slack. Descarga el archivo `.zip` (suele llamarse `slack-export-…zip`).
6. **Archivos adjuntos:** la exportación estándar suele traer los metadatos de los archivos, pero no siempre los binarios. Si tu ZIP incluye los binarios dentro de `files/` (por ejemplo `files/<id>/<nombre>`), Nexo los importa; si faltan, los adjuntos se omiten y aparecen en los avisos con el motivo. No hace falta modificar el ZIP: si añades los binarios en esas rutas y vuelves a empaquetarlo, se incluirán.
7. Sube el ZIP en **Importar** con el origen **Slack**. Se acepta un único archivo `.zip`.

### Qué lee Nexo del ZIP de Slack

- `team.json` para el nombre del espacio (si falta, se usa «Espacio importado de Slack»).
- `users.json` para nombres visibles, correo (si aparece), cargo y detección de bots.
- `channels.json`, `groups.json`, `dms.json` y `mpims.json` para canales públicos y privados, mensajes directos y grupos, con sus participantes cuando el archivo los incluye.
- Un JSON por día dentro de la carpeta de cada canal (`general/2024-05-01.json`, `D01/…`, etc.).
- Hilos por `thread_ts` (las respuestas se guardan como respuestas del mensaje raíz). Si una respuesta llega sin su mensaje raíz, se convierte en mensaje principal y se avisa.
- Reacciones (`reactions`) y adjuntos (`files` y `attachments`).
- Binarios bajo `files/<id>/<nombre>`, `files/<id>`, `files/<id>-<nombre>`, `files/<nombre>` o las rutas `local_path` / `path` / `storage_path` / `file_path` del mensaje.

Los mensajes de sistema de Slack y los cambios de mensaje sin contenido útil se omiten o se resuelven con su mensaje interno y se cuentan en los avisos. Los bots se crean como miembros no activos con el cargo «Bot importado (Slack)».

## Exportar desde Discord con DiscordChatExporter

[DiscordChatExporter](https://github.com/Tyrrrz/DiscordChatExporter) es una herramienta gratuita y open source (GUI y CLI) para exportar canales de Discord. No pertenece a Nexo ni a Discord. Nexo acepta su formato **JSON**.

1. Descarga e instala DiscordChatExporter desde su página oficial de GitHub (hay versión con interfaz gráfica para Windows, macOS y Linux, y versión de línea de comandos).
2. Consigue un token de tu cuenta de Discord siguiendo la guía oficial de la herramienta. Usa solo una cuenta con acceso a los canales que quieres exportar y no compartas el token con nadie: Nexo nunca lo pide ni lo guarda.
3. En la interfaz gráfica, elige el servidor y marca los canales que quieras exportar. Puedes exportar varios canales a la vez o de uno en uno.
4. En **Formato** elige **JSON**. Activa la descarga de archivos multimedia (**Media** / _Download media_): así los adjuntos se guardan en carpetas `…_Files` junto a los JSON y el campo `url` de cada adjunto queda como ruta relativa dentro de la exportación.
5. Exporta a una carpeta. Tendrás un `.json` por canal y, si activaste medios, una o varias carpetas `…_Files` con los archivos.
6. Prepara la subida de una de estas dos formas:
   - **Recomendado:** comprime la carpeta completa (los JSON y las carpetas `…_Files` con la misma estructura relativa) en un único `.zip` y súbelo con el origen **Discord**.
   - O sube directamente varios `.json` sueltos (hasta 200). En ese caso los adjuntos no vienen con los JSON y se omitirán con un aviso; los mensajes, autores, reacciones y citas sí se importan.
7. No mezcles un ZIP con JSON sueltos en la misma subida.

Con la CLI, el equivalente es exportar con formato `Json` y activar `--media`; consulta las opciones vigentes en la documentación de DiscordChatExporter, porque los nombres de los parámetros cambian entre versiones. Por ejemplo:

```bash
DiscordChatExporter.Cli export --token TU_TOKEN --guild ID_DEL_SERVIDOR --format Json --media --output ./exportacion-discord
```

### Foros e hilos de Discord

DiscordChatExporter exporta los canales de foro y los hilos como JSON de canal. **Nexo los importa como canales de texto normales**, porque el formato exportado no permite reconstruir de forma fiable la jerarquía de publicaciones y respuestas de un foro de Discord. La pantalla de análisis y el resumen final lo avisan. Las respuestas a mensajes dentro de un mismo canal se conservan como **citas en el texto** (`> **Autor:** mensaje citado` seguido del texto de la respuesta), no como hilos nativos de Nexo; si el mensaje citado no está en la exportación, se deja un texto de cita legible y se avisa.

### Qué lee Nexo del JSON de Discord

- Nombre del servidor y de cada canal (`guild.name`, `channel.name`); los canales marcados como privados se crean privados y el resto públicos. Varios JSON del mismo canal se fusionan.
- Mensajes con autor, fecha, editado, adjuntos, menciones y reacciones.
- Autores, usuarios mencionados y usuarios que reaccionan se registran como miembros. Los bots se crean con el cargo «Bot importado (Discord)».
- Adjuntos relativos resueltos contra el ZIP (`…_Files/…`). Los enlaces externos a la CDN de Discord no se descargan y se avisan como omitidos.
- Respuestas citadas mediante el prefijo `> **Autor:** …`; no se crean hilos nativos.
- Emojis normales y personalizados (`:nombre:` para los personalizados) y menciones `<@id>`, `<#id>`, `@rol` y `@!id`.

## Qué se importa y qué no

| Elemento                     | Slack                                                                                                                                              | Discord                                                                                           |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Canales públicos y privados  | Sí, si vienen en el ZIP                                                                                                                            | Canales JSON; privados según `type`                                                               |
| Foros e hilos                | —                                                                                                                                                  | Foros e hilos como canales de texto normales, con aviso                                           |
| Mensajes directos y grupos   | DMs y MPIM si vienen en el ZIP                                                                                                                     | No aplica (solo canales exportados)                                                               |
| Mensajes con autor y fecha   | Sí; fechas inválidas o fuera de 1970–3000 se omiten con aviso                                                                                      | Sí; igual                                                                                         |
| Formato básico               | Negrita, cursiva, código, bloques, citas y enlaces a Markdown de Nexo                                                                              | Markdown estándar, código, negrita, cursiva y enlaces                                             |
| Menciones y enlaces internos | `<@ID>` → `@Nombre`; `<#ID>` → `#canal`; enlaces a mensajes del archivo → `#canal (mensaje)`; el resto de enlaces queda como `texto (url)` legible | `<@ID>` → `@Nombre`, `<#ID>` → `#canal`; roles como `@rol`; emojis personalizados como `:nombre:` |
| Hilos                        | Hilos nativos con respuestas (`thread_ts`); respuestas huérfanas pasan a mensajes principales con aviso                                            | Citas en el texto; sin hilos nativos                                                              |
| Reacciones                   | Emojis comunes convertidos a su emoji; las desconocidas se conservan como texto legible y se avisa                                                 | Emojis Unicode y personalizados como `:nombre:`                                                   |
| Adjuntos e imágenes          | Binarios presentes en el ZIP (máx. 10 MB cada uno)                                                                                                 | Adjuntos relativos presentes en el ZIP (máx. 10 MB cada uno)                                      |
| Usuarios                     | Nombre visible, correo si aparece, cargo y bots                                                                                                    | Nombre, correo si aparece y bots                                                                  |
| Historial muy antiguo        | Se importa con su fecha original                                                                                                                   | Se importa con su fecha original                                                                  |
| Mensajes editados            | Se conserva la fecha de edición si existe                                                                                                          | Se conserva `editedTimestamp`                                                                     |

**No se importa:** tokens, contraseñas, sesiones, integraciones, apps instaladas, bots activos, flujos, webhooks, ajustes del espacio original, canales de voz o vídeo, llamadas, Huddles, Clips, Canvas, listas, fijados, guardados, borradores, notificaciones, programaciones, permisos finos ni historial de auditoría. Los bots quedan como miembros de solo autoría, sin conexión ni acceso. Tampoco se descargan enlaces externos ni imágenes alojadas fuera del ZIP.

### Reglas de conversión y avisos

- **Nombres de canal:** se normalizan a minúsculas, sin tildes ni caracteres raros y con guiones. Si dos canales del mismo espacio chocan, se renombran a `-2`, `-3`… y se avisa.
- **Mensajes largos:** el contenido máximo de Nexo es de 4000 caracteres; los mensajes más largos se recortan y se avisa.
- **Fechas:** se guardan en ISO; las inválidas o fuera de 1970–3000 se omiten con aviso.
- **Reacciones sin usuarios:** si una reacción no trae la lista de usuarios, se atribuye al autor del mensaje y se avisa.
- **Mensajes de sistema:** se omiten y se indica cuántos en los avisos.
- **Errores de archivo:** un adjunto ausente, externo, mayor de 10 MB o que supere el límite global se omite; el mensaje se conserva con su texto y el resumen explica cuántos y por qué (con una muestra de nombres).

## Usuarios importados y acceso

Los usuarios importados se conservan como **miembros del espacio** con su nombre y correo, y la autoría de cada mensaje apunta a su perfil. No se importan contraseñas:

- Los usuarios importados **no pueden iniciar sesión** con contraseña. Su cuenta queda marcada como pendiente de reclamar.
- Si el correo de una persona importada ya pertenece a una cuenta registrada en Nexo, los mensajes se atribuyen a esa cuenta y se la añade como miembro del espacio (no se duplica).
- Para dar acceso a una persona importada, un administrador crea una **invitación** y se la envía. La persona se registra con una contraseña usando **el mismo correo** y el código de invitación: en ese momento reclama el perfil importado (conserva su id, su nombre y la autoría de sus mensajes) y obtiene acceso. Sin invitación válida, registrarse con ese correo devuelve un error que indica que la cuenta está importada.
- Si la exportación no trae el correo de una persona, Nexo genera una dirección local única `<nombre>@slack.importado.local` o `<nombre>@discord.importado.local`. No sirve para recibir correo; puedes verla en **Administrar espacio → Miembros** y usar esa dirección exacta al crear la invitación y al registrarse para reclamar el perfil, o dejar a la persona como miembro de solo autoría.
- En una importación a instalación vacía, la cuenta de propietario que eliges es la única que recibe contraseña desde el principio. Si su correo coincide con una persona de la exportación, conserva el perfil de esa persona; el resto sigue el flujo de invitación.

## Límites y seguridad

Todos los límites son gratuitos y locales; no hay cuotas de servicios externos.

- Subida máxima por importación: **512 MB** en total. En Discord se aceptan hasta **200 archivos JSON** o un único ZIP; en Slack, un único ZIP.
- ZIP estricto: se rechazan archivos corruptos o truncados, ZIP64, ZIP cifrados, enlaces simbólicos, rutas absolutas, rutas con `..`, entradas duplicadas, CRC inválido, más de **100 000 entradas**, más de **128 MB** por entrada JSON descomprimida y más de **1 GB** descomprimido en total (protección frente a bombas).
- Adjuntos: máximo **10 MB por archivo**, **3000 archivos** y **300 MB** acumulados por importación; los que superen los límites se omiten con aviso.
- Se rechazan exportaciones que no sean de Slack o Discord, JSON inválidos, estructuras inesperadas, formularios con campos desconocidos y archivos que no correspondan al formato indicado.
- La escritura se hace en una transacción SQLite después de copiar los adjuntos a `uploads/`; si algo falla o se cancela antes de guardar, se borran los archivos copiados y no queda nada a medias. Una vez iniciada la transacción síncrona, el botón de cancelar deja de tener efecto hasta que termina.
- Cada importación queda registrada en la auditoría del espacio como `workspace.imported`, con el origen y el resumen.

## Pruebas y fixtures

Las pruebas automáticas están en `apps/server/test/source-import.test.ts` y usan exportaciones reales de ejemplo en `apps/server/test/fixtures/source-import/`:

- `slack-export.zip` (y su carpeta `slack/`): canales públicos, privado, DM y grupo DM, usuarios con y sin correo, hilo con respuesta, mensaje editado, reacciones, mensaje de bot, mensaje de 2017, archivo presente y archivo ausente.
- `discord-export.zip`, `discord-general.json`, `discord-foro.json`: canales general y foro, adjunto en `_Files`, respuestas citadas con y sin original, menciones, reacciones, emoji personalizado, bot y mensaje de sistema.

```bash
pnpm --filter @nexo/server exec vitest run test/source-import.test.ts
```

Las pruebas cubren el análisis y la importación completa en instalación vacía y en espacio existente, el reclamo del perfil importado con invitación, el renombrado de canales, los avisos, la cancelación en curso sin dejar datos a medias, los adjuntos que superan 10 MB y el rechazo de ZIP corruptos, rutas maliciosas, bombas y JSON inválidos.

## Problemas frecuentes

- **«Solo se puede importar en una instalación vacía»:** la pantalla de acceso solo permite importar cuando no hay usuarios ni espacios. Si ya hay un espacio, entra como propietario o administrador y usa **Administrar espacio → Importar**.
- **«Archivos omitidos: no está en la subida»:** la exportación no incluía los binarios. En Discord vuelve a exportar con medios y sube el ZIP completo; en Slack añade los binarios en `files/…` o acepta que se importen solo los metadatos.
- **«El ZIP usa ZIP64» o «Una entrada del ZIP es demasiado grande»:** vuelve a generar el ZIP sin ZIP64 y con entradas de menos de 128 MB; algunos compresores lo generan si el archivo es enorme. Puedes dividir la exportación de Discord por canales.
- **«Para importar desde Slack, el archivo debe ser un ZIP»:** Slack solo se importa desde el ZIP de exportación estándar, no desde un JSON suelto.
- **No veo a un usuario importado en el espacio:** en una importación a un espacio existente se añaden como miembros, pero no reciben contraseña ni correo; revisa **Miembros** y crea una invitación.
