# Llamadas de voz y vídeo

Nexo incorpora llamadas de voz y vídeo propias en canales de chat y mensajes directos, sin depender de servicios de pago ni de código de Slack. El objetivo de este hito es una alternativa local y open source a los Huddles para grupos pequeños, con señalización en el servidor de Nexo y medios directos entre navegadores.

## Qué hace

- Se inicia una llamada desde el botón de teléfono de la cabecera de un canal de chat o de un DM. Los canales de tipo foro no admiten llamadas.
- La sala muestra los participantes, quién habla (con anillo y chip «Hablando»), una rejilla de vídeo adaptable y la pantalla compartida destacada.
- Controles: silenciar/activar micrófono, activar/apagar cámara, compartir/dejar de compartir pantalla, minimizar y colgar. En móvil la pantalla compartida se muestra en un panel desplegable (`<details>`).
- Avisos y estados:
  - Aviso en el canal al empezar una llamada, con las personas dentro y el botón **Unirse**.
  - Tono breve (WebAudio) y aviso visible/`aria-live` cuando alguien entra a una llamada en la que ya estás.
  - Confirmación antes de unirte si ya estás en otra llamada: «Ya estás en otra llamada», con la opción de salir y unirte.
  - Estado «En llamada» junto al nombre en la barra lateral (Personas y DM), en el pie de tu cuenta, en el panel de personas y en los mensajes.
  - Al terminar, mensaje en el canal con la duración y todas las personas que participaron (aunque hayan salido antes): `Llamada finalizada · 2 min 5 s` y `Participaron: …`.
  - Si el navegador niega cámara o micrófono, la sala explica el motivo real (`NotAllowedError`, `NotFoundError`, `NotReadableError`, etc.) y permite seguir solo escuchando con un botón para reintentar el micrófono. Los errores de cámara y pantalla se explican en un aviso descartable.
  - **Aviso de conexión no segura:** si la página se abre por `http://` fuera de `localhost`/`127.0.0.1`, la sala muestra un aviso (`call-insecure-warning`) que explica que la cámara y el micrófono pueden no estar disponibles porque los navegadores exigen un contexto seguro. La solución es entrar por HTTPS con Tailscale Serve, Cloudflare Tunnel u otro proxy con TLS.
- Todo se maneja con teclado: botones nativos con `aria-label`, foco inicial en la sala, `Esc` minimiza, `aria-pressed` en silencio/cámara/pantalla y regiones `role="status"`/`role="alert"` para avisos. Se respeta `prefers-reduced-motion`.

## Cómo funciona

### Malla WebRTC y límite de participantes

Cada llamada admite **como máximo 6 participantes** (`CALL_MAX_PARTICIPANTS` en `packages/shared`). El cliente abre una `RTCPeerConnection` por cada persona remota (malla completa) con tres transceptores fijos en este orden: audio, cámara y pantalla. Al activar o quitar cámara o pantalla se usa `sender.replaceTrack`, sin renegociar. Quien acaba de entrar crea las ofertas hacia quienes ya estaban; el resto espera la oferta y responde. Los candidatos ICE se envían por goteo y se encolan hasta tener la descripción remota.

El servidor no procesa audio, vídeo ni pantalla: solo intercambia ofertas, respuestas y candidatos ICE entre los sockets de los participantes de la misma llamada. El medio viaja cifrado con DTLS-SRTP entre navegadores (o a través de coturn si está configurado).

Limitaciones de la malla: el coste de subida crece con el número de personas (a 6 participantes cada navegador envía hasta 5 copias de su vídeo), por eso el tope es 6 y el siguiente paso para llamadas grandes es un SFU como LiveKit. Las llamadas activas viven en memoria (`CallManager`) y se pierden si el servidor se reinicia. Si un socket se cierra, el participante sale automáticamente; si era el último, la llamada termina y se publica el mensaje final.

### Señalización por WebSocket (`/ws`)

Cliente → servidor:

