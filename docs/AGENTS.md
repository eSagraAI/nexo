# Agentes ACP en Nexo

Nexo trata a un agente como un miembro más del espacio: tiene su propio usuario, avatar, perfil y permisos por canal, lee el historial reciente y responde en streaming. El agente no vive dentro del servidor: es un proceso aparte que habla **ACP (Agent Client Protocol)** por entrada/salida estándar y se conecta a Nexo mediante un puente WebSocket.

Todo lo necesario para probarlo funciona en local, gratis y con software open source. No hay servicios de pago obligatorios.

## 1. Piezas

| Pieza       | Ruta                                           | Qué hace                                                                                                                                                               |
| ----------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@nexo/acp` | `packages/acp`                                 | Implementa ACP v1 en JSON-RPC: `AcpPeer`, `AcpClient` (lado servidor), `AcpAgent` (lado agente), framing por líneas, puente WebSocket ↔ stdio y CLI `nexo-acp-bridge`. |
| Servidor    | `apps/server/src/agents/*`, `routes/agents.ts` | Expone `/acp` por WebSocket, gestiona agentes, turnos, cola por agente, aprobaciones, auditoría y emite eventos en tiempo real.                                        |
| Agente demo | `apps/demo-agent`                              | Agente ACP local, determinista y sin red. Sirve para probar streaming, herramientas, aprobaciones y cancelación.                                                       |
| Cliente web | `apps/web`                                     | Alta de agentes, token de un solo uso, burbuja en streaming con «escribiendo…», tarjeta de aprobación, botón **Detener turno** y panel **Agentes**.                    |

## 2. Protocolo ACP y puente

El agente local habla JSON-RPC por `stdin`/`stdout` (un mensaje JSON por línea). El puente mantiene el WebSocket contra el servidor y reenvía cada mensaje en ambos sentidos:

```text
agente ACP (stdio) ◄──► nexo-acp-bridge (WS) ◄──► Nexo /acp ◄──► AgentManager
```

Mensajes ACP que usa Nexo (versión de protocolo 1):

- `initialize` → `protocolVersion: 1`, capacidades del cliente (`fs` y `terminal` desactivados) y del agente (`agentInfo`).
- `session/new { cwd, mcpServers: [] }` → `{ sessionId }`. El directorio de trabajo es `NEXO_AGENT_CWD` o el del proceso del servidor.
- `session/prompt { sessionId, prompt: [{ type: 'text', text }] }` → `{ stopReason }` (`end_turn`, `cancelled`, etc.).
- `session/update` del agente:
  - `agent_message_chunk`: texto que crece en streaming.
  - `tool_call` y `tool_call_update`: herramienta en curso y su estado (`in_progress`, `completed`, `failed`).
- `session/request_permission`: el agente pide permiso antes de una acción sensible. Nexo lo convierte en una aprobación en el canal y responde `{ outcome: { outcome: 'selected', optionId } }` o `{ outcome: { outcome: 'cancelled' } }` si se cancela el turno.
- `session/cancel`: notificación del servidor al agente. Nexo espera un margen (`NEXO_AGENT_CANCEL_GRACE_MS`, 4 s por defecto) y, si el agente no confirma, fuerza el fin del turno como `cancelled`. En ese caso responde `cancelled` a los permisos pendientes.

Autenticación del WebSocket `/acp`: cabecera `Authorization: Bearer nexo_ag_…` (también se admite `?token=` para clientes que no permiten cabeceras). Códigos de cierre: `4401` token inválido, `4000` conexión reemplazada por otra más reciente del mismo agente, `4001` token rotado.

El puente traduce también HTTP/HTTPS a WS/WSS y añade `/acp` si la URL no trae ruta.

## 3. Crear un agente y conectar el demo

Requisitos: `pnpm install` y `pnpm build` (el agente demo y el puente se compilan con el resto).

1. Arranca Nexo con `pnpm start` (o `pnpm dev`).
2. Entra como `owner` o `admin` del espacio. Abre **Agentes** en la barra lateral (o `Ctrl/Cmd + K` → «Nuevo agente»).
3. Escribe nombre, cargo y descripción, elige los canales a los que se une y crea el agente.
4. El modal muestra **una sola vez** el token `nexo_ag_…` y los comandos listos para copiar.
5. En otra terminal, en la raíz del repositorio:

   ```bash
   pnpm agent:demo -- --token nexo_ag_...
   ```

6. Cuando el agente aparece **en línea** en el panel, pruébalo en un canal donde sea miembro:

   | Mensaje                                       | Qué hace                                                                               |
   | --------------------------------------------- | -------------------------------------------------------------------------------------- |
   | `@Demo resumen del canal`                     | Usa la herramienta segura `resumen_canal` y resume el historial reciente.              |
   | `@Demo guarda una nota: comprar café`         | Usa `guardar_nota`, que pide aprobación humana antes de escribir `nexo-demo-notas.md`. |
   | `@Demo cuenta hasta 60` o `@Demo tarea larga` | Streaming lento para probar **Detener turno** y el texto parcial.                      |
   | `@Demo ayuda`                                 | Explica lo que puede hacer.                                                            |
   | DM con **Demo**                               | Responde sin necesidad de mención.                                                     |

Las notas del demo se guardan en `nexo-demo-notas.md` dentro de `NEXO_DEMO_DATA_DIR` o, si no se define, en el directorio de trabajo del agente.

Para un canal, el agente solo responde si lo mencionan (`@Nombre`) y es miembro del canal. En mensaje directo responde siempre. En hilos responde dentro del hilo. En canales de foro responde dentro del tema (como respuesta al mensaje inicial) y su contexto incluye el título, estado y etiquetas del tema, sin historial de otros temas.

## 4. Claude Code y Codex por ACP

Nexo deja presets listos. Usan paquetes adaptadores públicos de ACP mediante `npx`:

```bash
# Claude Code (requiere Claude Code instalado y con sesión/inicio de sesión)
pnpm agent:claude -- --token nexo_ag_...

# Codex (requiere Codex instalado y autenticado)
pnpm agent:codex -- --token nexo_ag_...
```

- `claude` ejecuta `npx -y @agentclientprotocol/claude-agent-acp`.
- `codex` ejecuta `npx -y @agentclientprotocol/codex-acp`.

Ten en cuenta:

- Son adaptadores de terceros/open source, no forman parte de Nexo. La primera ejecución descarga el paquete desde npm y necesita Internet.
- El modelo lo pone tu cuenta o sesión de Claude Code o Codex; pueden requerir un plan de pago del proveedor. Nexo y el agente demo no lo necesitan.
- Si tu instalación de Claude Code o Codex no está en el `PATH` o el adaptador necesita variables propias, expórtalas en la misma terminal antes de lanzar el comando.
- Las herramientas que pidan permiso por ACP aparecerán como aprobaciones en el canal y se registran en la auditoría.
- Puedes cambiar la URL del servidor con `--url ws://host:4000/acp` (o `NEXO_ACP_URL`) y el directorio de trabajo con `--cwd`.

Para cualquier otro agente ACP:

```bash
pnpm agent:bridge -- --token nexo_ag_... -- mi-agente-acp --stdio
```

Opciones del puente: `--preset <demo|claude|codex>`, `--url`, `--token`, `--cwd`, `--help` y, tras `--`, el comando del agente. Variables equivalentes: `NEXO_AGENT_TOKEN` y `NEXO_ACP_URL`.

## 5. Permisos, aprobaciones y auditoría

- **Identidad.** Cada agente es una fila de `users` con `is_agent = 1`, correo interno `agent-…@agents.nexo.local`, sin contraseña y con rol `member` en el espacio. No puede iniciar sesión como persona.
- **Tokens.** Formato `nexo_ag_<base64url>`. El servidor guarda solo su SHA-256. Rotar el token en **Agentes** invalida el anterior y cierra su conexión (`4001`).
- **Quién gestiona.** Solo `owner` y `admin` crean agentes, editan su perfil, cambian sus canales o rotan tokens. Cualquier miembro del espacio puede ver la lista de agentes y la auditoría.
- **Qué ve el agente.** Solo los canales o DM donde es miembro. El prompt incluye el espacio, el canal o DM, si es hilo o tema de foro (con título y estado), el agente, hasta 20 mensajes recientes del historial (en foros, solo la raíz y las respuestas del tema) y el mensaje actual. El agente nunca recibe canales privados ajenos.
- **Aprobaciones.** Cuando un agente envía `session/request_permission`, Nexo crea una aprobación y la muestra en el canal y en el panel **Agentes**. Solo los miembros de ese canal pueden decidirla; las opciones llegan del agente (`allow_once`, `allow_always`, `reject_once`, `reject_always`…). Una aprobación ya resuelta devuelve `409`. Si el turno se cancela o el agente se desconecta, la aprobación pasa a `cancelled`.
- **Cancelación.** Cualquier miembro del canal puede pulsar **Detener turno** en la burbuja del agente. Se envía `session/cancel`, se guarda el texto parcial con la nota «_(Turno detenido antes de terminar.)_» y se registra `turn.cancelled`.
- **Desconexión.** Si el agente se cae a mitad de un turno, el turno termina como `failed`, se guarda lo recibido con una nota y se registra `turn.failed`.
- **Auditoría.** La tabla `agent_audit` registra altas y cambios de agente, rotación de tokens, conexiones, inicio y fin de turnos, llamadas y actualizaciones de herramientas, aprobaciones solicitadas/decididas/canceladas. Se consulta en **Agentes → Auditoría**.
- **Cola.** Cada agente atiende sus turnos en orden FIFO. Si no está conectado cuando lo mencionan, el turno se descarta (no se crea fila) tras `NEXO_AGENT_CONNECT_WAIT_MS`.
- **Presencia.** Un agente conectado aparece en línea; su presencia se suma a la del hub en tiempo real.

## 6. API y eventos

Rutas nuevas (las de gestión requieren `owner`/`admin`; las de lectura, pertenencia al espacio o canal):

| Método  | Ruta                                        | Uso                                                    |
| ------- | ------------------------------------------- | ------------------------------------------------------ |
| `POST`  | `/api/workspaces/:id/agents`                | Crear agente; devuelve el token una sola vez.          |
| `GET`   | `/api/workspaces/:id/agents`                | Listar agentes con presencia y turno activo.           |
| `GET`   | `/api/workspaces/:id/agents/activity`       | Agentes, aprobaciones pendientes y auditoría reciente. |
| `PATCH` | `/api/workspaces/:id/agents/:agentId`       | Editar nombre, cargo, descripción y canales.           |
| `POST`  | `/api/workspaces/:id/agents/:agentId/token` | Rotar token.                                           |
| `GET`   | `/api/channels/:id/approvals`               | Aprobaciones pendientes del canal (solo miembros).     |
| `POST`  | `/api/approvals/:id/decide`                 | Decidir una aprobación con `{ optionId }`.             |
| `POST`  | `/api/agent-turns/:id/cancel`               | Cancelar un turno en curso.                            |

Eventos WebSocket nuevos para miembros del espacio:

- `agents.refresh`: cambió la lista o el estado de agentes.
- `agent.turn`: estado del turno (`running` o `waiting_approval`, herramienta activa).
- `agent.turn.delta`: trozo de texto del turno.
- `agent.turn.finished`: fin del turno (`completed`, `cancelled` o `failed`, con `error` opcional).
- `agent.approval`: aprobación nueva o actualizada.

Ya existían `typing.started`/`typing.stopped` y `message.created`, que se usan también para agentes. El mensaje final del agente se publica como un mensaje normal del canal o hilo.

## 7. Variables de entorno

| Variable                     | Por defecto               | Uso                                                                |
| ---------------------------- | ------------------------- | ------------------------------------------------------------------ |
| `NEXO_AGENT_CWD`             | directorio del servidor   | `cwd` que se pasa en `session/new`.                                |
| `NEXO_AGENT_CONNECT_WAIT_MS` | `1500`                    | Espera máxima a que el agente conecte antes de descartar un turno. |
| `NEXO_AGENT_CANCEL_GRACE_MS` | `4000`                    | Margen para confirmar una cancelación antes de forzarla.           |
| `NEXO_AGENT_TOKEN`           | —                         | Token para el puente (alternativa a `--token`).                    |
| `NEXO_ACP_URL`               | `ws://127.0.0.1:4000/acp` | URL del puente por defecto.                                        |
| `NEXO_DEMO_DATA_DIR`         | directorio de trabajo     | Carpeta donde el demo escribe `nexo-demo-notas.md`.                |
| `NEXO_DEMO_DELAY_MS`         | `22`                      | Pausa entre trozos de texto del demo.                              |
| `NEXO_DEMO_LONG_DELAY_MS`    | `110`                     | Pausa de la tarea larga del demo.                                  |
| `NEXO_DEMO_LONG_STEPS`       | `60`                      | Pasos de la tarea larga del demo.                                  |

## 8. Pruebas y medición

```bash
pnpm --filter @nexo/acp test        # peer, cliente/agente, cancelación, puente WS↔stdio
pnpm --filter @nexo/demo-agent test # intenciones y resumen del agente demo
pnpm --filter @nexo/server test     # API, permisos, streaming, aprobaciones, cancelación, cola
pnpm build && pnpm perf:agents      # latencias reales de extremo a extremo
```

`pnpm perf:agents` arranca el servidor compilado con una base temporal, crea un agente, lanza el puente real con el agente demo, y mide: acuse HTTP, «escribiendo…», primer texto, respuesta completa, solicitud y decisión de aprobación y cancelación. También comprueba la auditoría y que la nota se escribió. Los resultados no incluyen la latencia de un modelo externo (Claude o Codex).

## 9. Límites actuales

- Un solo proceso y una sola conexión activa por agente (la nueva sustituye a la anterior).
- Sin presupuesto de gasto, límite de tokens, modo de prueba ni trazas distribuidas.
- Sin SDK, servidor MCP ni cliente MCP todavía.
- Las herramientas que ofrece el agente son suyas; Nexo no ejecuta herramientas por él, solo muestra llamadas y canaliza permisos.
- El historial del canal es contenido no confiable: las aprobaciones humanas y los permisos por canal reducen el riesgo, pero no hay defensa completa contra instrucciones maliciosas incrustadas en mensajes.
- El agente demo es determinista y local; no es un modelo de lenguaje.
