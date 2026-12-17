# Copias de seguridad, restauración, exportación e importación

Nexo guarda todo en un solo lugar: una base SQLite (`nexo.db`) y los archivos subidos (`uploads/`: adjuntos, avatares, emojis e iconos del espacio). Este documento explica cómo proteger esos datos, cómo restaurarlos y cómo sacar un espacio en un ZIP portable.

Hay dos mecanismos distintos y complementarios:

|                  | Copia de seguridad                                                                                                   | Exportación del espacio                                                                                                                                                 |
| ---------------- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Qué incluye      | **Toda la instalación**: todos los espacios, cuentas, sesiones, invitaciones, auditoría, automatizaciones y archivos | **Un espacio**: canales, mensajes, hilos, foros, notas, listas, miembros, reacciones, fijados, guardados, emojis, agentes y archivos, más un `export.json` reimportable |
| Cómo se crea     | Automática (programador) o manual (panel **Copias**); también se guarda una copia previa antes de restaurar          | Botón **Exportar espacio (ZIP)** en el panel, solo para el propietario                                                                                                  |
| Para qué sirve   | Recuperar la instalación completa si algo falla                                                                      | Mover un espacio a otra instalación vacía o conservar una copia legible de su contenido                                                                                 |
| Secretos         | Incluye la base completa (hashes de contraseña, tokens de sesión y de agentes). Trátala como material sensible       | **No incluye** contraseñas, hashes, tokens, sesiones, invitaciones ni secretos                                                                                          |
| Cómo se restaura | `pnpm backup:restore <carpeta>` con el servidor detenido                                                             | Importación desde la pantalla de acceso en una instalación vacía                                                                                                        |

## 1. Copias de seguridad

### Dónde se guardan

- Carpeta por defecto: `data/backups/` (dentro de `NEXO_DATA_DIR`, que por defecto es `./data`).
- Se cambia con `NEXO_BACKUP_DIR`. No puede estar dentro de `data/uploads` (ni ser la misma carpeta), para no copiarse a sí misma.
- Cada copia es una carpeta con nombre `backup-AAAAMMDDHHMMSSmmm-manual` o `backup-…-automatic` (fecha y hora UTC con milisegundos):
  - `nexo.db`: instantánea consistente de SQLite tomada con la API de copia en línea de `node:sqlite`, con el servidor en marcha y sin pararlo.
  - `uploads/`: adjuntos (`uploads/<clave>`), avatares (`uploads/avatars/`), emojis (`uploads/emojis/`) e iconos de espacio (`uploads/workspace-icons/`).
  - `manifest.json`: formato `nexo-backup`, versión `1`, tipo (`manual`, `automatic` o `pre-restore`), fecha, tamaño y número de archivos.
- Las copias `pre-restore-*` las crea la restauración antes de tocar nada. No cuentan para la retención y no se borran solas.

### Cada cuánto y cuántas se guardan

Se configuran en `.env` o en variables de entorno y se aplican al arrancar el servidor:

| Variable                     | Por defecto               | Qué hace                                                                                                             |
| ---------------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `NEXO_BACKUP_DIR`            | `<NEXO_DATA_DIR>/backups` | Carpeta de copias. Ruta absoluta o relativa al directorio desde el que arrancas                                      |
| `NEXO_BACKUP_INTERVAL_HOURS` | `24`                      | Horas entre copias automáticas. `0` desactiva las automáticas. Valores no válidos vuelven a 24; máximo 8760 (un año) |
| `NEXO_BACKUP_KEEP`           | `7`                       | Cuántas copias manuales y automáticas se conservan (1–365). Valores no válidos vuelven a 7                           |

El programador comprueba cada 60 segundos. Si nunca se ha intentado una copia automática, lanza la primera en el primer chequeo tras arrancar; después repite cuando pasa el intervalo desde el último intento automático. Si una copia falla, el error queda registrado y se reintenta en el siguiente intervalo. La limpieza de retención se ejecuta después de cada copia correcta y conserva las más recientes; las `pre-restore-*` quedan fuera.

La tabla `backup_runs` guarda el historial de ejecuciones (fecha, tipo, estado, tamaño, duración, error y quién la lanzó); el panel muestra las últimas 20, además de la última copia y la configuración activa.

### Copia manual desde el panel