| Evento        | Datos                                                | Efecto                                                                                                                                          |
| ------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `call.join`   | `channelId`                                          | Une al usuario a la llamada del canal/DM (crea la llamada si no existe). Valida pertenencia, tipo de canal, tope y que no esté en otra llamada. |
| `call.leave`  | `channelId`                                          | Saca al usuario de la llamada. Si queda vacía, termina y publica el resumen.                                                                    |
| `call.update` | `channelId`, `muted?`, `cameraOn?`, `screenSharing?` | Actualiza los indicadores del participante.                                                                                                     |
| `call.signal` | `channelId`, `to`, `signal`                          | Reenvía una oferta/respuesta SDP o un candidato ICE a otro participante de la misma llamada.                                                    |

Servidor → cliente:

| Evento        | Datos                                     | Efecto                                                                                                     |
| ------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `call.joined` | `call: CallSnapshot`                      | Respuesta al socket que entra (incluye un segundo socket del mismo usuario).                               |
| `call.state`  | `channelId`, `call: CallSnapshot \| null` | Estado completo para todos los miembros del canal; `null` al terminar.                                     |
| `call.signal` | `channelId`, `from`, `signal`             | Señal reenviada entre participantes.                                                                       |
| `call.error`  | `channelId`, `code`, `message`            | Errores: `call_full`, `already_in_call`, `not_member`, `unsupported_channel`, `not_in_call`, `bad_signal`. |

REST autenticado:

- `GET /api/calls` devuelve las llamadas activas de canales o DM a los que pertenece el usuario, con `maxParticipants`.
- `GET /api/calls/config` devuelve `maxParticipants`, `iceServers` construidos desde `NEXO_TURN_URL`, `NEXO_TURN_USERNAME` y `NEXO_TURN_CREDENTIAL`, y `extraIceCandidates` con las IPs o URLs ICE de `NEXO_ICE_EXTRA_CANDIDATES` (por ejemplo IPs `100.x` de Tailscale o `stun:…`/`turns:…`). El cliente añade las URLs ICE extra a `iceServers` del `RTCPeerConnection` y usa las IPs como candidatos `host` alternativos.
- Si el WebSocket de un participante entra desde una IP de Tailscale (`100.64.0.0/10` o `fd7a:115c:a1e0::/48`), el servidor añade a cada candidato ICE `host` que reenvía una copia con esa IP `100.x` y el mismo puerto; así los demás navegadores reciben una ruta alcanzable por la tailnet aunque el primero haya ocultado su IP local con mDNS.

El servidor aplica estas comprobaciones:

- Solo entran miembros del canal (`isChannelMember`), y solo en canales de chat o DM.
- Un usuario solo puede estar en una llamada a la vez; el cliente avisa antes y ofrece cambiar, y el servidor rechaza el segundo `call.join` con `already_in_call`.
- El tope de 6 se comprueba en el servidor y devuelve `call_full` con un mensaje claro; el aviso del canal muestra «Llamada completa (6 de 6)» y desactiva el botón.
- Las señales solo se reenvían si emisor y receptor están en la misma llamada, con `to` distinto del emisor y SDP/candidatos válidos y acotados.
- `Permissions-Policy` pasa de bloquear cámara y micrófono a `camera=(self), microphone=(self), display-capture=(self), geolocation=()`.

### Cómo se publica el mensaje final

Cuando el último participante sale (o se desconecta), `CallManager` calcula la duración y los nombres de todas las personas que pasaron por la llamada, y llama a `createMessage` con el usuario que la inició como autor. El mensaje es un mensaje normal de Nexo: aparece por `message.created` (incluido `workspace.refresh` si aplica), se guarda en SQLite, cuenta para no leídos, búsqueda y actividad, y no requiere migración de base de datos.

### Carga perezosa y otros detalles

- `CallRoom` y `styles/calls.css` se cargan con `React.lazy` solo al abrir o volver a una llamada. El aviso del canal y los chips «En llamada» usan estilos pequeños siempre cargados en `features.css`.
- El tono de entrada se genera con dos osciladores (`660 Hz` y `880 Hz`) en un `AudioContext`; si el navegador bloquea el audio, aparece el botón **Activar sonido**.
- La detección de quién habla analiza el volumen con `AnalyserNode` sobre el micrófono local y el audio remoto, con un umbral y una ventana de sostenimiento de ~0,65 s.
- Al minimizar, la sala sigue montada (audio y conexiones siguen activos) y se muestra un botón flotante para volver o colgar.

