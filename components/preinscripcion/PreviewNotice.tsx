import { preinscripcionConfig as config } from "@/lib/preinscripcion/config";

/**
 * Test notice for the private preview deployment. Rendered only by the server
 * page when the preview gate passes (lib/preinscripcion/preview.ts); it carries
 * public copy only and no configuration. Families must understand before typing
 * anything that this is synthetic-data testing, not a real preregistration.
 */
export default function PreviewNotice() {
  const { title, notice } = config.preview;
  return (
    <div className="mb-6 space-y-2 rounded-xl border-2 border-[var(--brand-copper)] bg-[var(--paper-soft)] p-4 text-left sm:p-5" role="note" aria-label={title}>
      <p className="font-display text-xl font-semibold text-[var(--ink-950)]">{title}</p>
      <p className="text-sm leading-relaxed text-[var(--ink-800)]">{notice}</p>
    </div>
  );
}