1. Abre **Administrar espacio → Copias** (solo `owner` o `admin`).
2. Pulsa **Crear copia ahora**. La copia se hace en caliente; el botón se desactiva mientras dura y no se pueden solapar dos copias.
3. Verás el estado en **Última copia** (fecha, tamaño, resultado y error si lo hubo), en el historial y en **Auditoría** (`backup.created` o `backup.failed`).
4. La API equivalente es `POST /api/workspaces/:id/admin/backups`; el estado se consulta con `GET /api/workspaces/:id/admin/backups` (solo administradores).

Si la carpeta de copias no se puede escribir o está dentro de `uploads`, la copia falla de forma controlada, se muestra el error y queda auditada.

### Restaurar una copia con `pnpm backup:restore`

El comando usa las mismas variables que el servidor (`NEXO_DATA_DIR`, `NEXO_BACKUP_DIR` y `.env`). **Detén el servidor antes de restaurar** (`Ctrl+C` o cierra el proceso): el script avisa, pero no puede impedir que otro proceso esté usando la base.

```bash
# Sin argumentos: muestra la ayuda y las copias disponibles
pnpm backup:restore

# Restaura una copia concreta (pide confirmación escribiendo RESTAURAR)
pnpm backup:restore data/backups/backup-20261217100000123-manual

# Para scripts o automatizaciones, sin pregunta interactiva
pnpm backup:restore data/backups/backup-20261217100000123-manual --yes
```

Pasos que hace el script, en este orden:

1. **Valida la copia antes de tocar nada**: existe la carpeta, `manifest.json` es válido (`format: nexo-backup`, versión 1, `dbFile: nexo.db`, `uploadsDir: uploads`, tipo y fecha válidos), `uploads/` es una carpeta normal sin enlaces simbólicos, y `nexo.db` abre como SQLite con `PRAGMA integrity_check = ok`, versión de esquema compatible (1–11) y tablas obligatorias.
2. Muestra un resumen (fecha, tipo, usuarios, espacios, canales, mensajes, archivos y tamaño) y advierte de que reemplazará la base y los archivos actuales.
3. Pide confirmación escribiendo exactamente `RESTAURAR`. Cualquier otra respuesta o cerrar la entrada cancela sin cambiar nada. `--yes` salta este paso.
4. Guarda una **copia previa** de la base actual y de `uploads/` en `pre-restore-AAAAMMDDHHMMSSmmm` dentro de `NEXO_BACKUP_DIR`, con su propio `manifest.json`.
5. Copia la base y los archivos restaurados a una carpeta temporal, vuelve a validar la base copiada y sustituye `nexo.db`, sus `-wal`/`-shm` y `uploads/` de forma atómica por lotes, con vuelta atrás si algo falla.
6. Termina con `✔ Copia restaurada. Nexo está listo para arrancar con «pnpm start».`

Después arranca con `pnpm start`. Si la restauración falla a mitad, se intenta dejar la base y los archivos anteriores como estaban; la copia previa queda en `pre-restore-*` por si necesitas recuperarla con el mismo comando.

Si restauras en otra máquina u otra carpeta, copia allí la carpeta de la copia completa, arranca con el `NEXO_DATA_DIR` correcto y ejecuta el comando con esa ruta. Las copias con contraseñas y tokens son sensibles: guárdalas con permisos restringidos y no las subas a repositorios ni servicios públicos.

## 2. Exportar el espacio

Solo el **propietario** (`owner`) ve y puede usar **Exportar espacio (ZIP)** en **Administrar espacio → Copias** (API: `GET /api/workspaces/:id/export`, `403` para administradores o miembros, `401` sin sesión). El archivo se llama `nexo-<slug>-AAAAMMDD.zip` y se genera **en streaming**, sin cargar todos los archivos ni todos los mensajes en memoria: el ZIP usa el método almacenar (sin compresión) y se construye entrada a entrada.

Contenido del ZIP:

- `export.json` con `format: "nexo-workspace-export"`, `version: 1`, fecha de exportación, el espacio (nombre, descripción, color, política, icono) y las tablas del espacio: usuarios (perfil público + correo), miembros y roles, agentes (sin tokens), reglas de aprobación, canales, miembros de canal, favoritos, mensajes e hilos, reacciones, adjuntos, fijados, guardados, emojis personalizados, temas y respuestas de foro (con etiquetas, estado, solución y citas), notas y su historial de versiones, listas, columnas, filas, celdas y comentarios.
- Archivos binarios en `uploads/` (adjuntos), `uploads/avatars/`, `uploads/emojis/` y `uploads/workspace-icons/`, exactamente los referenciados por `export.json`.

