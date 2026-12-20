# App de escritorio para Windows (Tauri 2)

La app de escritorio de Nexo 0.2.1 instala Nexo como un programa normal de Windows: al abrirla arranca su propio servidor local si hace falta y muestra la interfaz lista para usar, sin terminal ni pasos manuales. Incluye todo lo que ya trae la web (mensajería, foros, administración, perfiles, emojis, copias, exportar e importar, acceso remoto, notificaciones, llamadas, agentes y automatizaciones).

## Instalador 0.2.1

- **Ruta:** `releases/Nexo_0.2.1_x64-setup.exe` (también queda una copia en `apps/desktop/src-tauri/target/release/bundle/nsis/Nexo_0.2.1_x64-setup.exe`).
- **Publicación:** `releases/` está ignorado por git porque es un binario de unos 28 MB. El instalador se adjunta como archivo de la release de GitHub; al compilar desde el código, `pnpm desktop:build` lo genera en `releases/`.
- **Tamaño:** 29 033 802 bytes (27,69 MiB).
- **SHA-256:** `1df6f27453af2befbaf295bfc4b305779b5b1cd508bb44f56d62b8e25e2712fc`. Se puede comprobar con `sha256sum releases/Nexo_0.2.1_x64-setup.exe` en Git Bash o con `Get-FileHash releases/Nexo_0.2.1_x64-setup.exe -Algorithm SHA256` en PowerShell.
- **Versión:** 0.2.1 en el ejecutable, el instalador, la ventana (`Nexo 0.2.1`), el estado de la barra lateral (`v0.2.1`) y la pantalla de acceso (`Nexo 0.2.1 · escritorio conectado`).
- **Instalación por usuario:** no pide administrador. Instala en `%LOCALAPPDATA%\Nexo`, crea el acceso directo del escritorio y la carpeta **Nexo** del menú Inicio, y registra el desinstalador en **Aplicaciones instaladas** como `Nexo 0.2.1`.
- **Instalador NSIS:** nombre del producto `Nexo`, editor `Nexo`, icono propio, textos en español e inglés y nombre final `Nexo_0.2.1_x64-setup.exe`.
- **Requisitos:** Windows 10 u 11 de 64 bits. Si falta WebView2, el instalador descarga el instalador oficial de Microsoft (hace falta conexión a internet en ese caso; Windows 11 y Edge actualizado ya lo incluyen).

### Instalar

1. Ejecuta `releases/Nexo_0.2.1_x64-setup.exe` con doble clic.
2. Si Windows SmartScreen muestra «Windows protegió su PC», pulsa **Más información** y después **Ejecutar de todas formas**. El instalador no está firmado con un certificado de pago; es el aviso esperado y no indica un problema del archivo.
3. Sigue el asistente (en español o inglés), elige si quieres acceso directo y termina. También se puede instalar en silencio con `Nexo_0.2.1_x64-setup.exe /S`.
4. Abre **Nexo** desde el menú Inicio o el acceso directo. La primera vez crea la carpeta de datos y arranca el servidor local; en unos segundos aparece la pantalla de acceso.
5. Crea una cuenta, crea o usa un espacio y empieza a conversar. No hace falta abrir una terminal ni arrancar nada más.

## Cómo se comporta la app instalada

- **Servidor incluido:** el instalador lleva Node.js 24, el servidor de Nexo con sus dependencias y la web compilada dentro de `resources/`. La app arranca `resources/server/node.exe resources/server/dist/index.js` en `127.0.0.1` y espera a que responda antes de mostrar la interfaz. El servidor escucha en el puerto `4000`; si está ocupado por otro programa, elige un puerto libre y no lo toca.
- **Si Nexo ya está corriendo en el puerto 4000:** la app comprueba `GET /api/health`; si responde `{"name":"Nexo", ...}`, reutiliza ese servidor en lugar de arrancar otro y no lo cierra al salir. Si se define `NEXO_URL`, se conecta a esa dirección (útil para un servidor en otra máquina).
- **Datos estables:** la base, los archivos subidos, las copias y el registro viven en `%LOCALAPPDATA%\NexoData` (`NexoData` está fuera de la carpeta del programa, así que actualizar o desinstalar no borra los datos):
  - `nexo.db` (y sus `-wal`/`-shm`), `uploads/`, `backups/` y `server.log`.
  - Se puede cambiar con la variable de entorno `NEXO_DATA_DIR`.
