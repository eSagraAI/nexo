# Actualizaciones automáticas (Tauri 2 + GitHub Releases)

Nexo para Windows usa el plugin oficial `tauri-plugin-updater` de Tauri 2 y GitHub Releases como servidor de actualizaciones. No hay servicios de pago ni servidor propio: la app consulta un único manifiesto estático:

```text
https://github.com/eSagraAI/nexo/releases/latest/download/latest.json
```

Cada actualización se firma con una clave propia del updater de Tauri. Esa firma es independiente de la firma de código de Windows: el instalador sigue sin certificado Authenticode y SmartScreen puede avisar igual que antes. La firma del updater sirve para que Nexo rechace cualquier archivo que no haya sido firmado por el proyecto.

## Cómo funciona en la app

- **Comprobación silenciosa:** al iniciar sesión tras arrancar la app (unos 5 segundos después), y cada 4 horas mientras está abierta, consulta `latest.json`. Si no hay versión nueva, no muestra nada. Si falla la red, tampoco interrumpe: la próxima comprobación lo vuelve a intentar.
- **Diálogo propio de Nexo:** si hay una versión nueva, aparece un modal de la interfaz (no el diálogo del sistema) con la versión nueva, la actual, la fecha, el tamaño, las notas de la release y los botones **Actualizar ahora** y **Más tarde**.
- **«Más tarde»:** cierra el aviso y recuerda esa versión en `localStorage` (`nexo.update.dismissed`). Las comprobaciones automáticas no vuelven a insistir con la misma versión; cuando salga otra más nueva, sí avisan. Una comprobación manual siempre muestra el resultado.
- **Instalación con progreso:** **Actualizar ahora** descarga el paquete firmado, muestra el progreso de descarga, verifica la firma y lanza el instalador NSIS en modo silencioso (`installMode: "quiet"`). Después instala y vuelve a abrir Nexo sola. En Windows el plugin cierra la app antes de ejecutar el instalador; el gancho `on_before_exit` detiene antes el servidor local incluido para que no quede bloqueando archivos.
- **Reinicio limpio:** el instalador NSIS se ejecuta con `/UPDATE /R` y reinicia Nexo al terminar. El servidor local se vuelve a arrancar con la versión nueva.
- **Datos a salvo:** la actualización sustituye solo los archivos de programa de `%LOCALAPPDATA%\Nexo`. No toca `%LOCALAPPDATA%\NexoData` (base SQLite, `uploads/`, copias y `server.log`). Las migraciones de esquema se aplican solas al abrir la versión nueva.
- **Errores legibles:** si falla la red, la descarga, la firma o la instalación, el modal muestra un mensaje claro, indica que no se ha tocado nada y ofrece un enlace a la release en GitHub para descargar el instalador a mano.
- **Comprobación manual:** en **Ajustes** (menú del avatar → **Ajustes**, o `Ctrl/Cmd+K` → **Abrir ajustes**) aparece la versión instalada y el botón **Buscar actualizaciones**. También está en el menú nativo **Ayuda → Buscar actualizaciones** y en la paleta de comandos (`Ctrl/Cmd+K` → **Buscar actualizaciones**). En el navegador web la sección de actualizaciones explica que solo están disponibles en la app de escritorio.

> **Primera vez:** el instalador 0.2.1 no incluye el updater. Quien tenga 0.3.0 recibe la 0.4.0 por el updater; quien tenga 0.2.1 o anterior debe instalar la 0.4.0 una vez a mano. A partir de 0.3.0 las versiones siguientes se actualizan solas.

## Claves del updater

Se necesitan dos claves minisign que genera la CLI de Tauri:

- **Pública:** va dentro de `apps/desktop/src-tauri/tauri.conf.json`, en `plugins.updater.pubkey`. Se puede compartir y versionar.
- **Privada:** firma los artefactos al compilar. **Nunca se guarda en el repositorio, ni en capturas, ni en mensajes, ni en variables de entorno de CI en claro.** Vive fuera del repo, por ejemplo en `%USERPROFILE%\.tauri\nexo-updater.key`, con copia de seguridad en un gestor de contraseñas o almacenamiento cifrado.

### Generar las claves (una sola vez)

```powershell
pnpm --filter @nexo/desktop exec tauri signer generate -w "$env:USERPROFILE\.tauri\nexo-updater.key"
```