**No incluye secretos ni datos de seguridad:** no hay contraseñas ni hashes de contraseña, tokens de sesión o de agentes, sesiones, invitaciones ni códigos de invitación, notificaciones, auditoría, automatizaciones, mensajes programados ni recordatorios. Los agentes conservan su perfil y configuración, pero no su token.

El límite de un adjunto exportado es el mismo de siempre (10 MB por archivo, hasta 5 por mensaje). La exportación no bloquea el servidor porque la respuesta se transmite mientras se genera; cada archivo se lee con un flujo de disco. En el historial de auditoría queda `workspace.exported`.

## 3. Importar una exportación propia

La importación sirve para **recuperar un espacio exportado en una instalación vacía** (0 usuarios y 0 espacios). Si ya hay cuentas o espacios, el servidor responde `409` y no toca nada. La pantalla de acceso muestra el enlace **«¿Tienes una copia? Importa un espacio desde un ZIP»** solo cuando la instalación está vacía y no hay una invitación abierta. La API es `GET /api/import/available` y `POST /api/import` (formulario `multipart/form-data` con `name`, `email`, `password` y el archivo `file`).

1. En una instalación vacía (por ejemplo, con un `NEXO_DATA_DIR` nuevo), abre la pantalla de acceso y elige importar un espacio.
2. Escribe tu nombre, correo y una contraseña nueva (mínimo 8 caracteres), y elige el ZIP exportado por Nexo.
3. Al terminar entras directamente en el espacio restaurado. Se crea una **invitación general nueva** y se reconstruye el índice de búsqueda FTS5.

Sobre las cuentas:

- Si el correo que escribes coincide con el del propietario original (no un agente), se **recupera su perfil** (mismo id, nombre, avatar, mensajes y autoría) y se le asigna la contraseña nueva que escribas. La contraseña anterior no sirve.
- Si el correo no coincide con ningún miembro, se crea una cuenta nueva de propietario y se conserva el propietario original como miembro; el espacio queda con dos propietarios.
- El resto de miembros humanos conserva su perfil, su rol y su autoría, pero **no puede iniciar sesión**: su contraseña queda inutilizable porque las contraseñas no viajan en el ZIP. Los agentes reciben un token nuevo que no se muestra; si quieres reconectar un agente, gira su token desde el panel.
- El correo de un agente no se puede usar para reclamar la cuenta de propietario.

### Validación estricta del ZIP

Antes de escribir ningún archivo o fila, el servidor:

