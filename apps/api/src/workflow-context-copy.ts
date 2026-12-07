import { canonicalSoftwareValue, NONE_SOFTWARE_VALUE, softwareDisplayLabel } from "./workflow-engine.js";

export type WorkflowCapturedValues = {
  businessType?: string;
  software?: string;
  goal?: string;
};

function businessTypePhrase(value: string): string {
  const normalized = value.trim().toLowerCase();
  const subject = /barber/.test(normalized)
    ? "a barbershop"
    : /small\s+salon/.test(normalized)
      ? "a small salon"
      : /salon/.test(normalized)
        ? "a salon"
        : /spa/.test(normalized)
          ? "a spa"
          : /beauty\s+studio/.test(normalized)
            ? "a beauty studio"
            : `a ${value.trim().toLowerCase()}`;
  return /\bstart(?:ing)?\b/.test(normalized) ? `you’re starting ${subject}` : `you run ${subject}`;
}

function softwarePhrase(value: string): string {
  const canonical = canonicalSoftwareValue(value);
  if (canonical === NONE_SOFTWARE_VALUE) return "you’re not using salon software today";
  return `you’re using ${softwareDisplayLabel(value)}`;
}

function goalPhrase(value: string): string {
  const normalized = value.trim().toLowerCase().replace(/\s+/g, " ");
  if (/^more\s+bookings?$/.test(normalized) || /\bmore\s+bookings?\b/.test(normalized)) {
    return "your main goal is getting more bookings";
  }
  if (/^online booking(?:\s*\+\s*reminders?)?$/.test(normalized)) {
    return normalized.includes("+")
      ? "your main goal is online booking and reminders"
      : "your main goal is online booking";
  }
  if (/^reminders?$/.test(normalized)) return "your main goal is reminders";
  return `your main goal is ${normalized.replace(/^better\s+/, "")}`;
}

function joinParts(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts.slice(0, -1).join(", ")}, and ${parts.at(-1)}`;
}

export function renderWorkflowCapturedContext(values: WorkflowCapturedValues): string {
  const parts: string[] = [];
  if (values.businessType?.trim()) parts.push(businessTypePhrase(values.businessType));
  if (values.software?.trim()) parts.push(softwarePhrase(values.software));
  if (values.goal?.trim()) parts.push(goalPhrase(values.goal));
  return joinParts(parts);
}
