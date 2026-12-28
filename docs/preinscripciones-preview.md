# Preinscripciones: vista previa privada de prueba

La vista previa habilita el formulario de `/preinscripcion` **solo** en el
despliegue de vista previa privada de la rama `feat/reactivar-preinscripciones`,
para verificar el funcionamiento con datos de prueba separados. No es una
apertura pública: en producción el formulario sigue suspendido exactamente
igual que antes, y la portada conserva su aviso de suspensión en todos los
entornos (incluida la vista previa).

## Puerta de activación (fail-closed, solo en el servidor)

La vista previa se activa únicamente cuando se cumplen **todas** estas
condiciones al momento de renderizar la página o de procesar el envío
(`lib/preinscripcion/preview.ts`, módulo exclusivo del servidor: solo lo
importan la página —Server Component— y el módulo de la API, nunca un
componente de cliente):

1. `VERCEL_ENV` es exactamente `preview`.
2. `VERCEL_GIT_COMMIT_REF` es exactamente `feat/reactivar-preinscripciones`.
3. Variables dedicadas de la rama, todas válidas:
   - `PREINSCRIPCION_PREVIEW_URL`: URL `https://` del proyecto de pruebas, sin
     credenciales, query, fragmento ni ruta (solo el origen).
   - `PREINSCRIPCION_PREVIEW_PUBLISHABLE_KEY`: clave publicable, con prefijo
     `sb_publishable_`.
   - `PREINSCRIPCION_PREVIEW_TOKEN`: 64 caracteres hexadecimales en minúscula
     (`0-9a-f`), generado como secreto aleatorio de la rama.

Si falta o es inválida cualquiera de las condiciones, la vista previa no se
activa. En un entorno `preview` el servidor **nunca** vuelve al almacenamiento
real: sin puerta válida responde `503` sin tocar ninguna base, y la página
muestra el aviso de suspensión sin formulario. En producción las variables de
vista previa se ignoran por completo y rige el comportamiento habitual
(suspendido, o el flujo real si el ciclo se abre).

Ninguna variable de vista previa usa prefijo `NEXT_PUBLIC_` ni llega al cliente:
los componentes del navegador reciben únicamente un booleano (`preview`)
decidido en el servidor. La URL, la clave publicable y el token existen solo en
el servidor.

## Envío de prueba

Con la puerta activa, `POST /api/preinscripcion` valida origen, formato,
idempotencia y datos igual que el flujo real, pero persiste llamando a la RPC
`submit_preinscripcion_preview` del proyecto de pruebas, con el mismo contrato
JSON de entrada y los mismos resultados (`created`/`replayed`/`conflict`/
`duplicate`/`limited`) que la RPC real:

- `apikey: <PREINSCRIPCION_PREVIEW_PUBLISHABLE_KEY>` (clave publicable).
- **Sin** encabezado `Authorization`: jamás se usa la clave de servicio real.
- `x-prereg-preview-token: <PREINSCRIPCION_PREVIEW_TOKEN>`, que la RPC de
  prueba exige para aceptar el envío.
- El hash de límite de envíos (`p_rate_hash`) se calcula con HMAC-SHA256 usando
  el token de vista previa como clave, con el mismo mensaje de contacto que el
  flujo real; el secreto de tasa real nunca cruza a las pruebas.

Si la RPC de prueba falla, el servidor responde `503` tras un único intento:
no hay reintento automático ni respaldo (fallback) al almacenamiento real.

La página muestra un aviso destacado en español antes del formulario: es una
vista previa de prueba, deben usarse solo datos ficticios o sintéticos, el
envío no crea una preinscripción real, no reserva un cupo ni aparece en el
listado habitual. El comprobante de una prueba exitosa también lo aclara: el
código de prueba no confirma ninguna reserva ni tiene validez real.

La persistencia aislada (tabla/RPC de prueba, etiquetado de los registros y su
verificación) corresponde al paso de persistencia de esta misma tarea; esta
puerta de aplicación solo habla con la RPC de prueba cuando está activa.

## Verificación local

Las variables `VERCEL_ENV=preview`, `VERCEL_GIT_COMMIT_REF=feat/reactivar-preinscripciones`
y las tres variables `PREINSCRIPCION_PREVIEW_*` pueden definirse en la terminal
solo para una corrida local de verificación — nunca commitear valores reales.
Sin `VERCEL_ENV=preview` el comportamiento local es el habitual.

## Cómo desactivar la vista previa

Desactivarla es quitarle cualquiera de las condiciones de la puerta; el efecto
es inmediato en el siguiente despliegue y no requiere tocar código:

1. En Vercel, eliminar (o dejar inválidas) las variables de entorno de la rama
   `feat/reactivar-preinscripciones` en el entorno **Preview**:
   `PREINSCRIPCION_PREVIEW_URL`, `PREINSCRIPCION_PREVIEW_PUBLISHABLE_KEY` y/o
   `PREINSCRIPCION_PREVIEW_TOKEN`. Con revisión de la tabla: basta que una no
   sea válida para que la puerta se cierre.
2. Alternativamente, rotar o revocar `PREINSCRIPCION_PREVIEW_TOKEN` en el
   proyecto de pruebas y en Vercel: la RPC deja de aceptar envíos con el token
   anterior.
3. Redeploy de la rama (o esperar el siguiente despliegue de vista previa) y
   verificar que `/preinscripcion` muestra el aviso de suspensión sin
   formulario y que `POST /api/preinscripcion` responde `503` sin guardar nada.

Al volver a abrir el ciclo real, esta vista previa debe permanecer desactivada:
si en algún momento se revisa, los datos etiquetados como prueba se tratan
según la política de retención habitual y nunca se mezclan con el listado real.
