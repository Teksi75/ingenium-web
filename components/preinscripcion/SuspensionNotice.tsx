import { preinscripcionConfig as config } from "@/lib/preinscripcion/config";

/**
 * Public notice shown while the cycle is not open. Copy comes from
 * `preinscripcionConfig.suspension`, which states only the family-facing reason.
 */
export default function SuspensionNotice({ heading = false }: { heading?: boolean }) {
  const { title, reason, scarcity, contactLabel } = config.suspension;
  const Title = heading ? "h2" : "p";
  return (
    <div className="space-y-3 rounded-xl border border-[var(--brand-copper)] bg-[var(--paper-soft)] p-4 text-left sm:p-5">
      <Title className="font-display text-xl font-semibold text-[var(--ink-950)]">{title}</Title>
      <p className="text-sm leading-relaxed text-[var(--ink-800)]">{reason}</p>
      <p className="text-sm leading-relaxed text-[var(--ink-800)]">{scarcity}</p>
      <p className="text-sm leading-relaxed">
        <a
          href={config.privacy.contactHref}
          className="font-semibold text-[var(--brand-copper-deep)] underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-4"
        >
          {contactLabel}
        </a>
      </p>
    </div>
  );
}
