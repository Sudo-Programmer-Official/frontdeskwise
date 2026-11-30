export type WorkflowCapturedValues = {
  businessType?: string;
  software?: string;
  goal?: string;
};

function businessTypePhrase(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (/barber/.test(normalized)) return "a barbershop";
  if (/small\s+salon/.test(normalized)) return "a small salon";
  if (/salon/.test(normalized)) return "a salon";
  if (/spa/.test(normalized)) return "a spa";
  if (/beauty\s+studio/.test(normalized)) return "a beauty studio";
  return `a ${value.trim().toLowerCase()}`;
}

function softwarePhrase(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (/^(?:no|none|nothing|not yet|not using|not currently|n\/a)$/.test(normalized)) {
    return "you’re not using salon software yet";
  }
  return `you’re using ${value.trim()}`;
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
  if (values.businessType?.trim()) parts.push(`you’re in ${businessTypePhrase(values.businessType)}`);
  if (values.software?.trim()) parts.push(softwarePhrase(values.software));
  if (values.goal?.trim()) parts.push(goalPhrase(values.goal));
  return joinParts(parts);
}