- **Cierre limpio:** al salir con `Ctrl+Q`, **Nexo → Salir de Nexo** o el menú de la bandeja se detiene el servidor hijo. Cerrar la ventana con la X la oculta en la bandeja del sistema; **Salir** cierra la app y el servidor.
- **Título y estado:** la ventana y la pestaña muestran `Nexo 0.2.1`. En la barra lateral aparece el estado de conexión (`Escritorio conectado`, `reconectando…` o `sin conexión`) con la versión; al pasar el ratón se ven la URL del servidor y la carpeta de datos. **Ayuda → Acerca de Nexo** muestra versión, servidor y carpeta de datos.
- **Enlaces externos:** los enlaces `http://`, `https://` y `mailto:` se abren en el navegador o cliente de correo del sistema, no dentro de la ventana.
- **Descargas:** el ZIP de **Administrar espacio → Copias → Exportar espacio (ZIP)** y los adjuntos se descargan con el diálogo nativo **Guardar como** (abre en Descargas por defecto) y se escriben por bloques; no se pierde nada aunque el archivo sea grande.
- **Subida de archivos:** el botón de adjuntar del compositor abre el selector nativo de archivos de Windows y sube los archivos al servidor local como en la web.
- **Llamadas y notificaciones:** la sala de llamadas, los avisos en el canal y las notificaciones nativas de Windows usan los permisos del sistema. La primera vez que se usa el micrófono, WebView2 pide permiso; al aceptar, la llamada funciona con normalidad. Las notificaciones se activan en el menú del avatar (**Notificaciones del escritorio**) o desde la paleta (`Ctrl+K`).
- **Menú y atajos:** menú nativo **Nexo**, **Editar**, **Ir**, **Ver** y **Ayuda** (con **Buscar actualizaciones**); `Ctrl+K` paleta, `Ctrl+Shift+F` búsqueda, `Ctrl+Q` salir. Instancia única: si se abre dos veces, se enfoca la ventana existente.
- **Actualizaciones:** desde 0.3.0 la app comprueba GitHub Releases al arrancar y cada 4 horas, muestra un diálogo propio con la versión nueva, notas, tamaño y progreso, instala en silencio y se reinicia sola sin tocar `%LOCALAPPDATA%\NexoData`. La comprobación manual está en **Ajustes** y en **Ayuda → Buscar actualizaciones**. Detalle completo en [docs/UPDATES.md](UPDATES.md).

## Actualizar a una versión nueva

Desde la versión 0.3.0, Nexo se actualiza solo con el updater oficial de Tauri 2 y GitHub Releases:

1. Al arrancar (a los pocos segundos de iniciar sesión) y cada 4 horas, Nexo consulta `https://github.com/eSagraAI/nexo/releases/latest/download/latest.json` sin interrumpir si no hay red o no hay versión nueva.
2. Si hay una versión nueva, aparece un diálogo propio de Nexo con la versión, la fecha, el tamaño y las notas de la release, y los botones **Actualizar ahora** y **Más tarde**. **Más tarde** no vuelve a insistir con esa misma versión.
3. **Actualizar ahora** descarga el paquete firmado, muestra el progreso, verifica la firma del updater (independiente de la firma de código de Windows), instala en silencio y vuelve a abrir Nexo. Tus datos en `%LOCALAPPDATA%\NexoData` no se tocan.
4. La comprobación manual está en **Ajustes → Buscar actualizaciones**, en la paleta (`Ctrl+K`) y en **Ayuda → Buscar actualizaciones**. Ahí se ve también la versión instalada.
5. Si algo falla, el diálogo explica el motivo, indica que no se ha cambiado nada y enlaza a la release para descargar el instalador a mano.

