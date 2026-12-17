# Acceso remoto: Cloudflare Tunnel y Tailscale

Nexo puede salir de tu ordenador y funcionar desde otra red sin abrir puertos del router y sin servicios de pago. Esta guía cubre dos caminos gratuitos y open source:

- **Cloudflare Tunnel (`cloudflared`)**: publica la web, la API y el WebSocket en un dominio HTTPS, con o sin dominio propio.
- **Tailscale Serve/Funnel**: publica Nexo por HTTPS dentro de tu tailnet (Serve) o en internet (Funnel) usando las IP `100.x` de Tailscale.

La web, la API, las invitaciones y los WebSocket funcionan igual que en local a través de HTTPS. Las **llamadas de voz y vídeo (WebRTC) son distintas**: ni Cloudflare Tunnel ni Tailscale Funnel/Serve transportan el audio o el vídeo directamente. Para llamadas entre redes hace falta una ruta propia: **Tailscale** (IP `100.x`) o **coturn** (TURN open source). Lo explicamos en [Llamadas entre redes](#llamadas-entre-redes-distintas).

## Qué hace Nexo detrás de un túnel

- **Proxies de confianza (`NEXO_TRUSTED_PROXIES`)**: solo si la conexión llega desde una IP o CIDR de la lista se aceptan `CF-Connecting-IP`, `X-Forwarded-For`, `X-Forwarded-Proto` y `X-Forwarded-Host`. Un cliente directo que falsifique esas cabeceras es ignorado.
- **IP real del cliente**: se usa `CF-Connecting-IP` cuando existe y viene de un proxy de confianza; si no, se recorre `X-Forwarded-For` de derecha a izquierda saltando los proxies de confianza. El limitador de peticiones (1200/minuto general y 40/minuto en registro/login) usa esa IP real, así que rotar cabeceras falsas no da cubos nuevos.
- **HTTPS real (`X-Forwarded-Proto`)**: `request.protocol` pasa a ser `https` solo desde un proxy de confianza. La cookie de sesión `nexo_session` se marca `Secure` con `COOKIE_SECURE=auto` cuando la petición llega por HTTPS real; sigue funcionando por HTTP en local.
- **URL pública (`NEXO_PUBLIC_URL`)**: genera enlaces absolutos correctos para invitaciones, mensajes, notas y temas aunque el servidor reciba la petición por `http://127.0.0.1:4000`. La web recibe el valor en `GET /api/config`; `GET /api/invites/:codigo` devuelve además `inviteUrl`. Sin `NEXO_PUBLIC_URL`, los enlaces usan el origen del navegador.
- **CORS (`NEXO_CORS_ORIGINS`)**: lista de orígenes cruzados permitidos. El mismo origen de la web, `NEXO_PUBLIC_URL` y los orígenes locales siguen funcionando sin configurar nada. Los preflight desde orígenes no permitidos reciben 403 y las respuestas no llevan `Access-Control-Allow-Origin`.
- **WebSocket `/ws`**: el navegador usa `wss://` automáticamente cuando la página es HTTPS. Si un navegador envía un `Origin` no permitido (ni mismo origen, ni `NEXO_PUBLIC_URL`, ni `NEXO_CORS_ORIGINS`), el servidor cierra el socket con código `4403`.
- **Candidatos ICE extra y Tailscale**: `GET /api/calls/config` devuelve `extraIceCandidates` con las IPs o URLs ICE de `NEXO_ICE_EXTRA_CANDIDATES`. Las IPs se anuncian como candidatos `host` alternativos y las URLs (`stun:`, `turns:`, etc.) se añaden a `iceServers` del `RTCPeerConnection`. Además, si el WebSocket de un participante entra desde una IP `100.x` de Tailscale, el servidor añade a sus candidatos `host` una copia con esa IP. Lo detallamos más abajo.

## Configuración mínima

Copia `.env.example` a `.env` (Nexo lo carga al arrancar; las variables de entorno ya definidas tienen prioridad) o exporta las variables en la terminal. Reinicia el servidor después de cambiarlas.

Para un túnel que corre **en la misma máquina** que Nexo (`cloudflared` o `tailscale serve` en local):

```bash
HOST=127.0.0.1
PORT=4000
NEXO_TRUSTED_PROXIES=127.0.0.1,::1
NEXO_PUBLIC_URL=https://nexo.tudominio.com
COOKIE_SECURE=auto
```

- `HOST=127.0.0.1` evita que alguien entre directamente al puerto 4000 saltándose el túnel. El proxy local llega por `127.0.0.1` o `::1` y esas direcciones son las únicas de confianza.
- Si `cloudflared` o `tailscaled` corren en **otra máquina o contenedor**, pon su IP o red en `NEXO_TRUSTED_PROXIES` (por ejemplo `10.0.0.5` o `172.17.0.0/16`) y haz que el proxy llegue a Nexo por la interfaz adecuada (`HOST=0.0.0.0` solo si es imprescindible, con cortafuegos que solo permita al proxy).
- `NEXO_PUBLIC_URL` debe ser un origen `https://` sin ruta ni query. Es opcional: sin ella, los enlaces usan el dominio desde el que abres Nexo.
- `NEXO_CORS_ORIGINS` solo hace falta si la interfaz web y la API se sirven desde orígenes distintos (por ejemplo, una web en otro dominio que llama a la API del túnel). Si todo sale por el mismo túnel, déjalo vacío.

Puedes validar la configuración antes de arrancar:

```bash
pnpm remote:check
```

El comando lee `.env` y las variables de entorno, valida proxies, URL pública, CORS, cookies, candidatos ICE y TURN, detecta si `cloudflared` o `tailscale` están instalados y, si el servidor está arrancado, comprueba que su `/api/config` coincide. Sale con código 0 si está listo y 1 si hay errores.

## Cloudflare Tunnel (`cloudflared`)

`cloudflared` es el conector open source de Cloudflare. El plan gratuito de Cloudflare Tunnel sirve para publicar Nexo en HTTPS sin abrir puertos. Necesitas instalar `cloudflared` en la máquina donde corre Nexo (o en una que pueda alcanzarlo).

Instalación:

- Windows: `winget install --id Cloudflare.cloudflared` o descarga el `.exe` oficial.
- Linux (Debian/Ubuntu): añade el repositorio oficial de Cloudflare o descarga el binario; macOS: `brew install cloudflared`.
- Comprueba: `cloudflared --version`.

### Opción A: túnel rápido sin dominio (solo para pruebas)

El túnel rápido (`trycloudflare`) da una URL `https://…trycloudflare.com` aleatoria sin cuenta ni dominio. Es gratis, pero **no es estable**: cambia en cada arranque, no tiene garantía de servicio y puede tener límites de tráfico. Úsalo solo para probar.

1. Arranca Nexo con los proxies de confianza:

   ```bash
   # .env o terminal
   HOST=127.0.0.1
   PORT=4000
   NEXO_TRUSTED_PROXIES=127.0.0.1,::1
   COOKIE_SECURE=auto
   ```

   ```bash
   pnpm build && pnpm start
   ```

2. En otra terminal:

   ```bash
   cloudflared tunnel --url http://127.0.0.1:4000
   ```

   Copia la URL `https://…trycloudflare.com` que aparece en el registro.

3. Abre esa URL en el navegador. El túnel envía `X-Forwarded-Proto: https`, `CF-Connecting-IP` y `X-Forwarded-For`, así que la cookie se marca `Secure` y el limitador usa la IP real. No hace falta definir `NEXO_PUBLIC_URL` para que los enlaces funcionen: usan el dominio del navegador. Si la defines, tendrás que reiniciar Nexo cuando cambie la URL aleatoria.

4. Comprueba:

   ```bash
   TU_URL=https://tu-subdominio.trycloudflare.com
   curl -fsS "$TU_URL/api/config"
   ```

### Opción B: túnel con tu dominio (recomendado para uso diario)

Necesitas un dominio gestionado en Cloudflare (el plan gratuito sirve). No hace falta abrir ningún puerto en el router.

1. Autentica `cloudflared` y crea el túnel:

   ```bash
   cloudflared tunnel login
   cloudflared tunnel create nexo
   cloudflared tunnel route dns nexo nexo.tudominio.com
   ```

   Anota el UUID que imprime `create`. El archivo de credenciales queda en `~/.cloudflared/<UUID>.json` (en Windows, `C:\Users\TU_USUARIO\.cloudflared\<UUID>.json`).

2. Crea `~/.cloudflared/config.yml` (ajusta ruta y hostname):

   ```yaml
   tunnel: <UUID-DEL-TUNEL>
   credentials-file: C:\Users\TU_USUARIO\.cloudflared\<UUID-DEL-TUNEL>.json
   ingress:
     - hostname: nexo.tudominio.com
       service: http://127.0.0.1:4000
     - service: http_status:404
   ```

   En Linux/macOS, `credentials-file: /home/TU_USUARIO/.cloudflared/<UUID>.json`.

   Alternativa desde el panel de Cloudflare (túnel gestionado por token): crea el túnel en Zero Trust → Networks → Tunnels, añade un Public Hostname con servicio `http://127.0.0.1:4000` y arranca `cloudflared tunnel run --token <TOKEN>` (o instálalo como servicio con `cloudflared service install <TOKEN>`).

3. Arranca Nexo con estos valores en `.env` y reinícialo si ya estaba en marcha:

   ```bash
   HOST=127.0.0.1
   PORT=4000
   NEXO_TRUSTED_PROXIES=127.0.0.1,::1
   NEXO_PUBLIC_URL=https://nexo.tudominio.com
   COOKIE_SECURE=auto
   ```

4. Arranca el túnel:

   ```bash
   cloudflared tunnel run nexo
   ```

   Para dejarlo en segundo plano, instálalo como servicio del sistema (`cloudflared service install`, o el servicio de Windows) o ejecútalo en una terminal dedicada.

5. Comprueba:

   ```bash
   curl -fsS https://nexo.tudominio.com/api/config
   # {"publicUrl":"https://nexo.tudominio.com"}
   pnpm remote:check
   ```

   Abre `https://nexo.tudominio.com`, inicia sesión, crea una invitación y verifica que el enlace empieza por tu dominio. En las herramientas del navegador (pestaña Red → WS) verás `wss://nexo.tudominio.com/ws` conectado. El WebSocket usa la misma cookie de sesión y atraviesa el túnel sin configuración extra.

**Seguridad con Cloudflare:** el servidor solo confía en `CF-Connecting-IP`/`X-Forwarded-*` si la conexión llega desde `127.0.0.1` o `::1` (o la IP que hayas puesto en `NEXO_TRUSTED_PROXIES`). No publiques el puerto 4000 en el router: el único camino debe ser el túnel. Cloudflare sobrescribe `CF-Connecting-IP`, así que un visitante no puede falsificarlo a través del túnel.

## Tailscale (Serve y Funnel)

Tailscale crea una red privada entre tus dispositivos (tailnet) con IP `100.x` y cifrado WireGuard. El cliente es open source y tiene plan gratuito; instalado en el servidor y en tus dispositivos, no necesitas abrir puertos ni configurar DNS. Para quien prefiera no depender del servicio de coordinación de Tailscale, existe [Headscale](https://github.com/juanfont/headscale), un servidor de control open source compatible.

Instalación:

- Windows: `winget install --id Tailscale.tailscale` o instalador oficial; inicia sesión.
- Linux/macOS: paquete oficial de Tailscale o `brew install tailscale`.
- En el servidor y en cada dispositivo que vaya a entrar: `tailscale up` y entra con la misma cuenta (o autoriza el dispositivo en la tailnet).
- En la consola de administración de Tailscale, activa **MagicDNS** y **HTTPS Certificates** si quieres el nombre `https://<maquina>.<tailnet>.ts.net` (recomendado; el plan gratuito lo incluye).
- Averigua el nombre y la IP del servidor:

  ```bash
  tailscale status
  tailscale ip -4
  # por ejemplo: 100.101.102.103
  ```

### Opción A: `tailscale serve` (solo dispositivos de tu tailnet)

Es el camino recomendado si todas las personas que van a usar Nexo tienen Tailscale. Publica Nexo por HTTPS en la tailnet y los dispositivos **no** necesitan Tailscale para las llamadas si además usas coturn en la IP `100.x` (o el candidato Tailscale).

1. En el servidor, con Nexo escuchando en `127.0.0.1:4000`:

   ```bash
   tailscale serve --bg 4000
   tailscale serve status
   ```

   Por defecto publica `https://<maquina>.<tailnet>.ts.net` en el puerto 443 y lo reenvía a `http://127.0.0.1:4000`. Para quitarlo: `tailscale serve reset`.

2. Configura Nexo (`.env`) y reinicia:

   ```bash
   HOST=127.0.0.1
   PORT=4000
   NEXO_TRUSTED_PROXIES=127.0.0.1,::1
   NEXO_PUBLIC_URL=https://<maquina>.<tailnet>.ts.net
   COOKIE_SECURE=auto
   ```

   `tailscale serve` añade `X-Forwarded-For` y `X-Forwarded-Proto: https`; como llega desde `127.0.0.1`/`::1`, Nexo confía en esas cabeceras, conoce la IP `100.x` de cada visitante y marca la cookie `Secure`.

3. Desde otro dispositivo de la tailnet (con Tailscale conectado):

   ```bash
   curl -fsS https://<maquina>.<tailnet>.ts.net/api/config
   ```

   Abre esa URL, inicia sesión y prueba el WebSocket. `pnpm remote:check` en el servidor confirma que la configuración coincide.

4. Para llamadas, el servidor conoce la IP `100.x` de cada participante conectado por `tailscale serve` y añade un candidato ICE host extra. Para máxima fiabilidad con NAT estricta o navegadores que oculten las IP locales, añade coturn en la IP `100.x` (ver [Llamadas entre redes](#llamadas-entre-redes-distintas)).

### Opción B: `tailscale funnel` (abrir a internet)

Sirve para que personas **sin** Tailscale entren desde internet. Funnel usa HTTPS y solo escucha en los puertos `443`, `8443` y `10000`; es una función beta con límites de ancho de banda y **no reenvía UDP**, así que no sirve como ruta de medios para llamadas. Requiere activar Funnel en la consola de administración de Tailscale.

1. En el servidor:

   ```bash
   tailscale funnel --bg 4000
   tailscale funnel status
   ```

   La URL es la misma `https://<maquina>.<tailnet>.ts.net` (u otro puerto permitido con `--https=8443`). Para quitarlo: `tailscale funnel reset`.

2. Variables de Nexo:

   ```bash
   HOST=127.0.0.1
   PORT=4000
   NEXO_TRUSTED_PROXIES=127.0.0.1,::1
   NEXO_PUBLIC_URL=https://<maquina>.<tailnet>.ts.net
   COOKIE_SECURE=auto
   ```

3. Comprueba desde fuera de la tailnet con `curl -fsS https://<maquina>.<tailnet>.ts.net/api/config` y abre la app. Funnel no añade cabeceras de identidad de Tailscale: Nexo usa sus propias cuentas y contraseñas. Para llamadas con personas fuera de la tailnet necesitas coturn público (o una ruta TURN accesible); ver abajo.

**Seguridad con Tailscale:** `tailscale serve` solo acepta tráfico de tu tailnet; puedes restringir quién llega con las ACL de Tailscale. Funnel queda expuesto a todo internet: usa contraseñas fuertes, revisa quién es administrador de cada espacio y no publiques datos sensibles sin necesidad. Si `tailscaled` corre en otra máquina, añade su IP a `NEXO_TRUSTED_PROXIES`.

## Llamadas entre redes distintas

La señalización (WebSocket `/ws` y ofertas/respuestas SDP/candidatos ICE) viaja por Nexo, así que funciona por Cloudflare Tunnel o Tailscale Serve/Funnel. El **audio, el vídeo y la pantalla compartida van por WebRTC** entre navegadores (o a través de TURN), no por el túnel:

- **Cloudflare Tunnel** es un proxy HTTP(S)/TCP. No transporta el tráfico UDP de WebRTC de los navegadores. Si dos personas están en la misma red local pueden conectarse directamente; en redes distintas lo normal es que falten rutas y la llamada se quede sin audio/vídeo.
- **Tailscale Funnel y Serve** son proxies TCP/HTTP(S): tampoco reenvían UDP ni sustituyen a TURN. Lo que sí hace Tailscale es dar a cada dispositivo una IP `100.x` enrutable dentro de la tailnet, y esa IP puede usarse como candidato ICE.

### 1. Tailscale como atajo (candidato 100.x automático)

Cuando los participantes tienen Tailscale, los navegadores pueden intercambiar medios por la IP `100.x`. Nexo ayuda de dos formas:

- **Automática:** si el WebSocket de un participante entra desde una IP de Tailscale (`100.64.0.0/10` o `fd7a:115c:a1e0::/48`), ya sea directa o vía `tailscale serve` con `NEXO_TRUSTED_PROXIES=127.0.0.1,::1`, el servidor añade a cada candidato ICE `host` que reenvía una copia con esa IP `100.x` y el mismo puerto. Así el otro navegador recibe un candidato alcanzable aunque el primero haya ocultado su IP local como `<uuid>.local` (mDNS). El cliente sigue enviando también el candidato original.
- **Manual (`NEXO_ICE_EXTRA_CANDIDATES`):** si el servidor no puede ver tu IP de Tailscale (por ejemplo, entras por Funnel o por Cloudflare Tunnel), define una lista de IPs separadas por comas:

  ```bash
  NEXO_ICE_EXTRA_CANDIDATES=100.101.102.103
  ```

  `GET /api/calls/config` las devuelve en `extraIceCandidates` y el navegador de cada participante envía, a partir de cada candidato `host` local, un candidato extra con esa IP y el mismo puerto. La misma variable admite URLs ICE (`stun:stun.example.com:3478`, `turns:turn.example.com:5349`): el cliente las añade a `iceServers` al crear el `RTCPeerConnection` (las credenciales de TURN van en `NEXO_TURN_USERNAME`/`NEXO_TURN_CREDENTIAL`). Las IPs son un ajuste opcional y experimental: los navegadores no están obligados a exponer la interfaz de Tailscale y mDNS varía entre Chrome, Firefox y Safari. En una llamada suele bastar con que un lado anuncie una IP alcanzable para que ICE descubra el otro mediante un candidato peer-reflexive.

Esta vía funciona mejor con **todos** los participantes en la tailnet. No abre UDP en el router: Tailscale lo encapsula y lo cifra.

### 2. Tailscale + coturn en la IP `100.x` (lo más fiable dentro de la tailnet)

La forma robusta de garantizar medios entre redes es un servidor TURN (coturn, open source y gratuito) escuchando en la IP de Tailscale del servidor. Todo el tráfico de medios va por la tailnet, sin depender de mDNS ni de la NAT de cada casa.

Configuración mínima de `turnserver.conf` en la máquina del servidor (sustituye `100.x.y.z` por `tailscale ip -4`):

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

No pongas `external-ip` ni `denied-peer-ip=100.64.0.0-100.127.255.255`: las direcciones `100.x` son las que deben comunicarse. Abre UDP `3478` y el rango `49160-49200/udp` en el cortafuegos del servidor (y en las ACL de Tailscale si restringen puertos).

```bash
turnserver -c ./turnserver.conf -v
```

En Nexo:

```bash
NEXO_TURN_URL=turn:100.x.y.z:3478?transport=udp,turn:100.x.y.z:3478?transport=tcp
NEXO_TURN_USERNAME=nexo
NEXO_TURN_CREDENTIAL=secreto-local
```

La web puede seguir saliendo por `tailscale serve` (`https://<maquina>.<tailnet>.ts.net`). `GET /api/calls/config` devolverá los servidores ICE y el cliente los usará al abrir la llamada. No hace falta recompilar la web.

### 3. Combinar Cloudflare Tunnel o Funnel con coturn

Si alguien entra desde fuera de la tailnet, el túnel solo lleva la web y la señalización. Para los medios hay dos opciones:

- **Dos caminos, un coturn público:** publica la web por Cloudflare Tunnel o `tailscale funnel` y levanta coturn en una máquina con IP pública alcanzable (un servidor propio, un VPS o un puerto reenviado). En `turnserver.conf` usa `external-ip=IP_PUBLICA/IP_LOCAL` y `relay-ip=IP_LOCAL`, abre `3478/udp`, `3478/tcp` y el rango de relay, y pon en Nexo `NEXO_TURN_URL=turn:IP_PUBLICA:3478?transport=udp,turns:tu-dominio:5349?transport=tcp` (con TLS si ofreces `turns:`). Los participantes de la tailnet también pueden usar ese coturn; si alguno no alcanza la IP pública, usa además el coturn de la IP `100.x`.
- **Usuarios de la tailnet por un lado y externos por otro:** los de la tailnet entran por `tailscale serve` y usan el candidato `100.x` o el coturn `100.x`; los externos entran por Cloudflare Tunnel/Funnel y usan un coturn público (necesitan una ruta TURN que su red permita; si no, solo podrán hablar entre ellos y no con la tailnet).

No uses Cloudflare Tunnel como relay de medios ni intentes publicar el rango UDP de WebRTC a través de él: no está diseñado para ese tráfico. La página y la señalización sí pueden ir por el túnel sin problema.

### Aviso de conexión no segura

Los navegadores solo permiten cámara y micrófono en contextos seguros: `https://…`, `http://localhost` y `http://127.0.0.1`. Si abres Nexo por `http://` usando una IP de red local o de Tailscale, la sala de llamadas muestra un aviso:

> La conexión no es segura (HTTP fuera de localhost): la cámara y el micrófono pueden no estar disponibles. Abre Nexo por HTTPS con Tailscale Serve, Cloudflare Tunnel o un proxy con TLS.

La solución es abrir Nexo por HTTPS con cualquiera de los túneles de esta guía (o un proxy inverso con TLS). `NEXO_PUBLIC_URL` no cambia el contexto de seguridad del navegador: importa la URL desde la que realmente cargas la página.

## Variables de entorno

| Variable                    | Por defecto | Uso                                                                                                                                                                                                             |
| --------------------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `HOST`                      | `127.0.0.1` | Interfaz donde escucha el servidor. Detrás de un proxy local, déjalo en loopback.                                                                                                                               |
| `PORT`                      | `4000`      | Puerto local.                                                                                                                                                                                                   |
| `NEXO_TRUSTED_PROXIES`      | vacío       | IPs/CIDR de proxies cuyas cabeceras reenviadas se aceptan. Vacío = se ignoran siempre. Acepta `loopback` como alias.                                                                                            |
| `NEXO_PUBLIC_URL`           | vacío       | Origen público `https://…` para enlaces de invitación y permanentes. Sin ruta ni query.                                                                                                                         |
| `NEXO_CORS_ORIGINS`         | vacío       | Orígenes cruzados permitidos, separados por comas. El mismo origen y `NEXO_PUBLIC_URL` siempre están permitidos.                                                                                                |
| `COOKIE_SECURE`             | `auto`      | `auto`: cookie `Secure` cuando `request.protocol` es `https` (X-Forwarded-Proto confiable o TLS directo). `true`/`false` lo fuerzan.                                                                            |
| `NEXO_ICE_EXTRA_CANDIDATES` | vacío       | IPs (por ejemplo `100.x.y.z` de Tailscale) o URLs ICE (`stun:`, `turn:`, `turns:`) separadas por comas. Las IPs se anuncian como candidatos `host` y las URLs se añaden a `iceServers` del `RTCPeerConnection`. |
| `NEXO_TURN_URL`             | vacío       | URLs de coturn separadas por comas (`turn:…`, `turns:…`).                                                                                                                                                       |
| `NEXO_TURN_USERNAME`        | vacío       | Usuario de coturn.                                                                                                                                                                                              |
| `NEXO_TURN_CREDENTIAL`      | vacío       | Contraseña de coturn.                                                                                                                                                                                           |

## Comprobaciones y solución de problemas

Comandos útiles:

```bash
pnpm remote:check                         # diagnóstico de configuración (sale con 1 si no está listo)
curl -fsS http://127.0.0.1:4000/api/config
curl -fsS https://TU_DOMINIO/api/config   # debe devolver {"publicUrl":"https://TU_DOMINIO"}
curl -i -X OPTIONS https://TU_DOMINIO/api/config -H "Origin: https://TU_DOMINIO" -H "Access-Control-Request-Method: POST"
pnpm --filter @nexo/server test -- remote.test.ts   # pruebas de proxies, CORS, cookies, IP real, URL pública e ICE
```

| Síntoma                                                | Causa probable y solución                                                                                                                                                                                                |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| El login no persiste o la sesión se pierde al recargar | Estás mezclando `http://127.0.0.1` con la URL HTTPS pública, o `COOKIE_SECURE=true` sin HTTPS. Entra siempre por la URL del túnel y usa `COOKIE_SECURE=auto`.                                                            |
| El limitador bloquea a todo el mundo a la vez          | Falta `NEXO_TRUSTED_PROXIES`: el servidor ve `127.0.0.1` y no lee la IP real. Añade la IP del proxy (normalmente `127.0.0.1,::1`) y reinicia.                                                                            |
| Un origen recibe error de CORS                         | Si la web y la API están en orígenes distintos, añade el origen exacto (esquema, dominio y puerto) a `NEXO_CORS_ORIGINS`. Si es el mismo dominio, no debería hacer falta.                                                |
| El WebSocket se cierra con `4403`                      | El `Origin` del navegador no está permitido. Abre la app desde `NEXO_PUBLIC_URL`/el mismo origen o añade ese origen a `NEXO_CORS_ORIGINS`.                                                                               |
| El WebSocket se cierra con `4401`                      | La cookie de sesión no llegó o caducó. Revisa `COOKIE_SECURE` y que el dominio de la cookie sea el del túnel.                                                                                                            |
| Las invitaciones salen con `http://127.0.0.1:4000`     | `NEXO_PUBLIC_URL` no está definido o el servidor no se reinició tras cambiarlo. `pnpm remote:check` compara la URL en marcha con la configurada.                                                                         |
| Hay llamada pero no se oye ni se ve                    | El túnel no transporta los medios. Usa Tailscale (mira `extraIceCandidates` en `/api/calls/config` o el candidato `100.x`) o configura coturn. Revisa que los participantes estén en redes que alcancen la IP anunciada. |
| La cámara o el micrófono no están disponibles          | Estás en `http://` fuera de localhost. Abre Nexo por HTTPS (`tailscale serve`, Cloudflare Tunnel) o usa `http://localhost` en la misma máquina.                                                                          |
| `remote:check` dice que el servidor no coincide        | El proceso en marcha tiene otra `NEXO_PUBLIC_URL` u otra configuración. Detenlo y vuelve a lanzar `pnpm start`.                                                                                                          |

## Seguridad recomendada

- No reenvíes el puerto 4000 en el router ni lo publiques en internet sin TLS delante.
- Confía solo en las IPs/CIDR reales del proxy (`127.0.0.1,::1` si es local). Cada entrada de `NEXO_TRUSTED_PROXIES` puede fijar la IP que ve el limitador y los registros.
- Mantén `HOST=127.0.0.1` siempre que el proxy corra en la misma máquina.
- En Tailscale, usa ACL o etiquetas para limitar quién alcanza el servidor; en Funnel, recuerda que queda abierto a internet.
- Usa contraseñas largas y únicas en las cuentas de Nexo, revisa los administradores de cada espacio y guarda copias de `data/` (SQLite y `uploads/`).
- No subas `.env` al repositorio: contiene credenciales de coturn o decisiones locales.
