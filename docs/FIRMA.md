# Firma de código gratuita (para que Windows no advierta)

DoryCast es software libre (GPL v3), así que puede pedir la firma gratuita de la **SignPath Foundation** (signpath.org, programa para proyectos de código abierto). Verificá las condiciones vigentes en su sitio antes de empezar.

## Qué piden (a la fecha de escribir esto, confirmar en su sitio)
- Repositorio público con una licencia de código abierto reconocida: **hecho** (`LICENSE`, GPL v3, repositorio público).
- Proyecto activo, sin software malicioso, con README que describa qué hace y sin firmar código de terceros: **hecho**.
- Compilar y firmar desde GitHub Actions (no desde una PC): **hecho** (`release.yml`).
- Una solicitud manual (formulario en signpath.org); la aprobación puede tardar días.

## Pasos
1. Pedir el alta del proyecto en signpath.org (programa Foundation / OSS).
2. Con la cuenta aprobada: instalar la app «SignPath GitHub App» en el repositorio y crear en SignPath el proyecto y la política de firma.
3. En `release.yml`, después de compilar el instalador de Windows: subir el `.exe` como artefacto, llamar a la acción `signpath/github-action-submit-signing-request` y reemplazar el `.exe` por el firmado antes de adjuntarlo a la publicación. Secreto necesario: el token de API de SignPath (`SIGNPATH_API_TOKEN`).
4. Ojo con las actualizaciones: el archivo `.sig` y `latest.json` son de **Tauri** (clave `TAURI_SIGNING_PRIVATE_KEY`) y no tienen que ver con SignPath. Si el `.exe` se firma con SignPath después de generar la firma de Tauri, hay que volver a firmarlo con Tauri (`tauri signer sign`) y regenerar `latest.json`. Hay que armar ese paso con cuidado.

## Alternativas
Microsoft Store (la firma la pone Microsoft; pago único chico de registro) o un certificado de firma de código económico para proyectos libres. Aun firmado, SmartScreen puede tardar un tiempo en «tomar confianza» según las descargas.

## Estado
Sin hacer: la solicitud a SignPath la tiene que hacer el autor (Andrés), y el paso 3 se agrega al flujo cuando exista la cuenta aprobada. No se modificó `release.yml` para eso porque no se puede probar sin cuenta.