El instalador 0.2.1 no incluye el updater: para pasar de 0.2.1 a 0.3.0 hay que instalar `Nexo_0.3.0_x64-setup.exe` una vez a mano. La actualización manual sigue funcionando igual y conserva los datos:

1. Cierra Nexo por completo (**Nexo → Salir de Nexo** o el icono de la bandeja → **Salir**). Comprueba que no queda `nexo-desktop.exe` en el Administrador de tareas.
2. Ejecuta el instalador nuevo, por ejemplo `Nexo_0.3.0_x64-setup.exe`. Se instala sobre la versión anterior en `%LOCALAPPDATA%\Nexo` y actualiza accesos directos y la entrada de **Aplicaciones instaladas**.
3. Abre Nexo: la base y los archivos de `%LOCALAPPDATA%\NexoData` se conservan y se migran solos si la versión nueva trae cambios de esquema. La ventana y **Acerca de** deben mostrar la versión nueva.
4. Antes de actualizar si tienes datos importantes, crea una copia desde **Administrar espacio → Copias → Crear copia ahora** (o copia la carpeta `%LOCALAPPDATA%\NexoData` con la app cerrada).

Si una versión automática sale mala, la forma de revertir (borrador/eliminación de la release, publicar una versión superior o reinstalar a mano el instalador anterior) está en [docs/UPDATES.md](UPDATES.md).

## Desinstalar

1. Cierra Nexo por completo.
2. Abre **Configuración → Aplicaciones → Aplicaciones instaladas**, busca **Nexo** y pulsa **Desinstalar**; o ejecuta `%LOCALAPPDATA%\Nexo\uninstall.exe`. También se puede hacer en silencio con `uninstall.exe /S`.
3. El desinstalador borra el programa, `resources/` dentro de `%LOCALAPPDATA%\Nexo`, los accesos directos del escritorio y del menú Inicio, la entrada del registro de desinstalación (`HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Nexo`) y la clave de la ruta de instalación (`HKCU\Software\Nexo`, incluida la subclave `Nexo` y el idioma). Lo hace también en silencio (`/S`) y aunque se conserven los datos. El gancho NSIS está en `apps/desktop/src-tauri/nsis/hooks.nsh` y se declara con `bundle.windows.nsis.installerHooks` en `tauri.conf.json`.
4. **Tus datos se conservan a propósito** en `%LOCALAPPDATA%\NexoData` por si reinstalas Nexo. Si quieres borrarlos definitivamente, elimina esa carpeta a mano después de desinstalar. El perfil de WebView2 (caché y cookies de la ventana) queda en `%LOCALAPPDATA%\app.nexo.desktop` y también se puede borrar si no vas a reinstalar.

## Compilar desde el código

Requisitos: Node.js 24, pnpm 11, Rust estable para Windows (`x86_64-pc-windows-msvc`), Visual Studio Build Tools 2022 con «Desarrollo para escritorio con C++» y el Windows SDK.

```bash
pnpm install
pnpm desktop:build
```

`pnpm desktop:build` compila la web y el servidor, prepara los recursos (Node, servidor desplegado con dependencias y web compilada) en `apps/desktop/src-tauri/resources/`, ejecuta `tauri build` y copia el instalador a `releases/`. El primer build tarda varios minutos mientras descarga y compila dependencias de Rust; los siguientes son incrementales. Para generar solo el ejecutable sin instalador está `pnpm desktop:app`.

El script `apps/desktop/scripts/prepare-resources.mjs` usa `pnpm --filter @nexo/server deploy --prod --legacy`, elimina tests, mapas y tipos de los recursos y copia `node.exe` con su licencia. `apps/desktop/scripts/copy-installer.mjs` copia el instalador NSIS final a `releases/`.

