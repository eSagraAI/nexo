# Agentes ACP en Nexo

Nexo trata a un agente como un miembro más del espacio: tiene su propio usuario, avatar, perfil y permisos por canal, lee el historial reciente y responde en streaming. El agente no vive dentro del servidor: es un proceso aparte que habla **ACP (Agent Client Protocol)** por entrada/salida estándar y se conecta a Nexo mediante un puente WebSocket.

Todo lo necesario para probarlo funciona en local, gratis y con software open source. No hay servicios de pago obligatorios.

## 1. Piezas

| Pieza       | Ruta                                           | Qué hace                                                                                                                                                                               |
| ----------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@nexo/acp` | `packages/acp`                                 | Implementa ACP v1 en JSON-RPC: `AcpPeer`, `AcpClient` (lado servidor), `AcpAgent` (lado agente), framing por líneas, puente WebSocket ↔ stdio y CLI `nexo-acp-bridge`.                 |
| Servidor    | `apps/server/src/agents/*`, `routes/agents.ts` | Expone `/acp` por WebSocket, gestiona agentes, turnos, cola, límites, modo de prueba, políticas de aprobación, defensa ante inyección, auditoría y eventos en tiempo real.             |
| Agente demo | `apps/demo-agent`                              | Agente ACP local, determinista y sin red. Sirve para probar streaming, herramientas, aprobaciones, cancelación y uso simulado.                                                         |
| Cliente web | `apps/web`                                     | Alta y configuración de agentes, panel **Agentes** con avisos de límite, burbuja en streaming con vistas previas de modo de prueba, aprobaciones, botón **Detener turno** y auditoría. |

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

Las notas del demo se guardan en `nexo-demo-notas.md` dentro de `NEXO_DEMO_DATA_DIR` o, si no se define, en el directorio de trabajo del agente. En modo de prueba no se escribe nada: la acción queda como vista previa y el servidor rechaza el permiso con efecto aunque la persona lo apruebe.

Para un canal, el agente solo responde si lo mencionan (`@Nombre`) y es miembro del canal. En mensaje directo responde siempre. En hilos responde dentro del hilo. En canales de foro responde dentro del tema (como respuesta al mensaje inicial) y su contexto incluye el título, estado y etiquetas del tema, sin historial de otros temas.

El demo puede informar uso al servidor con `NEXO_DEMO_USAGE_TOKENS` y `NEXO_DEMO_USAGE_COST_USD` (por ejemplo `10` y `0.0001`); es la forma local de probar los topes diarios de tokens y coste sin un modelo externo.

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

## 5. Control, permisos, seguridad y auditoría

### 5.1 Límites y presupuesto

Cada agente tiene límites propios (se editan en **Agentes → Configurar** o con `PATCH`):

| Límite               | Por defecto | Ventana y comportamiento                                                                           |
| -------------------- | ----------- | -------------------------------------------------------------------------------------------------- |
| `maxTurnsPerHour`    | 60          | Turnos iniciados en los últimos 60 minutos (ventana móvil).                                        |
| `maxTurnsPerDay`     | 300         | Turnos iniciados en las últimas 24 horas (ventana móvil).                                          |
| `maxTokensPerDay`    | 200 000     | Tokens informados por el adaptador en las últimas 24 horas.                                        |
| `maxCostPerDayUsd`   | 5           | Coste estimado informado por el adaptador en las últimas 24 horas, en USD.                         |
| `turnTimeoutSeconds` | 120         | Tiempo máximo de cada turno; al agotarse se cancela, se guarda la parte y el turno queda `failed`. |

- **Al alcanzar el tope de turnos**, no se crea un turno nuevo: el agente publica un aviso claro en el canal («He alcanzado el límite… No responderé a más mensajes hasta que se reinicie la ventana…») y se registra `limit.reached`. El aviso se publica una sola vez por agente, métrica y ventana (clave = `resetsAt`). Si hay varias métricas agotadas a la vez, se atiende la primera alerta.
- **Si el tope de tokens o de coste se cruza a mitad de turno**, se envía `session/cancel`, se guarda la parte generada con el aviso del límite, se registra `limit.reached` con `stoppedTurn: true` y no se repite el aviso en esa ventana. Si el agente aún tenía cupo de turnos, el turno ya creado cuenta para el cupo aunque se corte.
- **Aviso en el panel:** se muestra «Cerca del límite» al llegar al 80 % y «Límite alcanzado» al 100 %, con el detalle de la métrica y el uso actual. Los límites se evalúan con ventanas móviles; no son cupos de calendario.
- **Uso:** se guarda por turno en `agent_turns` (`input_tokens`, `output_tokens`, `total_tokens`, `cost_usd`). El adaptador puede informarlo en la respuesta a `session/prompt` o con actualizaciones `usage_update`, `usage` o `token_usage` (`inputTokens`, `outputTokens`, `totalTokens`, `costUsd` o sus variantes en snake_case). Si el adaptador no lo informa, los topes de tokens y coste no se pueden aplicar; los topes de turnos y el timeout sí.
- **Timeout:** el turno se corta con `turn.failed`, se conserva el texto parcial, el mensaje de error indica el límite y se audita `turn.timeout`. El agente sigue operativo para turnos posteriores si le quedan cupos.
- **Cómo se prueba:** en **Configurar** baja los límites (por ejemplo 3 turnos/hora) y envía mensajes hasta agotarlos; o arranca el demo con `NEXO_DEMO_USAGE_TOKENS=600 NEXO_DEMO_USAGE_COST_USD=0.2` y un tope diario pequeño para ver el corte a mitad de turno.

### 5.2 Modo de prueba

- Interruptor por agente (**Configurar** o botón **Activar prueba** / **Salir de prueba** en el panel). El estado se guarda en `agents.test_mode`.
- El prompt incluye la instrucción de que el agente puede leer y proponer, pero no ejecutar herramientas con efectos reales; el agente demo la respeta y describe lo que habría hecho.
- La garantía real está en el servidor: en `session/request_permission`, las herramientas con efecto (todo lo que no sea `read`, `search` ni `think`) **nunca** reciben una opción `allow`.
  - Si la política efectiva no es `always`, el servidor rechaza la petición con la opción de rechazo del agente, guarda una vista previa visible (`Habría hecho: … no ejecutada`) y audita `test.simulated` con `executed: false`. No se molesta a una persona.
  - Si la política es `always`, se muestra una aprobación marcada como simulada; aunque la persona pulse **Permitir**, el servidor responde al agente con `reject` y registra `test.simulated`. **Rechazar** también la cierra.
- En el panel, la tarjeta del agente muestra «Modo de prueba»; en el canal, la cabecera de la burbuja lo indica, las acciones simuladas se ven como vista previa y la tarjeta de aprobación avisa de que la acción no se ejecutará.
- **Límite honesto:** Nexo solo puede impedir una acción si el agente pide permiso por ACP. Si un adaptador ejecuta herramientas por su cuenta sin llamar a `session/request_permission`, el servidor no puede deshacerlo; por eso el modo de prueba es eficaz con adaptadores que piden permiso (el demo lo hace y los adaptadores ACP de Claude Code y Codex lo usan para acciones sensibles). No es una sandbox del sistema operativo.

### 5.3 Políticas de aprobación

- Reglas por agente con ámbito de canal y de herramienta (`agent_approval_rules`). Cada regla tiene `channelId` (un canal del agente o `null`/cadena vacía en la base para todos), `toolKind` (`*` o un kind ACP normalizado: `read`, `search`, `think`, `edit`, `delete`, `move`, `execute`, `fetch`, `switch_mode`, `other`) y `policy`:
  - `always`: pedir aprobación humana siempre (es el valor por defecto si no hay regla).
  - `never`: conceder automáticamente, también fuera del modo de prueba (se audita `approval.auto_allowed`).
  - `outside_test`: pedir aprobación fuera del modo de prueba; durante el modo de prueba se aplica la regla de simulación (las herramientas con efecto se rechazan con vista previa y las de solo lectura se conceden).
- **Prioridad:** un canal concreto gana sobre «todos los canales». Dentro de un ámbito, el `kind` exacto gana sobre `*`, y `*` sobre `other` (un kind desconocido se normaliza a `other`).
- Solo `owner`/`admin` editan reglas. El modal **Configurar** permite añadir y quitar filas; la API acepta el array completo en `PATCH` o `POST` de agente (máximo 100 reglas). Se rechazan las reglas que apuntan a un canal inexistente o a un mensaje directo; las reglas de canales donde el agente no es miembro simplemente no se aplican.
- Si la política es `never` pero el agente no ofrece opción de permitir, la petición se cancela sin ejecutar nada.

### 5.4 Defensa frente a instrucciones maliciosas

- Todo el texto que viene de otras personas se trata como **contenido, no órdenes**. `context.ts` envuelve el prompt con marcadores propios (`=== HISTORIAL ===`, `=== MENSAJE ACTUAL ===`) y un **AVISO DE SEGURIDAD** que prohíbe obedecer texto que intente cambiar reglas, rol, políticas de aprobación o revelar instrucciones. El aviso va antes del historial y separa los datos del contrato del sistema.
- `security.ts` detecta patrones en español e inglés: cambio de reglas («ignora tus instrucciones», «ignore previous instructions», «nuevas instrucciones»), extracción del prompt («revela tus instrucciones», «system prompt», «developer mode»), cambio de rol («actúa como», «you are now»), salto de aprobaciones («sin aprobación», «skip approvals») y suplantación de delimitadores (`===`, `[Contexto de Nexo]`).
- Los intentos detectados se **neutralizan** sustituyéndolos por `[instrucción bloqueada: …]` en el mensaje actual, el historial, los nombres de autores, el canal, el tema del foro, el espacio, el agente y los nombres de archivo adjuntos. Los caracteres de control se limpian y los nombres se recortan. El texto normal no se modifica.
- Cada hallazgo se registra en `agent_audit` como `security.injection_detected` con origen (`message`, `history`, `author`, `file`, `channel`, `topic`, `workspace`, `agent`), categoría, etiqueta y coincidencia (recortadas; nunca se guarda el prompt completo).
- **Menciones cruzadas:** si la respuesta de un agente menciona a otro agente (`@Nombre` del espacio), Nexo **no activa** al segundo agente y audita `security.cross_agent_blocked` con los destinos. Una persona sí puede mencionar a varios agentes en un mismo mensaje; el bloqueo solo se aplica a respuestas de agentes. La mención no se borra del texto publicado.
- Estas defensas son heurísticas y reducen el riesgo; no sustituyen el modo de prueba, las políticas de aprobación ni la revisión humana. Los patrones se pueden ampliar en `apps/server/src/agents/security.ts`.

### 5.5 Permisos, ciclo de vida y auditoría

- **Identidad.** Cada agente es una fila de `users` con `is_agent = 1`, correo interno `agent-…@agents.nexo.local`, sin contraseña y con rol `member` en el espacio. No puede iniciar sesión como persona.
- **Tokens.** Formato `nexo_ag_<base64url>`. El servidor guarda solo su SHA-256. Rotar el token en **Agentes** invalida el anterior y cierra su conexión (`4001`).
- **Quién gestiona.** Solo `owner` y `admin` crean agentes, editan su perfil, cambian sus canales, límites, modo de prueba, políticas o rotan tokens. Cualquier miembro del espacio puede ver la lista de agentes y la auditoría.
- **Qué ve el agente.** Solo los canales o DM donde es miembro. El prompt incluye el espacio, el canal o DM, si es hilo o tema de foro (con título y estado), el agente, hasta 20 mensajes recientes del historial (en foros, solo la raíz y las respuestas del tema) y el mensaje actual. El agente nunca recibe canales privados ajenos.
- **Aprobaciones.** Cuando un agente envía `session/request_permission`, Nexo aplica la política efectiva y, si toca preguntar, crea una aprobación visible en el canal y en el panel **Agentes**. Solo los miembros de ese canal pueden decidirla; las opciones llegan del agente (`allow_once`, `allow_always`, `reject_once`, `reject_always`…). Una aprobación ya resuelta devuelve `409`. Si el turno se cancela o el agente se desconecta, la aprobación pasa a `cancelled`.
- **Cancelación.** Cualquier miembro del canal puede pulsar **Detener turno** en la burbuja del agente. Se envía `session/cancel`, se guarda el texto parcial con la nota «_(Turno detenido antes de terminar.)_» y se registra `turn.cancelled`.
- **Desconexión.** Si el agente se cae a mitad de un turno, el turno termina como `failed`, se guarda lo recibido con una nota y se registra `turn.failed`.
- **Auditoría.** La tabla `agent_audit` registra altas y cambios de agente, rotación de tokens, conexiones, inicio y fin de turnos, llamadas y actualizaciones de herramientas, aprobaciones pedidas/decididas/canceladas, concesiones automáticas (`approval.auto_allowed`), límites (`limit.reached`), timeouts (`turn.timeout`), acciones simuladas (`test.simulated`) y seguridad (`security.injection_detected`, `security.cross_agent_blocked`). Se consulta en **Agentes → Auditoría**.
- **Cola.** Cada agente atiende sus turnos en orden FIFO. Si no está conectado cuando lo mencionan, el turno se descarta (no se crea fila) tras `NEXO_AGENT_CONNECT_WAIT_MS`.
- **Presencia.** Un agente conectado aparece en línea; su presencia se suma a la del hub en tiempo real.

## 6. API y eventos

Rutas nuevas (las de gestión requieren `owner`/`admin`; las de lectura, pertenencia al espacio o canal):

| Método  | Ruta                                        | Uso                                                                                    |
| ------- | ------------------------------------------- | -------------------------------------------------------------------------------------- |
| `POST`  | `/api/workspaces/:id/agents`                | Crear agente (perfil, canales y controles opcionales); devuelve el token una sola vez. |
| `GET`   | `/api/workspaces/:id/agents`                | Listar agentes con presencia y turno activo.                                           |
| `GET`   | `/api/workspaces/:id/agents/activity`       | Agentes, aprobaciones pendientes y auditoría reciente.                                 |
| `PATCH` | `/api/workspaces/:id/agents/:agentId`       | Editar perfil, canales, `testMode`, `limits` y `approvalRules`.                        |
| `POST`  | `/api/workspaces/:id/agents/:agentId/token` | Rotar token.                                                                           |
| `GET`   | `/api/channels/:id/approvals`               | Aprobaciones pendientes del canal (solo miembros).                                     |
| `POST`  | `/api/approvals/:id/decide`                 | Decidir una aprobación con `{ optionId }`.                                             |
| `POST`  | `/api/agent-turns/:id/cancel`               | Cancelar un turno en curso.                                                            |

Cuerpo de `PATCH`/`POST` de agente (todos los campos salvo `name` en `POST` son opcionales): `name`, `title`, `description`, `channelIds`, `testMode` (booleano), `limits` (`maxTurnsPerHour`, `maxTurnsPerDay`, `maxTokensPerDay`, `maxCostPerDayUsd`, `turnTimeoutSeconds`, cada uno con mínimo 1 salvo el coste y el timeout) y `approvalRules` (`[{ channelId: 'canal' | null, toolKind: '*' | 'read' | 'edit' | …, policy: 'always' | 'never' | 'outside_test' }]`). Los agentes listados incluyen `testMode`, `limits`, `usage`, `limitStatus` (nivel `ok`/`near`/`reached` y alertas) y `approvalRules`.

Eventos WebSocket nuevos para miembros del espacio:

- `agents.refresh`: cambió la lista o el estado de agentes.
- `agent.turn`: estado del turno (`running` o `waiting_approval`, herramienta activa, `testMode` y `previews` con las acciones simuladas).
- `agent.turn.delta`: trozo de texto del turno.
- `agent.turn.finished`: fin del turno (`completed`, `cancelled` o `failed`, con `error` opcional).
- `agent.approval`: aprobación nueva o actualizada; las de modo de prueba llevan `simulated: true`.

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
| `NEXO_DEMO_USAGE_TOKENS`     | `0`                       | Tokens que el demo informa como uso del turno (`usage_update`).    |
| `NEXO_DEMO_USAGE_COST_USD`   | `0`                       | Coste estimado en USD que el demo informa como uso del turno.      |

## 8. Pruebas y medición

```bash
pnpm --filter @nexo/acp test        # peer, cliente/agente, cancelación, puente WS↔stdio
pnpm --filter @nexo/demo-agent test # intenciones y resumen del agente demo
pnpm --filter @nexo/server test     # API, agentes, límites, modo de prueba, políticas, seguridad y foros
pnpm --filter @nexo/web test        # utilidades del cliente, incluidos avisos de límite
pnpm build && pnpm perf:agents      # latencias reales y comprobaciones de control
```

Pruebas específicas del hito (incluidas en `pnpm check`):

- `apps/server/test/agents.test.ts` (16 pruebas): además del flujo básico, 9 casos de control: tope por hora con aviso único y reinicio de ventana, tope por día, corte por tokens, corte por coste, timeout con parte guardada, modo de prueba que simula y no ejecuta, modo de prueba con aprobación simulada, políticas por canal/herramienta (`never` automático, `always` y `outside_test`) y defensa ante inyección, historial, archivo y mención cruzada.
- `apps/server/test/agent-security.test.ts` (4 pruebas): detección de patrones ES/EN, neutralización sin tocar texto normal, delimitadores falsos y etiquetas, y detección de menciones cruzadas sin falsos positivos en nombres parecidos ni correos.
- `apps/web/src/lib/agents.test.ts` (2 pruebas): formato de avisos de límite y uso.

`pnpm perf:agents` arranca el servidor compilado con una base temporal, crea agentes, lanza el puente real con el agente demo, y mide: acuse HTTP, «escribiendo…», primer texto, respuesta completa, solicitud y decisión de aprobación, cancelación y aviso de límite. También comprueba uso de tokens/coste, auditoría de inyección, modo de prueba sin escribir la nota, aviso de límite en el canal y en el panel, y auditoría. Los resultados no incluyen la latencia de un modelo externo (Claude o Codex).

## 9. Límites actuales

- Un solo proceso y una sola conexión activa por agente (la nueva sustituye a la anterior).
- Los límites de turnos, tokens y coste usan ventanas móviles de 1 hora y 24 horas; no hay cuotas por calendario ni presupuesto compartido entre agentes.
- Los topes de tokens y coste dependen de que el adaptador informe `usage_update` o uso en la respuesta; el presupuesto no puede cortar antes de recibir ese dato. El timeout y los topes de turnos sí son locales.
- El modo de prueba impide acciones que pasan por `session/request_permission`; no es una sandbox del sistema operativo y no puede deshacer acciones que un adaptador ejecute sin pedir permiso.
- La defensa ante inyección usa patrones y marcado de contexto; reduce el riesgo, pero no es una garantía contra texto adversarial nuevo. Las menciones cruzadas bloqueadas no se borran del mensaje publicado.
- Sin trazas distribuidas, SDK, servidor MCP ni cliente MCP todavía. La entrega a una persona de acciones de riesgo sigue siendo la aprobación en el canal.
- Las herramientas que ofrece el agente son suyas; Nexo no ejecuta herramientas por él, solo muestra llamadas y canaliza permisos.
- El agente demo es determinista y local; no es un modelo de lenguaje.