- Abre el ZIP con el lector propio (`apps/server/src/zip.ts`): exige un único disco, sin cifrado, sin ZIP64, sin enlaces simbólicos, sin nombres duplicados, sin compresión distinta de almacenar o deflate y con CRC32 correcto en cada entrada.
- Rechaza rutas vacías, absolutas, con `\`, con `.`/`..` o segmentos vacíos (sin escapes de directorio). Solo admite `export.json` y rutas `uploads/...` con claves seguras (`uploads/<clave>`, `uploads/avatars/...`, `uploads/emojis/...`, `uploads/workspace-icons/...`).
- Comprueba el formato (`nexo-workspace-export`), la versión (`1`), el esquema estricto de `export.json` (sin campos desconocidos, con tipos y longitudes válidos) y la coherencia de todas las referencias: usuarios, miembros, canales, hilos sin ciclos, reacciones, adjuntos, archivos declarados, fijados, guardados, emojis, temas y respuestas, notas y versiones, listas, filas, celdas y comentarios.
- Exige que los archivos del ZIP sean exactamente los declarados en `export.json` (sin extras ni ausencias), con tamaños coherentes y dentro de los límites.
- Extrae a una carpeta temporal y mueve los archivos a `uploads/` con creación exclusiva; si algo falla, borra lo creado y no modifica la base. La inserción en SQLite va en una transacción.

Límites de importación: ZIP de hasta **512 MB**, `export.json` de hasta **128 MB**, hasta **1 GiB** descomprimido, 100 000 entradas, adjuntos de 10 MB, avatares de 2 MB, emojis de 128 KB e iconos de espacio de 1 MB. Si el ZIP o cualquier dato no cumple, la respuesta es `400` con un mensaje claro que empieza por «La copia no es válida: …» (código `INVALID_EXPORT`), o `409` si la instalación no está vacía o ya hay una importación en curso.

La importación queda registrada en la auditoría del espacio como `workspace.imported`.

## 4. Qué no se incluye por seguridad

| Dato                                                                               | Copia de seguridad (instalación) | Exportación ZIP del espacio              |
| ---------------------------------------------------------------------------------- | -------------------------------- | ---------------------------------------- |
| Contraseñas y sus hashes (`scrypt$…`)                                              | Sí (base completa)               | **No**                                   |
| Tokens de sesión y cookies                                                         | Sí (base completa)               | **No**                                   |
| Tokens de agentes (`token_hash`)                                                   | Sí (base completa)               | **No**                                   |
| Invitaciones y códigos                                                             | Sí (base completa)               | **No** (se genera uno nuevo al importar) |
| Sesiones, notificaciones, auditoría, automatizaciones, programados y recordatorios | Sí (base completa)               | **No**                                   |
| Archivos subidos                                                                   | Sí                               | Sí, solo los del espacio                 |

Las copias de seguridad contienen secretos porque son la foto completa de la base; por eso viven en tu disco y conviene proteger la carpeta. Los ZIP exportados están pensados para compartirse o moverse entre instalaciones sin filtrar credenciales.

## 5. Limitaciones actuales

- Las copias viven en disco local (o en la carpeta que montes); Nexo no las sube a la nube ni las cifra por sí mismo. Si quieres cifrado en reposo o copia externa, usa el cifrado de disco y una herramienta de sincronización o `rsync`/restic sobre `NEXO_BACKUP_DIR`.
- La restauración exige detener el servidor y no comprueba si hay otro proceso usando la base; el script avisa y valida antes de tocar nada.
- La importación solo acepta exportaciones propias (`nexo-workspace-export`, versión 1) en una instalación vacía. El importador de Slack y otros formatos van en un hito posterior.
- El resto de miembros importados no puede iniciar sesión mientras no exista un flujo de recuperación o asignación de contraseña; sus perfiles y mensajes sí quedan restaurados.
- Los archivos de nota que sean enlaces URL no se descargan; solo se incluyen los archivos subidos a Nexo (adjuntos, avatares, emojis e iconos).

## 6. Cómo probarlo

Pruebas automáticas (incluyen copia real, restauración con el CLI, exportación, importación y rechazo de ZIP corruptos o maliciosos):

```bash
pnpm --filter @nexo/server exec vitest run test/backup.test.ts test/export-import.test.ts
pnpm check
```

Prueba manual rápida:

1. `pnpm build && pnpm start` y crea una cuenta con un canal, un mensaje con adjunto, un tema de foro, una nota y una lista.
2. **Administrar espacio → Copias → Crear copia ahora**: comprueba la fecha, el tamaño y el resultado; abre `data/backups/backup-…/manifest.json` y verifica que existen `nexo.db` y `uploads/`.
3. **Exportar espacio (ZIP)**: descarga el ZIP, ábrelo y comprueba que contiene `export.json` y `uploads/…`; busca `scrypt$`, `token_hash` o `invite_code` y no deben aparecer.
4. Detén el servidor y ejecuta `pnpm backup:restore data/backups/<carpeta-de-la-copia>`. Escribe `RESTAURAR`. Arranca con `pnpm start` y verifica que vuelven el canal, el mensaje, el adjunto, el tema y la lista; verás una carpeta `pre-restore-*` nueva.
5. Para probar la importación, arranca otra vez con una carpeta vacía (`NEXO_DATA_DIR=data-import-test PORT=4013 pnpm start`), pulsa **«¿Tienes una copia? Importa un espacio desde un ZIP»**, sube el ZIP y usa el mismo correo del propietario con una contraseña nueva. Comprueba canales, mensajes, foro, notas, listas y archivos.
6. Prueba de rechazo: intenta importar un archivo que no sea ZIP o un ZIP manipulado (por ejemplo, cambiando `"version": 1` por `2` dentro de `export.json`); debe mostrarse un aviso claro y la instalación debe seguir vacía.
