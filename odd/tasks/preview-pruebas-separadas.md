# Preinscripciones: vista previa privada con pruebas separadas
Rama `feat/reactivar-preinscripciones` desde `92d089f`. Sin merge ni apertura pública.
Estimación inicial: 380 líneas; primer diff: 1524. Cortes SQL y aplicación, feature-branch-chain.

## Specs
S1. «El formulario está conectado a Supabase ten en cuenta esto y habilita el formulario en vista previa»; «necesito acceder sin todavía habilitarla para el público».
S2. «Sí, con pruebas separadas (recomendado)»: «Usar la misma base, pero separar las pruebas para que no consuman cupos, bloqueen inscripciones reales ni se mezclen con el listado habitual.»
S3. «con etiquetarlos de alguna forma como datos de prueba es suficiente, luego si considerar cerrar cuando vuelva a ser público».

## Tasks
T1. S2-S3 | Persistencia de prueba aislada y verificación local | worker | 407b741 verificado localmente
T2. S1-S3 | Formulario y API de vista previa privada | worker | b83c052 + 468744b, revisión aprobada; 197/197 (18,9 s), lint, tipos, build y suspensión por defecto verificados
T3. S1-S3 | Verificar aislamiento, configurar y probar la vista previa protegida | parent | migración y configuración confirmadas; falta verificar el envío tras la rotación

## Log
L1. El formulario está conectado a Supabase ten en cuenta esto y habilita el formulario en vista previa
L2. No hay necesidad de inmutabilidad de los datos (en esta estapa pre inicio de ciclo) por lo que no me parece la política de "Evitar envíos ficticios para no contaminar los registros reales" con etiquetarlos de alguna forma como datos de prueba es suficiente, luego si considerar cerrar cuando vuelva a ser público
L3. Sí, con pruebas separadas (recomendado)
L4. ok guarda en memoria de Engram y determina como volver a activar el formulario en producción cuando se decida abrilo nuevamente.
L5. Por partes sobre la rama de trabajo (recomendado)
L6. Verificación inicial: 196/196 (27 s), lint, tipos, build y build de Preview con valores ficticios sin secretos en HTML/JS. PostgreSQL local 17.11 pasó. Se ajustaron permisos y limpieza de pruebas; verificación independiente local S1–S3 aprobada, SQL 17.11 y 65 pruebas focalizadas.
L7. Sí, mantener las dos partes (885 y 609 líneas). 41684ee passive; 407b741 high_risk, aprobado review-b0fdeb0ebfe305a1. Sin cambios remotos.
L8. Sí, aplicar solo la migración de pruebas. SQL 407b741 cargado, confirmación de Supabase en manos del operador.
L9. Aplicación: revisión high_risk review-eaace7af53e19059 aprobada tras R4-001; verificación independiente 39/39, origen normalizado y 22 rechazos.
L10. Confirmo Run query en Supabase puedes continuar
L11. Supabase: Success. No rows returned. Ramas publicadas: SQL 407b741 y app 468744b; integradas localmente por avance directo en feat/reactivar-preinscripciones. Primer despliegue 41684ee: acceso anónimo a página y API redirigido a SSO (302). No es la vista final.
L12. Listo los pasos de Vercel (creo que debo hacer click en Redeploy) todavía no hago el paso 3 en Supabase
L13. Vercel confirmó las tres variables para Preview. El hash del token se configura aparte en Supabase. No repetir la migración.
L14. 004e492 desplegado en Preview: página y API exigen Vercel SSO; producción sigue suspendida. El envío sintético devolvió 503; Supabase registró 42501 en la línea 26 del RPC. El hash ya estaba configurado: el par no coincidía.
L15. Operador renovó solo el token de Preview y su hash. Vercel confirmó la actualización en la rama y Supabase devolvió singleton=true. El listado no mostró una versión nueva tras pulsar Redeploy. Crear la nueva Preview desde la rama para verificar el envío, sin tocar main.