Sin `-w`, la CLI las deja en `~/.tauri/`. Pide una contraseña opcional; si se define, hay que exportarla también al compilar en `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Guarda el archivo `.key` y su `.key.pub` en un lugar seguro. Si se pierde la clave privada no se podrán firmar actualizaciones que acepten las apps ya instaladas.

La clave pública generada se pega tal cual (contenido del `.key.pub`, una sola línea) en `plugins.updater.pubkey`. La configuración actual ya tiene la clave pública del proyecto; **no cambies la clave privada por otra sin actualizar antes la pública con una release firmada con la clave anterior**.

### Rotar una clave (si alguna vez hace falta)

1. Genera la pareja nueva y guarda la privada fuera del repo.
2. Publica una versión intermedia firmada con la clave **antigua** que incluya la clave pública **nueva** en `tauri.conf.json`.
3. A partir de esa versión, firma las siguientes con la clave nueva. Las apps que aún no hayan pasado por la versión intermedia no aceptarán las firmadas con la clave nueva.

## Compilar y publicar una release

El script `scripts/release.mjs` (`pnpm release`) hace el flujo completo. Antes de usarlo, la versión debe estar subida a mano en todos los sitios (lo normal es preparar una PR de versión en `dev`, fusionarla en `main` y actualizar `main` en local). `pnpm release` no cambia estos archivos: valida las versiones que se indican abajo, salvo `Cargo.lock`, que se gestiona como se explica:

- `package.json` raíz y `package.json` de `apps/server`, `apps/web`, `apps/desktop`, `apps/demo-agent`, `packages/shared` y `packages/acp`.
- `NEXO_VERSION` en `packages/shared/src/index.ts` y `AGENT_VERSION` en `apps/demo-agent/src/index.ts`.
- `version` en `apps/desktop/src-tauri/Cargo.toml` y `apps/desktop/src-tauri/tauri.conf.json` (también el título de la ventana si se quiere coherente antes del primer arranque). El script valida las dos.
- `version` del paquete `nexo-desktop` en `apps/desktop/src-tauri/Cargo.lock` (bloque `nexo-desktop`). Se sube a mano en la misma PR de versión. El script no modifica ni valida `Cargo.lock`: la versión de la app sale de `Cargo.toml`, y al compilar Cargo actualiza el lock si no coincide.
- Notas de la release en `docs/releases/<versión>.md` (por ejemplo `docs/releases/0.4.0.md`). El script falla si falta o es demasiado corta.

Entorno necesario: Node.js 24, pnpm 11, Rust con el target `x86_64-pc-windows-msvc`, Visual Studio Build Tools 2022 con «Desarrollo para escritorio con C++», Windows SDK, `gh` autenticado (`gh auth status`) y la clave privada del updater.

```powershell
# 1. Clave privada fuera del repo (ruta o contenido; nunca la subas a git)
$env:TAURI_SIGNING_PRIVATE_KEY = "$env:USERPROFILE\.tauri\nexo-updater.key"
# Si la clave tiene contraseña:
# $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = "..."

# 2. Simulación: valida versiones, notas, endpoint y clave sin compilar ni publicar
pnpm release:dry

