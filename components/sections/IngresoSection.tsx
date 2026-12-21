import Link from "next/link";
import { ingeniumSectionsById } from "@/data/ingeniumSections";
import { preinscripcionConfig as config } from "@/lib/preinscripcion/config";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import Section from "@/components/ui/Section";
import SuspensionNotice from "@/components/preinscripcion/SuspensionNotice";

export default function IngresoSection() {
  const section = ingeniumSectionsById["ingreso-uncuyo"];

  return (
    <Section id={section.id}>
      <div className="section-shell">
        <div className="space-y-10">
          <div className="space-y-4 text-center">
              <h2 className="section-heading sm:text-3xl">{section.title}</h2>
              <p className="section-body">{section.body}</p>
              <p className="inline-flex items-center gap-2 rounded-full border border-[#bf8e57] bg-[linear-gradient(135deg,#fdf8f3,#f9e8d4)] px-4 py-1.5 text-sm font-semibold text-[var(--brand-copper-deep)] shadow-[0_4px_12px_rgba(139,94,60,0.1)]">
                App exclusiva para alumnos de INGENIUM
              </p>
            </div>

            <div className="grid gap-6 md:grid-cols-2">
              {section.items?.map((item) => (
                <Card key={item.title} className="flex h-full flex-col gap-3 text-left">
                  <h3 className="card-heading">{item.title}</h3>
                  {item.body ? <p className="section-secondary">{item.body}</p> : null}
                </Card>
              ))}
            </div>

            <p className="text-center text-sm font-medium text-[var(--ink-500)]">El acceso a la plataforma se solicita por WhatsApp</p>

            <div className="grid gap-4 sm:grid-cols-2">
            <div
              className="overflow-hidden rounded-[1.8rem] border border-[#e0754a]/30 bg-[linear-gradient(135deg,#fdf8f3,#f9e8d4)] p-6 shadow-[0_14px_30px_rgba(139,94,60,0.12)]"
            >
              <span className="inline-flex items-center gap-2 rounded-full border border-[#e0754a]/30 bg-[#e0754a]/10 px-3 py-1 text-xs font-semibold text-[#c45a2e]">
                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>
                Lengua
              </span>
              <h3 className="mt-3 font-display text-2xl text-[#8b5e3c]">Lengua</h3>
              <p className="mt-2 text-sm leading-relaxed text-[#8b5e3c]/80">
                Comprensión lectora, teoría y actividades para el ingreso.
              </p>
            </div>
            <div
              className="overflow-hidden rounded-[1.8rem] border border-[#4a90d9]/30 bg-[linear-gradient(135deg,#f0f7ff,#e3f2ff)] p-6 shadow-[0_14px_30px_rgba(74,144,217,0.12)]"
            >
              <span className="inline-flex items-center gap-2 rounded-full border border-[#4a90d9]/30 bg-[#4a90d9]/10 px-3 py-1 text-xs font-semibold text-[#2c5f7c]">
                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" x2="12" y1="3" y2="21" /><line x1="5" x2="19" y1="12" y2="12" /><line x1="5" y1="7" x2="19" y2="7" /><line x1="5" y1="17" x2="19" y2="17" /></svg>
                Matemática
              </span>
              <h3 className="mt-3 font-display text-2xl text-[#2c5f7c]">Matemática</h3>
              <p className="mt-2 text-sm leading-relaxed text-[#2c5f7c]/80">
                Explicación y práctica para trabajar a tu ritmo.
              </p>
            </div>
          </div>

          <Card className="space-y-4 border-[var(--brand-sage)] text-center">
            <h3 className="card-heading">Grupos especiales de preparación para el ingreso</h3>
            <p className="section-secondary">
              Grupos especiales de hasta {config.maxStudentsPerGroup} estudiantes, destinados a la preparación para el ingreso.
              El apoyo escolar habitual mantiene sus grupos más pequeños: primaria hasta 3 y secundaria hasta 4.
            </p>
            <p className="section-secondary">{config.program.vacancyNotice}</p>
            {config.status === "abiertas" ? null : <SuspensionNotice />}
            {config.status === "abiertas" ? (
              <Link
                href={config.path}
                className={buttonVariants({ variant: "secondary", fullWidth: true, wrap: true })}
              >
                {config.program.title}
              </Link>
            ) : (
              // Visible but inert while suspended: families can see the button
              // was here and will return; WhatsApp above carries today's action.
              <span
                aria-disabled="true"
                className={buttonVariants({ variant: "secondary", fullWidth: true, wrap: true, className: "cursor-not-allowed opacity-50 select-none" })}
              >
                {config.program.title}
              </span>
            )}
          </Card>

          {section.ctas ? (
            <div className="flex flex-col items-center gap-3 sm:flex-row sm:justify-center">
              {section.ctas.map((cta) => (
                <a
                  key={cta.href}
                  href={cta.href}
                  {...(cta.href.startsWith("http") ? { target: "_blank", rel: "noopener noreferrer" } : {})}
                  className={buttonVariants({
                    variant: cta.variant,
                    fullWidth: true,
                  })}
                >
                  {cta.label}
                </a>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </Section>
  );
}