## Llamadas entre redes distintas: Tailscale, Cloudflare y coturn

La señalización (WebSocket `/ws`, ofertas/respuestas SDP y candidatos ICE) viaja por Nexo y funciona a través de Cloudflare Tunnel y de Tailscale Serve/Funnel. El **audio, el vídeo y la pantalla compartida van por WebRTC** entre navegadores o por TURN. Ni Cloudflare Tunnel ni Tailscale Funnel/Serve transportan ese tráfico UDP: si los participantes están en redes distintas, el túnel solo no basta para las llamadas.

La guía completa de acceso remoto (instalación, variables y comprobaciones de Cloudflare Tunnel y Tailscale) está en [docs/REMOTE.md](REMOTE.md). Resumen para llamadas:

### Tailscale como atajo (candidato ICE 100.x)

- Todos los participantes instalan Tailscale y entran en la misma tailnet. Nexo escucha en `127.0.0.1:4000` y se publica con `tailscale serve --bg 4000`; `NEXO_TRUSTED_PROXIES=127.0.0.1,::1` permite leer la IP real del visitante.
- **Automático:** si el WebSocket del participante entra desde su IP `100.x` (directamente o vía `tailscale serve`), el servidor añade el candidato `host` alternativo con esa IP. No hay que configurar nada más en las llamadas.
- **Opcional (`NEXO_ICE_EXTRA_CANDIDATES=100.101.102.103`):** si el servidor no ve la IP `100.x` (por ejemplo, porque entras por Funnel o Cloudflare Tunnel), esta lista hace que cada cliente anuncie candidatos `host` extra con esas IPs y el mismo puerto. También acepta URLs ICE (`stun:stun.example.com:3478`, `turns:turn.example.com:5349`), que el cliente pasa en `iceServers` al crear el `RTCPeerConnection`. Las IPs son una ayuda experimental: los navegadores pueden ocultar interfaces y mDNS varía; suele bastar con que un lado anuncie una IP alcanzable para que ICE descubra el otro con un candidato peer-reflexive.
- El cliente sigue anunciando su candidato original; Firefox/Chrome ocultan las IP locales tras nombres `.local` (mDNS), por lo que el candidato `100.x` es el que da una dirección IP real alcanzable dentro de la tailnet. No requiere abrir puertos en el router ni un TURN para redes sencillas.

### Combinar Tailscale y coturn

Para máxima fiabilidad (NAT estricta, firewalls que bloquean mDNS o navegadores que no exponen la interfaz de Tailscale), ejecuta **coturn en la IP `100.x` del servidor** y usa la web por `tailscale serve`. Así los medios van por la tailnet cifrados por WireGuard y no dependen de candidatos directos.

En `turnserver.conf` (sustituye `100.x.y.z` por `tailscale ip -4`):

```ini
listening-port=3478
listening-ip=100.x.y.z
relay-ip=100.x.y.z
realm=nexo.tailnet.ts.net
min-port=49160
max-port=49200
fingerprint
lt-cred-mech
user=nexo:secreto-local
no-cli
```

No uses `external-ip` aquí y no bloquees el rango `100.64.0.0/10` (por ejemplo con `denied-peer-ip`): es justo la red que debe atravesar coturn. Abre UDP `3478` y `49160-49200/udp` en el cortafuegos del servidor (y en las ACL de Tailscale si restringen puertos). En Nexo:

```bash
NEXO_TRUSTED_PROXIES=127.0.0.1,::1
NEXO_PUBLIC_URL=https://<maquina>.<tailnet>.ts.net
NEXO_TURN_URL=turn:100.x.y.z:3478?transport=udp,turn:100.x.y.z:3478?transport=tcp
NEXO_TURN_USERNAME=nexo
NEXO_TURN_CREDENTIAL=secreto-local
```

