import type { RegistrationStatus } from "./types";

const courseYear = 2027;
const entryYear = 2028;
const maxStudentsPerGroup = 8;
// Declared data-policy deadlines: docs/preinscripciones-privacidad.md. Changing
// either value changes what families accept, so privacy.version must change too.
const retention = { nonEnrolledDays: 90, cancelledDays: 30 };

export const targetSchoolOptions = [
  { value: "uncuyo", label: "Colegios de la UNCuyo." },
  { value: "etec", label: "ETec." },
  { value: "ambos", label: "Ambos (UNCuyo y ETec)." },
] as const;

export const relationshipOptions = [
  { value: "madre", label: "Madre" },
  { value: "padre", label: "Padre" },
  { value: "tutor", label: "Tutor/a" },
  { value: "otro", label: "Otro" },
] as const;

// Public-safe shared copy only. The server must read its own active configuration;
// neither a client cycle nor this public status grants submission authority.
export const preinscripcionConfig = {
  path: "/preinscripcion",
  courseYear,
  entryYear,
  startMonth: `${courseYear}-03`,
  endMonth: `${courseYear}-10`,
  // Operational state. "suspendidas" keeps the route public, replaces the form
  // with the notice below and makes the API refuse every submission.
  status: "suspendidas" as RegistrationStatus,
  maxStudentsPerGroup,
  grade: "séptimo grado",
  groups: [
    { id: "grupo-1", label: "Grupo 1", schedule: "Lunes y miércoles, 17:30 a 19:00.", etecOnly: false },
    { id: "grupo-2", label: "Grupo 2", schedule: "Martes y jueves, 17:30 a 19:00.", etecOnly: true },
    { id: "grupo-3", label: "Grupo 3", schedule: "Lunes y miércoles, 16:00 a 17:30.", etecOnly: false },
    { id: "grupo-4", label: "Grupo 4", schedule: "Martes y jueves, 16:00 a 17:30.", etecOnly: false },
  ],
  noPreferenceLabel: "Sin preferencia",
  program: {
    title: `Preinscripción ${courseYear} — Ingreso al Secundario ${entryYear}`,
    tagline: "Cada estudiante aprende a su ritmo. Nosotros lo acompañamos a llegar más lejos",
    features: [
      `Grupos de hasta ${maxStudentsPerGroup} estudiantes.`,
      "Tres horas semanales de clases presenciales.",
      "Dos encuentros semanales de 90 minutos.",
      "Un taller complementario mensual, un viernes de cada mes.",
      "Acceso a la plataforma educativa propia.",
      "Práctica y acompañamiento desde casa.",
      "Seguimiento personalizado.",
      "Preparación de marzo a octubre.",
    ],
    vacancyNotice: "Esta preinscripción no confirma una vacante ni garantiza resultados en los exámenes de ingreso. Nos comunicaremos para informar la disponibilidad de horarios y los pasos para formalizar la inscripción.",
  },
  terms: {
    version: "1",
    fees: "Las cuotas son mensuales y se abonan al comienzo de cada mes.",
    agreement: "El convenio educativo se entregará posteriormente y contendrá los detalles del curso y las condiciones económicas.",
    etecScheduleNote: "El horario del martes está destinado a los alumnos que aspiran a rendir el ingreso al ETec.",
    acceptanceLabel: "Leí y acepto la información del programa y las condiciones informativas de esta preinscripción.",
  },
  privacy: {
    version: "3",
    retention,
    notice: "El Instituto Ingenium usará los datos del estudiante y de su responsable para gestionar la preinscripción, contactarte y organizar los horarios. La solicitud se guarda mediante un proveedor de alojamiento de datos que presta el servicio por cuenta de Ingenium. No se divulgarán los datos públicamente ni se usarán para promociones, y cuando la inscripción se completa no se ceden a terceros ni se usan comercialmente. Podés contactar al instituto para solicitar el acceso, la rectificación o la supresión de tus datos.",
    retentionNotice: `Los datos no se conservan indefinidamente. Si la inscripción no se concreta, se eliminan ${retention.nonEnrolledDays} días después de iniciadas las clases; si se concreta, se eliminan ${retention.nonEnrolledDays} días después de terminado el cursado y rendidas las evaluaciones de ingreso; si cancelás la solicitud, se eliminan ${retention.cancelledDays} días después de la cancelación. Podés pedir la supresión antes de ese plazo.`,
    sensitiveDataNotice: "No incluyas diagnósticos médicos, certificados ni información sensible en las observaciones. No solicitamos DNI, domicilio completo ni documentación en esta etapa.",
    contactHref: "/#contacto",
    acceptanceLabel: "Leí el aviso de privacidad y doy mi consentimiento informado para gestionar esta solicitud.",
  },
  // Public suspension copy. Deliberately states only the family-facing reason
  // (schedule reorganization); infrastructure causes stay out of the website.
  suspension: {
    // The heading names the form, not the preregistrations: families can still
    // express interest over WhatsApp while the form is closed.
    title: "Formulario de preinscripción suspendido temporalmente",
    reason: "Estamos reorganizando los horarios de los grupos, por eso el formulario quedó momentáneamente cerrado. Pero podés anticiparnos tu interés por WhatsApp.",
    scarcity: "Los cupos son limitados. Cuanto antes nos escribas, más chances tenés de conseguir lugar en el horario que te interesa.",
    whatsappLabel: "Avisanos por WhatsApp",
    whatsappMessage: `Hola, me interesa la preinscripción ${courseYear}. ¿Me avisan cuando se reabra el formulario?`,
  },
  // Public copy for the private preview deployment only. This is family-facing
  // text, never configuration: the server gate lives in lib/preinscripcion/preview.ts
  // and no preview variable is ever exposed to client code.
  preview: {
    title: "Vista previa de prueba",
    notice: "Estás en una vista previa privada para probar el formulario. Usá solo datos ficticios o sintéticos: no ingreses datos personales reales. Lo que envíes en esta prueba no crea una preinscripción real, no reserva un cupo ni aparece en el listado habitual. El envío sirve únicamente para verificar el funcionamiento, sin reserva real.",
    submitLabel: "Enviar prueba (sin reserva real)",
    receiptTitle: "Esto fue una prueba, no una preinscripción real",
    receiptNotice: "La solicitud de prueba se guardó en un espacio separado solo para verificar el funcionamiento. No ocupa un cupo, no inicia una reserva y este comprobante no tiene validez real.",
    codeLabel: "Código de prueba",
  },
  closedNotice: "Las preinscripciones están cerradas.",
  suspendedNotice: "Las preinscripciones están suspendidas temporalmente.",
  successMessage: "¡Recibimos tu preinscripción!\n\nGracias por confiar en Ingenium.\n\nNos comunicaremos con vos para informarte sobre la disponibilidad de horarios y los pasos necesarios para formalizar la inscripción.",
} as const;
