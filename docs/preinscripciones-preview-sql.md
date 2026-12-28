# Preinscripciones: persistencia de prueba aislada (vista previa)

Unidad T1 sobre S2–S3 de `odd/tasks/preview-pruebas-separadas.md`: la misma base
puede recibir pruebas del formulario **sin consumir cupos, sin bloquear
inscripciones reales y sin mezclarse con el listado habitual**, etiquetando los
datos de prueba como tales. Esta unidad es sólo SQL local: la migración
**no fue aplicada** a ningún proyecto alojado, no hay despliegue y no hay
panel de vista previa; el formulario y su API son la unidad siguiente (T2).

## Qué crea y qué no toca

Migración aditiva `202611170003_prereg_preview_isolation.sql`, en el esquema
privado existente `prereg_private` (que sigue fuera de los esquemas expuestos
de la Data API; esa configuración de plataforma no la cambia la migración y
debe revalidarse antes y después de aplicarla en un entorno autorizado):

| Objeto nuevo | Rol |
|---|---|
| `preview_registrations` | Filas de prueba, copia acotada del contrato real |
| `preview_cycle_groups` | Grupos válidos propios para validar `groups` (sólo validación) |
| `preview_rate_windows` | Contadores diarios propios, 5 por contacto/día UTC |
| `preview_access` | Singleton bloqueado con el digest SHA-256 del token (nace `NULL`) |
| `public.submit_preinscripcion_preview` | Único RPC expuesto, espejo del real |

No cambia ninguna tabla, función, trigger ni permiso real: los `revoke`
nombran únicamente los objetos nuevos de vista previa, sin operaciones sobre
el esquema compartido. No crea vistas ni políticas RLS, y **no hay panel**
ni RPC de listado/detalle/estado para la
vista previa: las funciones administrativas existentes siguen leyendo
exclusivamente los registros reales, así que ninguna fila de prueba aparece
en el listado habitual ni puede promoverse desde allí.

## Aislamiento (S2–S3)

- `is_test = true` está forzado en tres capas: columna
  `not null default true check (is_test = true)`, trigger que rechaza todo
  insert con `is_test` distinto de `true`, e inserción literal `true` del RPC.
  `status` sólo admite `'recibida'`.
- La tabla de prueba **no tiene columnas de grupo/slot confirmado**: una
  preinscripción de prueba nunca ocupa una vacante, por construcción.
- Sin claves foráneas hacia registros reales ni hacia grupos reales: la
  validación de grupos consulta únicamente `preview_cycle_groups`.
- Dedup, idempotencia y cuota propios: índice único
  `(course_year, student_hash)`, `idempotency_key` único con lock advisory de
  clave separada (`prereg-preview:key:`) y ventanas de tasa en tabla separada.
  El mismo estudiante (mismo `student_hash`, incluso con el mismo hash de
  contacto) puede existir en la tabla real y en la de prueba sin que ninguna
  de las dos bloquee, duplique ni descuente cuota a la otra.
- Limpieza del operador: no hay triggers que impidan actualizar o borrar
  filas y grupos de prueba; el propietario puede limpiarlos directamente.
  El check de `is_test` sigue impidiendo quitar la etiqueta de prueba.
- Todas las tablas nuevas tienen RLS habilitado sin políticas y revocados
  todos los permisos a `public`, `anon`, `authenticated` y `service_role`;
  el propietario/`postgres` es el único acceso directo, como en el esquema real.

## Contrato del RPC de vista previa

`public.submit_preinscripcion_preview` espeja firma, validación y resultados
de `public.submit_preinscripcion` (misma lista de argumentos en el mismo
orden, mismos acotes de columnas y mismos `{outcome}`: `created`/`replayed`
con `public_code`, y `conflict`/`duplicate`/`limited` sin comprobante).

La diferencia de acceso es deliberada y es la condición de publicación:

- `EXECUTE` se concede **sólo a `anon`**, el rol de la publishable API key.
  Esa clave es pública por diseño: quien la tenga puede *intentar* llamar el
  RPC, pero nunca basta por sí sola.
- Además, el servidor debe enviar la cabecera **`x-prereg-preview-token`**
  con un secreto de alta entropía que vive únicamente en el runtime de
  servidor del despliegue de vista previa. PostgREST expone las cabeceras de
  la petición como JSON en el ajuste **`request.headers`**; la función lo lee
  con `current_setting('request.headers', true)` y lo comprueba **primero**,
  antes de validar el payload, buscar la clave de idempotencia, aplicar el
  dedup o tocar la cuota. El nombre de la cabecera se busca sin distinción de
  mayúsculas.
- La comprobación hashea el token recibido (SHA-256) y lo compara contra el
  digest guardado en `prereg_private.preview_access`. El token en claro nunca
  se almacena ni se registra. Faltan cabeceras, JSON mal formado, token
  ausente/vacío/excesivo/incorrecto o digest aún no provisionado ⇒ error
  `42501` (`preview access denied`) sin insertar filas ni consumir cuota: el
  intento no revela si el estudiante existe ni si la clave ya se usó.