Para desarrollar la interfaz con recarga en caliente: `pnpm dev` en una terminal y `pnpm desktop:dev` en otra. Si el servidor no está en `http://127.0.0.1:4000`, define `NEXO_URL` antes de lanzar la app.

El icono se regenera desde `apps/desktop/src-tauri/icons/icon.svg` con `pnpm --filter @nexo/desktop icon`.

## Seguridad y SmartScreen

- El instalador **no está firmado** con un certificado de firma de código (los certificados de confianza son de pago). Windows SmartScreen puede mostrar un aviso al ejecutarlo por primera vez. Pulsa **Más información → Ejecutar de todas formas** solo si has descargado el archivo de una fuente fiable. La firma del updater de Tauri es otra cosa: verifica que la actualización viene del proyecto antes de instalarla, pero no elimina el aviso de SmartScreen.
- La descarga directa desde internet puede marcarlo además como «archivo no seguro»; en **Propiedades** del `.exe` aparece **Desbloquear** si Windows lo bloqueó.
- El servidor escucha solo en `127.0.0.1`, salvo que se configure lo contrario, y la app usa los mismos permisos de espacio y canal que la web. Las descargas y enlaces externos pasan por comandos Tauri con lista blanca de URL (`http`, `https`, `mailto`) y lista de comandos permitidos en `capabilities/default.json`.
- Las copias de seguridad locales **no van cifradas** y las llamadas no tienen cifrado propio más allá de DTLS-SRTP de WebRTC; el cifrado en reposo y el cifrado adicional de extremo a extremo quedan para hitos siguientes.

## Prueba realizada en la máquina de desarrollo

### Verificación del instalador 0.2.1 (19 de diciembre de 2026)

El 19 de diciembre de 2026 se recompiló el instalador con el pulido de interfaz mediante `pnpm desktop:build`: `releases/Nexo_0.2.1_x64-setup.exe` (29 033 802 bytes, SHA-256 `1df6f27453af2befbaf295bfc4b305779b5b1cd508bb44f56d62b8e25e2712fc`), idéntico a la copia del bundle NSIS. Se comprobó que el ejecutable lleva `ProductVersion` y `FileVersion` `0.2.1`, que los recursos incluyen la web compilada 0.2.1 y que el servidor de ese build responde `GET /api/health` → `{"name":"Nexo","version":"0.2.1"}`. La interfaz del pulido se recorrió en navegador (escritorio 1280×720 y móvil 390×700); la instalación, el uso y la desinstalación del `.exe` de 0.2.1 quedan como prueba manual recomendada. La verificación funcional completa del instalador (instalación limpia, escritorio, desinstalación) se hizo sobre 0.2.0 y se conserva debajo como referencia.

### Verificación del instalador 0.2.0 (17 de diciembre de 2026)

El 17 de diciembre de 2026 se verificó el artefacto final `releases/Nexo_0.2.0_x64-setup.exe` (28 997 777 bytes, SHA-256 `555573a7899caa97e5a8410acfa2dbc3dea477322bb635e739ef94071b0bf876`) instalándolo en limpio en modo silencioso como usuario (`/S`) y abriendo Nexo desde el acceso directo del menú Inicio (`%APPDATA%\Microsoft\Windows\Start Menu\Programs\Nexo\Nexo.lnk`), no ejecutando el binario a mano:

