# Seguridad

## Versiones con soporte

Nexo está en alpha. Solo la última versión de la rama `main` recibe correcciones de seguridad.

## Cómo reportar

No abras un issue público con detalles de una vulnerabilidad. Escribe a la persona mantenedora del repositorio por un canal privado e incluye:

- Versión y sistema operativo.
- Pasos para reproducir el problema.
- Impacto esperado y qué datos podrían verse afectados.
- Una prueba de concepto, si la tienes.

Recibirás una confirmación cuando sea posible. No prometemos un plazo fijo, pero trataremos el informe con prioridad.

## Modelo de seguridad actual

- Nexo está pensado para uso local o para un equipo pequeño en una red de confianza.
- Las sesiones usan cookies `HttpOnly`, `SameSite=Lax` y `Secure` cuando `COOKIE_SECURE=true`.
- Las contraseñas se guardan con `scrypt` y sal aleatoria.
- Cada ruta comprueba la sesión y la pertenencia al espacio o canal.
- Los archivos se sirven solo a miembros del canal o a quien los subió.
- La aplicación envía CSP, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy` y `Permissions-Policy`.
- Hay límite de tamaño de cuerpo, de archivos y de peticiones por minuto.

## Limitaciones conocidas

Antes de exponer Nexo a Internet, ten en cuenta que esta versión:

- No verifica correos ni ofrece recuperación de contraseña.
- No tiene auditoría, retención configurable ni cifrado en reposo.
- No tiene límites distribuidos; el rate limit vive en memoria de un proceso.
- No tiene alta disponibilidad ni puente de WebSocket entre réplicas.
- Sirve archivos desde el disco local, sin análisis antivirus.
- No incluye SSO, SCIM ni federación.

## Despliegue recomendado

1. Usa HTTPS con un proxy inverso.
2. Pon `COOKIE_SECURE=true` y `HOST=127.0.0.1` si el proxy está en la misma máquina.
3. Restringe el acceso de red al puerto del servidor.
4. Haz copias de seguridad de `data/nexo.db` y `data/uploads/`.
5. Revisa los permisos del sistema de archivos de `data/`.
6. Mantén Node.js y las dependencias actualizadas.
7. Prueba la restauración de una copia, no solo la copia.

## Fuera de alcance

- Ataques que requieren acceso físico al ordenador.
- Configuraciones deliberadamente inseguras, como exponer el servidor sin HTTPS.
- Servicios de terceros que añadas por tu cuenta.
