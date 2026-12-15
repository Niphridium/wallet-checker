import { caseResponse } from "@/lib/cases/server";
import { withIntegrationSnapshot } from "@/lib/integrations/key-access";
import { integrationReport } from "@/lib/integrations/report-access";
import type { SavedRiskSnapshot } from "@/lib/reports/saved-risk";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withIntegrationSnapshot<SavedRiskSnapshot>(request, params, "reports:read", snapshot => caseResponse(integrationReport(snapshot)));
}