- Instalación en `%LOCALAPPDATA%\Nexo` con accesos directos en el escritorio y en el menú Inicio; el `.lnk` apunta a `%LOCALAPPDATA%\Nexo\nexo-desktop.exe` y la entrada `Nexo 0.2.0` aparece en **Aplicaciones instaladas**.
- Primer arranque desde el acceso directo: servidor hijo incluido en `127.0.0.1:4000` con `/api/health` → `{"name":"Nexo","version":"0.2.0"}` y datos en `%LOCALAPPDATA%\NexoData` (ningún archivo de datos dentro de la carpeta del programa). El servidor hijo se inicia sin ventana de consola.
- Cuenta nueva, espacio inicial y segundo espacio, mensaje en `#general`, foro creado como canal de tipo foro con tema, etiquetas y respuesta, panel de notificaciones, archivo adjunto subido al compositor y llamada iniciada con permiso de micrófono, aviso de llamada y mensaje `Llamada finalizada` al colgar.
- Adjunto descargado con el diálogo nativo **Guardar como**: abrió en **Descargas**, con el nombre propuesto `adjunto-final.txt`; el archivo guardado tenía el contenido correcto. El ZIP de exportación desde **Copias → Exportar espacio (ZIP)** abrió el mismo diálogo en **Descargas** y el ZIP guardado contenía `export.json` (espacio, canales `general` y `foro-final`, mensaje, tema y adjunto) y el archivo subido.
- Enlace externo `https://example.com` pulsado en un mensaje: se abrió en Brave (ventana `example.com - Brave`) mientras la app seguía en `http://127.0.0.1:4000`; `file:///C:/Windows/win.ini` fue rechazado con `Enlace no permitido.`.
- Notificaciones del escritorio activadas desde el menú del avatar (permiso `granted`, aviso nativo emitido) y panel de notificaciones abierto desde la barra lateral.
- Cierre con el comando de salida de la app (el mismo que usan `Ctrl+Q` y **Nexo → Salir de Nexo**) y comprobación de que el servidor hijo se detiene y el puerto 4000 queda libre; al reabrir desde el acceso directo, la sesión seguía activa y los espacios, mensajes, foro con su respuesta (1 respuesta), adjunto y llamada seguían ahí.
- Servidor Nexo externo ya escuchando en el puerto 4000 con los mismos datos: la app lo reutilizó (`managedServer: false`), no arrancó otro `node.exe` y no lo cerró al salir. Con el puerto 4000 ocupado por otro servicio, la app arrancó su servidor en un puerto libre (64464 en la prueba final), funcionó con normalidad y no tocó el otro servicio; al cerrar la app se detuvo solo su servidor hijo.
- Desinstalación con `uninstall.exe /S`: desaparecieron `%LOCALAPPDATA%\Nexo`, los accesos directos del escritorio y del menú Inicio, la entrada `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Nexo` y la clave `HKCU\Software\Nexo` (incluida la subclave `Nexo`); `%LOCALAPPDATA%\NexoData` se conservó a propósito. Solo quedó la entrada ajena `Nexora 0.1.0`.
- Fallo del empaquetado encontrado y corregido en esta verificación: el desinstalador silencioso `/S` dejaba `HKCU\Software\Nexo\Nexo` con la ruta de instalación cuando no se marcaba borrar datos. Se añadió el gancho NSIS `NSIS_HOOK_POSTUNINSTALL` en `apps/desktop/src-tauri/nsis/hooks.nsh` (`installerHooks` en `tauri.conf.json`) que borra siempre esa clave y el valor de idioma, y se volvió a compilar y verificar el artefacto final.
- Los datos de prueba, los archivos descargados en **Descargas** y el perfil de WebView2 de la prueba se borraron al terminar; se restauró el perfil de WebView2 previo a las pruebas.

## Próximos hitos

Quedan expresamente para hitos siguientes:

- **Firma de código de Windows** (Authenticode): el instalador y el ejecutable siguen sin certificado de pago y SmartScreen avisa; la firma del updater no quita ese aviso.
- **Cifrado** de datos en reposo y de copias de seguridad, y cifrado adicional de extremo a extremo si se añade.
- **Agentes en llamadas** (participación de agentes en audio/vídeo) y mejoras de llamadas grandes con un SFU como LiveKit.
- Instaladores firmados para macOS y Linux, y app móvil con Expo.
