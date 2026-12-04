import type { OpportunityStage } from "@/lib/contracts";

export const STAGE_LABEL: Record<OpportunityStage, string> = {
  new: "Nueva",
  contacted: "Contactada",
  interested: "Interesada",
  quote_sent: "Propuesta enviada",
  negotiation: "Negociación",
  won: "Ganada",
  lost: "Perdida",
};
