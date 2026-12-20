# Vistas previas de archivos

Nexo abre los adjuntos en un visor propio dentro de la app. No hace falta descargarlos ni salir de la conversación para verlos.

## Qué se puede ver

| Tipo                                   | Vista previa              | Controles                                                                   |
| -------------------------------------- | ------------------------- | --------------------------------------------------------------------------- |
| Imágenes (PNG, JPEG, GIF, WebP, AVIF)  | Imagen ajustada al panel  | Acercar, alejar, **Ajustar** y descargar                                    |
| PDF                                    | Visor de PDF integrado    | Página anterior/siguiente, zoom, teclado, descargar y abrir en pestaña      |
| Vídeo (MP4, WebM, OGG)                 | Reproductor nativo        | Reproducir, pausa, tiempo, volumen, pantalla completa y velocidad (0,5x–2x) |
| Audio (MP3, M4A, OGG, WAV, WebM, FLAC) | Tarjeta de audio          | Reproducir, pausa, tiempo, volumen y velocidad (0,5x–2x)                    |
| Texto, Markdown y JSON                 | Texto con desplazamiento  | Seleccionar y copiar, descargar y abrir en pestaña                          |
| CSV                                    | Tabla con encabezado fijo | Desplazamiento horizontal y vertical, descargar                             |

Los tipos no soportados (ZIP, Office, SVG, HTML, etc.) muestran un aviso claro con botones para descargar o abrir en una pestaña. Los archivos de texto, Markdown y CSV de más de **256 KB** también muestran un aviso: se pueden descargar, pero no se cargan en el visor.

## Cómo se usa

- Pulsa un adjunto en el chat para abrir el visor. En imágenes y PDF, la tarjeta del mensaje muestra una miniatura que solo se carga cuando entra en pantalla.
- El foco queda atrapado dentro del visor, `Esc` lo cierra y al cerrarlo vuelve al adjunto que lo abrió.
- El botón **Descargar** guarda el archivo; **Abrir en pestaña** lo muestra en una pestaña nueva (en la app de escritorio, las descargas usan el diálogo nativo).
- En PDF: `←`/`PageUp` y `→`/`PageDown` cambian de página, `Inicio`/`Fin` van a la primera o última, `+`/`-` ajustan el zoom y `0` lo restablece. Los mismos controles están en la barra superior.
- En imágenes: los botones `−` y `+` cambian el zoom y **Ajustar** vuelve al tamaño de la ventana.
- En CSV, la vista previa muestra como máximo las primeras 500 filas y 50 columnas; si se recorta, aparece un aviso y se ofrece la descarga.

## Permisos y seguridad

El visor usa el mismo endpoint que las descargas (`GET /api/files/:id/content`). El servidor comprueba la sesión y la pertenencia al canal antes de servir cualquier byte, también en las peticiones con `Range`; un archivo adjunto a un mensaje solo es accesible para miembros del canal, y uno aún no adjuntado solo para quien lo subió.

- Audio y vídeo admiten rangos HTTP (`206 Partial Content`, `Accept-Ranges`, `Content-Range` y `416` si el rango no es válido) para reproducir y avanzar sin descargar todo el archivo.
- Solo se sirven inline imágenes raster permitidas, PDF, audio, vídeo y texto/CSV con MIME seguro (`text/plain` o `text/csv` con UTF-8). HTML, SVG y cualquier otro tipo se sirven como `application/octet-stream` y `attachment`.
- `/api/files/` usa `X-Frame-Options: SAMEORIGIN` para permitir el visor de PDF dentro de Nexo; el resto de la aplicación mantiene `DENY`.
- El código del visor se carga con `React.lazy` y su CSS propio (`file-viewer.css`) solo al abrir un adjunto.

## Límites actuales

- Tamaño máximo por archivo: 10 MB (hasta 5 archivos por mensaje).
- Vista previa de texto, Markdown y CSV: 256 KB.
- La reproducción depende de los códecs que soporte el navegador; Nexo no transcodifica audio ni vídeo.
- No hay edición de archivos, vista previa de ZIP/Office ni cuotas por espacio.
