# ADR 0001: local primero con SQLite

- **Estado:** aceptada
- **Fecha:** 2026-12-16
- **Contexto:** primera alpha de Nexo

## Contexto

Nexo quiere ser una alternativa open source a Slack que funcione en el ordenador de una persona o de un equipo pequeño, sin servicios de pago ni infraestructura obligatoria. El repositorio parte de cero y el primer hito debe ser verificable en este entorno.

Las opciones consideradas fueron:

1. Postgres, Valkey, S3 y OpenSearch desde el primer día.
2. SQLite integrado en Node.js, con archivos en disco.
3. Un servicio gestionado de terceros.

## Decisión

Usar **SQLite integrado de Node.js 24 (`node:sqlite`)** como fuente de verdad y el sistema de archivos local para los archivos subidos. El servidor es un monolito modular Fastify. No hay Docker, Postgres, Valkey, S3 ni OpenSearch obligatorios en esta etapa.

Detalles:

- Modo WAL y `synchronous=NORMAL`.
- Claves foráneas activadas.
- Migraciones SQL versionadas con `PRAGMA user_version`.
- Secuencia por canal con `UNIQUE (channel_id, seq)`.
- Archivos en `data/uploads/`, servidos por una ruta autenticada.
- Copias de seguridad = copiar `data/nexo.db` y `data/uploads/` con el servidor detenido o usando la API de backup de SQLite.

## Consecuencias

### Positivas

- Arranque en segundos, sin instalar servicios.
- Una sola dependencia de datos y menos superficie de configuración.
- Fácil de entender, probar y depurar.
- Ideal para uso personal, demos y equipos pequeños.
- El camino a Postgres queda abierto porque las consultas están encapsuladas en `store.ts`.

### Negativas

- Un solo escritor; no es adecuado para alta concurrencia.
- No hay alta disponibilidad ni réplica entre procesos.
- La presencia y el hub de WebSocket viven en memoria.
- La búsqueda con `LIKE` no escala a millones de mensajes.
- Los archivos comparten disco con la base; no hay cuotas ni almacenamiento externo.
- Las copias y la restauración son manuales.

## Alternativas descartadas

- **Postgres desde el inicio:** más potencia, pero añade instalación, migraciones y operación que el primer hito no necesita.
- **Servicio gestionado:** contradice el requisito local y sin pagos.
- **Archivos JSON:** sin transacciones, sin índices y con riesgo de corrupción.

## Cuándo revisar esta decisión

Revisar cuando ocurra cualquiera de estas señales:

- Más de 10.000 usuarios concurrentes o 200 mensajes/s sostenidos.
- Necesidad de alta disponibilidad o varias réplicas del servidor.
- Búsqueda p95 por encima de 300 ms con un corpus real.
- Archivos que superen el disco disponible o necesiten cuotas.
- Necesidad de auditoría, retención o cifrado gestionado.

## Plan de migración

1. Introducir una capa de repositorio con interfaces estables.
2. Crear el esquema Postgres equivalente y una herramienta de copia.
3. Migrar mensajes, canales, miembros y archivos en una ventana de mantenimiento.
4. Mover presencia a Valkey y archivos a S3.
5. Indexar búsqueda en OpenSearch.
6. Mantener SQLite como modo local opcional si el coste lo permite.