- **Solo tailnet:** la web y los medios van por Tailscale (`tailscale serve`); coturn en `100.x` es el relay fiable. El candidato automático `100.x` sigue activo como atajo directo.
- **Con Cloudflare Tunnel o `tailscale funnel`:** la web y la señalización salen por el túnel HTTPS, pero los medios deben ir por una ruta alcanzable por todos. Los participantes de la tailnet pueden usar el coturn de la IP `100.x`; quienes estén fuera de la tailnet necesitan un coturn con IP pública (ver abajo) o no tendrán una ruta de medios hacia la tailnet. No uses el túnel como relay de vídeo: no transporta WebRTC.
- **coturn público:** si alguien no está en la tailnet, levanta coturn en una máquina con IP pública alcanzable, con `external-ip=IP_PUBLICA/IP_LOCAL`, `relay-ip=IP_LOCAL`, puertos `3478/udp`, `3478/tcp` y rango de relay abiertos, y configura `NEXO_TURN_URL=turn:IP_PUBLICA:3478?transport=udp,...`. Si los usuarios de la tailnet no alcanzan esa IP pública, añade también el coturn `100.x`. Documentación de la combinación: [docs/REMOTE.md](REMOTE.md#3-combinar-cloudflare-tunnel-o-funnel-con-coturn).

## Coturn local o público para NAT estricta

Sin configuración, el navegador usa candidatos locales (host y reflexivos si el navegador los descubre); suele bastar en `localhost`, en una red local sin aislamiento o entre dispositivos de la misma tailnet. En redes con NAT estricta o cortafuegos hace falta un servidor TURN. **coturn** es open source y gratuito; Nexo no incluye ninguna dependencia de pago.

### 1. Levantar coturn

En Linux o WSL (Ubuntu/Debian):

```bash
sudo apt update && sudo apt install coturn
sudo systemctl stop coturn   # si ya había un servicio usando el puerto 3478
```

Crea un `turnserver.conf` local, por ejemplo:

```ini
listening-port=3478
listening-ip=0.0.0.0
fingerprint
lt-cred-mech
realm=nexo.local
user=nexo:secreto-local
min-port=49160
max-port=49200
# En una máquina con IP pública detrás de NAT, añade:
# external-ip=IP_PUBLICA/IP_LOCAL
# relay-ip=IP_LOCAL
# Para TLS (turns:) añade cert=..., pkey=... y usa el puerto 5349.
no-cli
```

Arranca coturn:

```bash
turnserver -c ./turnserver.conf -v
```

Abre en el cortafuegos (o publica en Docker) el puerto **3478/udp**, **3478/tcp** y el rango de relay **49160-49200/udp** (y **5349** si usas TLS). En Windows con Docker Desktop puedes usar la imagen oficial `coturn/coturn` publicando esos puertos; para que los candidatos de relay sean alcanzables desde otros equipos, ejecuta el contenedor con red de host en Linux/WSL o configura `--external-ip`/`--relay-ip` con la IP real de la máquina. En una red local, indica a coturn la IP local en `relay-ip` y `external-ip`.

### 2. Configurar Nexo

Añade al `.env` o al entorno del servidor (los mismos nombres están en `.env.example`):

```bash
NEXO_TURN_URL=turn:127.0.0.1:3478?transport=udp,turn:127.0.0.1:3478?transport=tcp
NEXO_TURN_USERNAME=nexo
NEXO_TURN_CREDENTIAL=secreto-local
```

Reinicia el servidor y comprueba con la sesión iniciada:

```bash
curl -b cookies.txt http://127.0.0.1:4000/api/calls/config
```

Debe devolver `iceServers` con las URLs y credenciales (y `extraIceCandidates` si defines `NEXO_ICE_EXTRA_CANDIDATES`). El cliente ya las pide al abrir una llamada; no hace falta recompilar la web. Para otros equipos, sustituye `127.0.0.1` por la IP o nombre del servidor coturn (la `100.x` si van por Tailscale) y usa `turns:` con TLS si Nexo está publicado detrás de HTTPS. En producción, las credenciales estáticas de TURN se sirven a usuarios autenticados; lo recomendable es generar credenciales efímeras (el mecanismo `use-auth-secret` de coturn) en una iteración futura.

## Pruebas automáticas

```bash
pnpm --filter @nexo/server test -- calls.test.ts
pnpm --filter @nexo/web test -- calls.test.ts
```

- `apps/server/test/calls.test.ts`: unirse, estado inicial, actualización de silencio/cámara/pantalla, oferta/respuesta/candidato reenviados, señal inválida y destinatario inexistente, salida y mensaje final con duración y todos los participantes (incluidos quienes salieron antes), tope de 6 con `call_full` y liberación de plaza, aviso `already_in_call`, permisos de canal privado y foro, limpieza al cerrar socket, lista `/api/calls`, cabecera `Permissions-Policy` y configuración ICE de coturn y `extraIceCandidates` desde entorno. También hay pruebas unitarias de `formatCallDuration` y `buildCallSummaryContent`.
- `apps/server/test/remote.test.ts`: añade un candidato ICE con la IP `100.x` del emisor cuando su WebSocket entra desde Tailscale y expone `NEXO_ICE_EXTRA_CANDIDATES` en `/api/calls/config`.
- `apps/web/src/lib/calls.test.ts`: temporizador, diferencia de participantes para avisos (sin avisar de uno mismo ni de los que ya estaban, salidas y reentradas), aviso de otra llamada, tope, textos de error de micrófono/cámara/pantalla, reemplazo de candidatos host con IPs extra, URLs ICE extra en `iceServers` del `RTCPeerConnection` y detección de conexión insegura.
- `apps/web/src/components/CallRoom.test.ts`: renderiza el componente real `CallRoom` y comprueba que el aviso de conexión no segura aparece en `http://` fuera de localhost (con el texto de que cámara y micrófono pueden no estar disponibles) y no aparece en `https://` ni en `http://localhost`/`127.0.0.1`.

## Prueba manual documentada

**Fecha:** 16 de diciembre de 2026. **Entorno:** Windows, build de producción de Nexo servida en `http://127.0.0.1:4319` con base SQLite temporal, y dos instancias reales de Microsoft Edge en modo headless con perfiles aislados (`Alice` y `Bob`, dos usuarios reales del mismo espacio). Se usaron `--use-fake-device-for-media-stream`, `--use-fake-ui-for-media-stream`, `--auto-select-desktop-capture-source=Entire screen` y `--autoplay-policy=no-user-gesture-required`, de modo que las cámaras y micrófonos son dispositivos simulados del navegador y la captura de pantalla es la captura real de escritorio de Edge. La prueba se controló por CDP y se repitió al completo dos veces.

| Paso | Comprobación                                                    | Resultado                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Alice inicia llamada en `#general`; Bob ve el aviso en el canal | «Hay una llamada en curso · Alice · Máximo 6 participantes · Unirse». Captura `llamadas-banner-escritorio.png`.                                                                                                                                                                                                                                                                                               |
| 2    | Bob pulsa Unirse                                                | Ambos ven 2 participantes; Alice recibe «Bob entró a la llamada» y suena la ruta del tono.                                                                                                                                                                                                                                                                                                                    |
| 3    | Ambos activan cámara                                            | Cada ventana recibe el vídeo remoto por WebRTC: `320×180` en ambos sentidos.                                                                                                                                                                                                                                                                                                                                  |
| 4    | Alice silencia y reactiva el micrófono                          | El botón cambia a «Activar micrófono» y Bob ve la etiqueta de Alice con «micrófono silenciado» y luego «micrófono activo».                                                                                                                                                                                                                                                                                    |
| 5    | Indicador de quién habla                                        | Se detecta la clase `is-speaking` en las baldosas con el audio simulado.                                                                                                                                                                                                                                                                                                                                      |
| 6    | Alice comparte pantalla                                         | Captura real de Edge; Bob recibe la pantalla por WebRTC (`800×450`), destacada en escritorio.                                                                                                                                                                                                                                                                                                                 |
| 7    | Bob minimiza y vuelve                                           | Aparece el botón flotante con tiempo y participantes; al volver sigue en la llamada con 2 participantes.                                                                                                                                                                                                                                                                                                      |
| 8    | Vista móvil de Bob (390×720)                                    | La pantalla compartida aparece en el panel desplegable `<details>` abierto y las baldosas/controles caben en 2 columnas. Captura `llamadas-movil.png`.                                                                                                                                                                                                                                                        |
| 9    | Alice y Bob cuelgan                                             | Mensaje en `#general`: «Llamada finalizada · 2 s / Participaron: Alice, Bob».                                                                                                                                                                                                                                                                                                                                 |
| 10   | Aviso de otra llamada                                           | Alice inicia otra llamada en `#general`; Bob inicia una en el DM. Alice pulsa Unirse en el DM y aparece el diálogo «Ya estás en otra llamada — Estás en una llamada en #general…» con Cancelar / Salir y unirme aquí. Al confirmar, cambia al DM con 2 participantes; `#general` recibe «Llamada finalizada · 0 s / Participó: Alice» y el DM «Participaron: Bob, Alice».                                     |
| 11   | Permisos denegados                                              | Se hace que `getUserMedia` rechace con `NotAllowedError` en Alice. Al unirse ve «El navegador denegó el permiso para usar el micrófono. Puedes seguir escuchando la llamada y conceder el permiso para hablar», el botón queda «Sin micrófono» desactivado y sigue dentro con Bob; al intentar la cámara aparece «El navegador denegó el permiso para usar la cámara. Puedes seguir en la llamada sin vídeo». |

**Qué no cubre esta prueba:** no se probó una red con NAT estricta real ni se levantó coturn en esta máquina (la configuración ICE se prueba con la integración del servidor); el tono no se puede oír en un navegador headless, aunque sí se ejecutó la ruta que lo dispara y se verificó el aviso visible; los medios son dispositivos simulados de Edge. Para una comprobación manual con dos ordenadores reales: arranca `pnpm build && pnpm start`, abre dos navegadores (o dos perfiles) en `http://IP:4000`, inicia sesión con dos cuentas del mismo espacio y sigue los pasos 1–10; si están en redes distintas con NAT estricta, configura coturn antes.

Capturas revisadas en escritorio (1280×720) y móvil (390×720):

- [Aviso de llamada en el canal](screenshots/llamadas-banner-escritorio.png)
- [Sala con vídeo, pantalla compartida destacada y controles](screenshots/llamadas-escritorio.png)
- [Sala móvil con panel desplegable de pantalla y controles](screenshots/llamadas-movil.png)

## Variables de entorno

| Variable                    | Por defecto | Uso                                                                                                                                                                                                 |
| --------------------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NEXO_TURN_URL`             | vacío       | Una o varias URLs de TURN separadas por comas (`turn:…`, `turns:…`).                                                                                                                                |
| `NEXO_TURN_USERNAME`        | vacío       | Usuario de coturn.                                                                                                                                                                                  |
| `NEXO_TURN_CREDENTIAL`      | vacío       | Contraseña de coturn.                                                                                                                                                                               |
| `NEXO_ICE_EXTRA_CANDIDATES` | vacío       | IPs o URLs ICE separadas por comas (por ejemplo `100.x` de Tailscale o `stun:…`/`turns:…`); las IPs se anuncian como candidatos `host` y las URLs se añaden a `iceServers` del `RTCPeerConnection`. |
| `NEXO_TRUSTED_PROXIES`      | vacío       | IPs/CIDR de proxies de confianza (para leer la IP real `100.x` del visitante detrás de `tailscale serve`).                                                                                          |
| `NEXO_PUBLIC_URL`           | vacío       | URL pública HTTPS para invitaciones y enlaces permanentes (ver [docs/REMOTE.md](REMOTE.md)).                                                                                                        |

## Limitaciones actuales y siguientes pasos

- Malla WebRTC hasta 6 participantes; para más personas hace falta un SFU (LiveKit) y ajustar el límite.
- Llamadas activas solo en memoria de un proceso; no sobreviven a un reinicio del servidor ni se comparten entre réplicas.
- Sin grabación, transcripción, audio del sistema al compartir pantalla, moderación/roles de llamada, ni credenciales TURN efímeras.
- Si el socket se corta, el servidor saca al participante; el cliente muestra la llamada terminada o el error correspondiente. No hay reconexión automática de la sesión de llamada.
- El mensaje final se publica como mensaje normal sin metadatos estructurados de llamada; la duración se calcula en el servidor con el reloj local.
