# Seguridad

Nexo está en alpha. Solo la última versión publicada (rama `main`) recibe correcciones de seguridad.

## Cómo reportar una vulnerabilidad

No abras un issue público con detalles de una vulnerabilidad.

Cuando el repositorio esté publicado en GitHub, usa **Security → Report a vulnerability** (avisos privados de seguridad de GitHub), que abre un canal privado con las personas mantenedoras. Si ese canal no está disponible, escribe en privado a la persona mantenedora a través de su perfil de GitHub.

Incluye:

- Versión de Nexo y sistema operativo.
- Pasos para reproducir el problema.
- Impacto esperado y qué datos podrían verse afectados.
- Una prueba de concepto, si la tienes.

Confirma que puedes reproducirlo en una instalación limpia y no incluyas datos reales de terceros. Responderemos lo antes posible, sin un plazo garantizado. Si el informe se acepta, coordinaremos contigo la divulgación y te daremos crédito salvo que prefieras lo contrario.

## Versiones con soporte

| Versión | Soporte |
| ------- | ------- |
| 0.2.x   | Sí      |
| < 0.2   | No      |

## Modelo de seguridad actual

- Nexo está pensado para uso local o para un equipo pequeño en una red de confianza. Antes de exponerlo a Internet usa HTTPS mediante un proxy inverso o túnel (ver [docs/REMOTE.md](docs/REMOTE.md)).
- Las sesiones usan cookies `HttpOnly`, `SameSite=Lax` y `Secure` cuando la petición llega por HTTPS o `COOKIE_SECURE=true`.
- Las contraseñas se guardan con `scrypt` y sal aleatoria. Los tokens de agente se guardan como hash SHA-256 y se muestran una sola vez.
- Cada ruta comprueba la sesión y la pertenencia al espacio o canal. Los archivos se sirven solo a miembros del canal o a quien los subió.
- La aplicación envía CSP, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy` y `Permissions-Policy`.
- Hay límite de tamaño de cuerpo, de archivos y de peticiones por minuto, con la IP real del cliente detrás de proxies de confianza.
- Las acciones administrativas, de foros, de agentes y de automatizaciones quedan en sus registros de auditoría. Las copias se pueden crear y restaurar con validación previa.

## Limitaciones conocidas

Antes de exponer Nexo a Internet, ten en cuenta que esta versión:

- No verifica correos, no ofrece recuperación de contraseña ni inicio de sesión único (SSO) o aprovisionamiento (SCIM).
- No cifra los datos en reposo ni las copias de seguridad; usa el cifrado de disco del sistema y protege la carpeta de datos.
- No tiene límites distribuidos ni alta disponibilidad: el limitador de peticiones, las llamadas activas y los WebSocket viven en un solo proceso.
- Sirve archivos desde el disco local, sin análisis antivirus ni vista previa de documentos.
- No tiene retención configurable ni federación entre espacios.
- El instalador de Windows no está firmado con un certificado de pago y las actualizaciones son manuales.
- Las defensas de los agentes (modo de prueba, políticas de aprobación y filtros de inyección) reducen el riesgo, pero no son una sandbox del sistema operativo.

## Despliegue recomendado

1. Usa HTTPS con un proxy inverso o un túnel (Cloudflare Tunnel o Tailscale) y valida con `pnpm remote:check`.
2. Mantén `HOST=127.0.0.1` si el proxy corre en la misma máquina y limita `NEXO_TRUSTED_PROXIES` a los proxies reales.
3. Haz copias de seguridad periódicas y prueba la restauración, no solo la copia.
4. Restringe los permisos del sistema de archivos de `data/` y de la carpeta de copias.
5. Mantén Node.js y las dependencias actualizadas, y revisa los avisos de seguridad de las dependencias antes de publicar una versión.
6. Revisa las cuentas con rol `owner` y `admin`: pueden gestionar el espacio, los canales y las copias.

## Fuera de alcance

- Ataques que requieren acceso físico al ordenador o a la carpeta de datos sin cifrar.
- Configuraciones deliberadamente inseguras, como exponer el servidor sin HTTPS o con `HOST=0.0.0.0` sin cortafuegos.
- Servicios de terceros que añadas por tu cuenta (por ejemplo, adaptadores de agente externos).
- Ingeniería social o phishing contra personas del equipo.
