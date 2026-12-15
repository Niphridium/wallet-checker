import { runMonitorSchedule } from "@/lib/monitor/run-schedule";

export const maxDuration = 300;

export async function GET(request: Request) {
  return runMonitorSchedule(request, true);
}