# 3. Compila, firma, genera latest.json y publica en GitHub Releases
pnpm release
```

Si `TAURI_SIGNING_PRIVATE_KEY` no está definida, el script usa `%USERPROFILE%\.tauri\nexo-updater.key` si existe. El script exige un árbol de git limpio y que la release no exista ya. Avisa si no estás en `main`, pero no lo impide.

### Qué hace `pnpm release`

1. Comprueba que coinciden las versiones de los siete `package.json`, `tauri.conf.json`, `Cargo.toml`, `NEXO_VERSION` y `AGENT_VERSION`, que el endpoint es el correcto, que existen las notas y que hay clave de firma. No revisa `Cargo.lock`: esa entrada se mantiene a mano en la PR de versión.
2. Ejecuta `pnpm desktop:build` con `TAURI_SIGNING_PRIVATE_KEY`. Eso compila la web, el servidor, los recursos incrustados y Tauri con `createUpdaterArtifacts: true`.
3. Copia a `releases/` el instalador y los artefactos firmados que genera Tauri (`copy-installer.mjs`).
4. Genera `releases/latest.json` con la firma, la URL de descarga, el tamaño y las notas.
5. Crea un borrador de release con `gh release create v<versión> --draft`, sube todos los archivos y lo publica con `gh release edit v<versión> --draft=false --latest`. Publicar primero como borrador evita que `releases/latest` apunte a una release incompleta.

Si la subida falla a medias, borra el borrador en GitHub y reintenta con `pnpm release --skip-build` (reutiliza los artefactos ya compilados en `releases/`).

### Archivos que sube la release

Con `createUpdaterArtifacts: true`, Tauri puede generar la firma junto al propio instalador (`Nexo_<versión>_x64-setup.exe.sig`) o un ZIP del instalador (`Nexo_<versión>_x64-setup.nsis.zip` y su `.sig`), según la versión de la CLI. El script admite las dos formas y sube:

- `Nexo_<versión>_x64-setup.exe` — instalador NSIS normal, por si alguien descarga desde GitHub.
- El paquete que firma el updater: `Nexo_<versión>_x64-setup.exe` si existe su `.sig`, o `Nexo_<versión>_x64-setup.nsis.zip` si Tauri generó el ZIP.
- El archivo de firma correspondiente (`.exe.sig` o `.nsis.zip.sig`). Su contenido es la firma que verifica Nexo; no es una URL.
- `latest.json` — manifiesto estático que consulta el updater.

`latest.json` tiene esta forma:

```json
{
  "version": "0.4.0",
  "notes": "Notas de la release en Markdown…",
  "pub_date": "2026-12-27T12:00:00.000Z",
  "platforms": {
    "windows-x86_64": {
      "signature": "contenido del archivo .sig…",
      "url": "https://github.com/eSagraAI/nexo/releases/download/v0.4.0/Nexo_0.4.0_x64-setup.exe",
      "size": 29000000
    }
  }
}
```

`size` es un campo extra que usa Nexo para mostrar el tamaño antes de descargar; Tauri lo ignora y el resto del formato es el estándar de un manifiesto estático (`version`, `notes`, `pub_date`, `platforms`). El `url` debe ser la URL pública del archivo subido: si se sube el `.nsis.zip`, apunta a ese ZIP y a su `.sig`.

### Release 0.3.0 (primera con autoupdate)

1. Prepara en `dev` la subida de versión a `0.3.0` y `docs/releases/0.3.0.md`; pasa `pnpm check` y fusiona la PR en `main`.
2. En `main` actualizada y limpia, define `TAURI_SIGNING_PRIVATE_KEY` (y su contraseña si tiene) y ejecuta `pnpm release:dry` y después `pnpm release`.
3. Comprueba en GitHub que la release `v0.3.0` está publicada (no en borrador), que `latest.json` se descarga desde `https://github.com/eSagraAI/nexo/releases/latest/download/latest.json` y que incluye la firma correcta.
4. Instala `Nexo_0.3.0_x64-setup.exe` una vez en un equipo con 0.2.1 (0.2.1 no tiene updater). A partir de ahí prueba una versión posterior para validar el aviso, la descarga, el reinicio y que `%LOCALAPPDATA%\NexoData` sigue intacto.

## Revertir una versión mala

El updater solo instala versiones **mayores** que la actual. Por eso no se «despublica» una versión para rebajar a quien ya la tenga: se corrige hacia delante o se interviene la release cuanto antes.

1. **Antes de que nadie actualice:** pasa la release mala a borrador o elimínala en GitHub. `releases/latest` deja de apuntar a ella y vuelve a la anterior; quien no haya actualizado ya no la verá. Si ya se publicó `latest.json` en la mala, borra también la release o vuelve a publicar una release anterior como «latest» solo si su `latest.json` sigue disponible (no reutilices el mismo número de versión).
2. **Si ya hay personas actualizadas:** publica cuanto antes una versión superior (por ejemplo `0.3.1`) con la corrección. Las apps en `0.3.0` la aceptarán como actualización normal. Nunca reutilices el número `0.3.0` para otro contenido firmado.
3. **Si la versión mala rompe la app o el esquema:** quienes ya actualizaron pueden volver a instalar a mano el instalador anterior desde la página de Releases (los archivos `.exe` de versiones anteriores siguen en sus releases). Antes de rebajar, restaura una copia de `%LOCALAPPDATA%\NexoData` hecha con la versión anterior si la migración de esquema no es compatible hacia atrás; el instalador por sí solo no revierte la base.
4. **Si el problema es la firma o el manifiesto:** corrige `latest.json` en una release nueva (no edites la firma de un paquete ya publicado). Comprueba que `version` y el archivo firmado coinciden y que el `url` apunta al archivo correcto.

No borres la clave privada ni la pública al revertir: las versiones ya instaladas necesitan la misma clave para aceptar la corrección.

## Pruebas y verificación

- `apps/web/src/lib/updates.test.ts` cubre el formato de tamaño y fechas, la limpieza de notas Markdown, la URL de release, el porcentaje de progreso, la versión pospuesta, el manejo de errores del puente, las transiciones de estado (comprobando, disponible, descarga, instalación, error y al día) y el render del diálogo y de la sección de ajustes.
- `pnpm check` ejecuta lint, tipos, pruebas, build, presupuesto del bundle, contraste, rendimiento y agentes.
- `pnpm release:dry` valida el flujo de publicación sin compilar ni tocar GitHub.
- En la máquina de desarrollo se comprobó `cargo check` de la app Tauri con el plugin updater. La compilación completa del instalador 0.4.0 y la prueba de una actualización real entre dos versiones quedan para el momento de publicar la release.
