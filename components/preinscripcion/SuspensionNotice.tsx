import { preinscripcionConfig as config } from "@/lib/preinscripcion/config";
import { ingeniumContact } from "@/lib/contact";
import { buttonVariants } from "@/components/ui/button";

/**
 * Public notice shown while the cycle is not open. Copy comes from
 * `preinscripcionConfig.suspension`, which states only the family-facing reason.
 * Families announce their interest on the institute's WhatsApp so groups and
 * schedules can be planned; the link carries a prefilled message.
 */
export default function SuspensionNotice({ heading = false }: { heading?: boolean }) {
  const { title, reason, scarcity, whatsappLabel, whatsappMessage } = config.suspension;
  const Title = heading ? "h2" : "p";
  const whatsappHref = `https://wa.me/${ingeniumContact.whatsappNumber.replace(/\D/g, "")}?text=${encodeURIComponent(whatsappMessage)}`;
  return (
    <div className="space-y-3 rounded-xl border border-[var(--brand-copper)] bg-[var(--paper-soft)] p-4 text-left sm:p-5">
      <Title className="font-display text-xl font-semibold text-[var(--ink-950)]">{title}</Title>
      <p className="text-sm leading-relaxed text-[var(--ink-800)]">{reason}</p>
      <p className="text-sm leading-relaxed text-[var(--ink-800)]">{scarcity}</p>
      <a
        href={whatsappHref}
        target="_blank"
        rel="noopener noreferrer"
        className={buttonVariants({ variant: "primary", fullWidth: true, wrap: true })}
      >
        {whatsappLabel}
      </a>
    </div>
  );
}
