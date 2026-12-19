# CRM dentro de Vincula

Preparación del 19 de diciembre de 2026. Estos cambios de código no publican ni
configuran el dominio por sí solos.

## Dominio y acceso

- Servir la instalación existente también en `https://crm.vincula.vip`, con TLS
  válido y el mismo servicio de Easypanel. Conservar el dominio anterior y el
  callback conjunto de Meta: no migrar datos, números ni secretos.
- En `crm.vincula.vip`, CSP permite como padres únicamente
  `https://vincula.vip` y `https://costos-y-proformas-ec.gptzecay.chatgpt.site`.
  El dominio anterior y cualquier otro host mantienen `X-Frame-Options: DENY`
  y `frame-ancestors 'none'`. No se habilita CORS ni se comparte una sesión
  mediante parámetros, tokens o mensajes entre ventanas.
- La autenticación de Supabase y la pertenencia a cada cuenta del CRM siguen
  siendo obligatorias. Una sesión previa del dominio de Easypanel no se
  transfiere al subdominio: el usuario debe iniciar sesión en el nuevo dominio.
- La pestaña de Vincula debe estar limitada a las personas autorizadas para la
  cuenta de EcoTouch. No reutilizar esa cuenta para negocios de terceros.
- El origen principal de Vincula y el CRM pertenecen al mismo sitio HTTPS,
  evitando depender de cookies de terceros para esa integración. El origen de
  plataforma sigue siendo otro sitio y puede necesitar abrir el CRM directamente
  si el navegador bloquea sus cookies. Mantener una opción de apertura directa.

## URL pública y redirecciones de autenticación

El inicio de sesión redirige a rutas relativas y funciona en el nuevo dominio sin
cambios de código. Los enlaces de alta y recuperación usan `window.location.origin`.

Al activar el subdominio, revisar la configuración de Supabase Auth:

1. Usar `https://crm.vincula.vip` como Site URL si pasa a ser el origen principal.
2. Añadir solo las redirecciones concretas que usa la aplicación en ese dominio y
   conservar las rutas todavía necesarias del dominio anterior; no añadir un
   comodín global.
3. La página de recuperación existente apunta a
   `/auth/callback?next=/reset-password`, pero esta versión no contiene esas rutas.
   Es un límite previo a esta integración; no se considera verificada la
   recuperación de contraseña por añadir el nuevo dominio.

Las invitaciones respetan `NEXT_PUBLIC_SITE_URL` cuando está configurada; si no,
usan los encabezados de host del proxy. Al convertir el nuevo dominio en el
principal, configurar `NEXT_PUBLIC_SITE_URL=https://crm.vincula.vip` y revisar
`ALLOWED_INVITE_HOSTS` para permitir únicamente los hosts propios que se
conservarán. No imprimir ni cambiar las demás variables del servidor.

## Verificación de publicación

- Confirmar los encabezados HTTPS del subdominio y del dominio anterior.
- Abrir el CRM desde la pestaña de Vincula, iniciar sesión y comprobar la cuenta
  correcta sin alterar usuarios ni datos de otros negocios.
- Comprobar navegación, cierre de sesión y una operación reversible autorizada.
  Las notas de voz requieren que el iframe delegue explícitamente `microphone`.
  Si Vincula tiene una política HTTP de micrófono restrictiva, también debe
  permitir `https://crm.vincula.vip` en esa política del padre. El CRM conserva
  su propia política `microphone=(self)`; la cámara permanece deshabilitada.
- Verificar que los webhooks y el dominio anterior siguen respondiendo.

Las pruebas de `src/lib/security-headers.test.ts` ejecutan el matcher real de
Next.js para los hosts aprobados, el dominio anterior y nombres parecidos. No
sustituyen la comprobación del proxy y del navegador después del despliegue.
