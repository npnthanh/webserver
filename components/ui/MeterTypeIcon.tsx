import type { MeterTypeIconId } from "@/lib/meter-type-style";

/** Icon của loại điểm đo (MT). Nét 1.8, kế thừa màu chữ (currentColor). */
export function MeterTypeIcon({ type, className }: { type: MeterTypeIconId | string; className?: string }) {
  const stroke = { stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  switch (type) {
    case "drop":
      return (
        <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
          <path d="M12 3s6 7 6 11a6 6 0 1 1-12 0c0-4 6-11 6-11Z" {...stroke} />
        </svg>
      );
    case "thermo":
      return (
        <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
          <path d="M10 14.5V6.5a2 2 0 1 1 4 0v8a3.5 3.5 0 1 1-4 0Z" {...stroke} />
          <path d="M12 9v5" {...stroke} />
        </svg>
      );
    case "steam":
      return (
        <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
          <path d="M5 17h14M7 14h10M9 11h6" {...stroke} />
          <path d="M8 8c0-2 1.5-3.5 4-3.5S16 6 16 8" {...stroke} />
        </svg>
      );
    case "air":
      return (
        <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
          <path d="M4 9h11a3 3 0 1 0 0-3" {...stroke} />
          <path d="M4 13h14a3 3 0 1 1 0 3" {...stroke} />
          <path d="M4 17h7" {...stroke} />
        </svg>
      );
    case "gauge":
      return (
        <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
          <path d="M4.5 17a8.5 8.5 0 1 1 15 0" {...stroke} />
          <path d="m12 13 3.5-4" {...stroke} />
          <circle cx="12" cy="13.5" r="1.4" fill="currentColor" />
        </svg>
      );
    case "flame":
      return (
        <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
          <path d="M12 3c.5 3 4.5 5 4.5 10a4.5 4.5 0 1 1-9 0c0-2 1-3.5 2-4.5.3 1.5 1 2.5 2 3 0-3-.5-5.5.5-8.5Z" {...stroke} />
        </svg>
      );
    case "sun":
      return (
        <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
          <circle cx="12" cy="12" r="4" {...stroke} />
          <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" {...stroke} />
        </svg>
      );
    case "bolt":
      return (
        <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
          <path d="M13 2 4.5 13.5h6.2L9.2 22 19.5 10h-6.2L13 2Z" {...stroke} />
        </svg>
      );
    default:
      return (
        <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
          <circle cx="12" cy="12" r="7.5" {...stroke} />
          <path d="M12 8v4l2.5 1.5" {...stroke} />
        </svg>
      );
  }
}