- Llamadas SQL directas (psql, SQL Editor) no pasan por la Data API y por lo
  tanto no tienen `request.headers`: quedan denegadas por diseño. Sólo el
  servidor de vista previa, llamando el RPC REST con la publishable key más
  la cabecera secreta, puede crear filas de prueba. La cabecera nunca debe
  enviarse desde el navegador ni existir en código del cliente.

## Provisión del digest (sólo operador)

La migración deja el singleton **sin provisionar** (`token_hash = NULL`) y no
contiene ningún digest en el repositorio, ni debe contenerlo nunca. Mientras
esté en `NULL`, toda llamada se deniega. El procedimiento seguro lo ejecuta
únicamente un operador autorizado como `postgres`, con cuenta individual:

1. Generar un token de alta entropía (por ejemplo 32 bytes aleatorios) y
   guardarlo **directamente** en el gestor de secretos del runtime de
   servidor del despliegue de vista previa. El token nunca va al repositorio,
   a documentación, a tickets, a logs ni al navegador; los valores de ejemplo
   de este documento son marcadores sin contenido. La variable es de servidor
   exclusivamente (jamás `NEXT_PUBLIC_*`): `PREINSCRIPCION_PREVIEW_TOKEN`,
   sólo en el runtime del despliegue de vista previa.
2. Calcular el digest en la máquina del operador, sin imprimir el token, por
   ejemplo `printf %s "$TOKEN" | sha256sum` en una terminal privada y sin
   historial compartido. Sólo el resultado (64 caracteres hex en minúsculas)
   sale de esa terminal.
3. Pegar **sólo el digest** en el SQL Editor (nunca el token) y confirmar:

   ```sql
   begin;
   update prereg_private.preview_access
     set token_hash = '<digest SHA-256 en hex minusculas>'
     where singleton;
   commit;
   ```

4. Verificar que existe exactamente una fila singleton y que el valor cumple
   el formato de 64 hex; no copiar el digest a tickets ni documentación
   (aunque no sirve como token, se trata como sensible hasta su rotación).
   El trigger de `preview_access` bloquea borrar la fila o cambiar
   `singleton`; el propietario sólo puede rotar o anular `token_hash`.

## Revocación y rotación

Revocar es inmediato y no depende del servidor: anular el digest cierra la
vista previa aunque el servidor siga enviando el token anterior. Ante una
sospecha de filtración, revocar primero y rotar después:

```sql
begin;
update prereg_private.preview_access set token_hash = NULL where singleton;
commit;
```

Luego generar un token nuevo, actualizar el secreto del runtime de servidor
de la vista previa y provisionar el digest nuevo con el procedimiento
anterior. El token anterior queda denegado desde el cambio en la base.

## Cierre cuando vuelva a ser público (S3)

Etiquetar como prueba alcanza para esta etapa. Al preparar una apertura
pública real: primero `token_hash = NULL` (la puerta de `anon` deja de
abrir), revisar que ninguna fila de prueba se promueva a real, y retirar el
RPC y las tablas sólo mediante una migración revisada y autorizada separada.
No se proporciona migración destructiva de reversión en esta unidad.

## Aplicación y verificación

Requiere autorización separada y un orden estricto, como `postgres`:

1. Base **desechable vacía** primero, con las migraciones previas aplicadas
   en orden y `prereg_private` confirmado fuera de los esquemas expuestos.
2. Aplicar `202611170003_prereg_preview_isolation.sql` una sola vez (no es
   idempotente para reaplicar a ciegas).
3. Ejecutar `supabase/tests/prereg_preview_isolation.sql` con
   `psql -X -v ON_ERROR_STOP=1`. Todo corre entre `BEGIN`/`ROLLBACK` con
   datos sintéticos: deniega cabecera ausente, token vacío, token incorrecto,
   acceso sin provisionar, roles `authenticated`/`service_role` y acceso
   directo a tablas; prueba el mismo estudiante en la tabla real y en la de
   prueba con snapshots intactos en ambos sentidos, cuotas separadas aunque
   compartan hash de contacto, bloqueo de `is_test=false` (también al
   actualizar), limpieza del operador, revocación (`token_hash = NULL`) y
   rotación de token.
4. En el repositorio, sin credenciales:

   ```sh
   pnpm exec node --test tests/preinscripcion-preview-sql.test.mjs
   ```

   Los chequeos Node son estructurales. El script SQL se ejecuta contra un
   PostgreSQL embebido desechable en loopback (datos sintéticos, rollback),
   sin proyecto alojado; eso no sustituye probar `request.headers` a través
   de la Data API real antes de dar la vista previa por operativa.

No se aplicó esta migración ni se configuró secreto, despliegue o proveedor
alguno en esta unidad; el formulario de vista previa y su API son T2.
