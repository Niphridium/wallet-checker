export async function ruleRequest<T>(token: string, body?: object, view = "", signal?: AbortSignal): Promise<T> {
  const response = await fetch("/api/decision-rules" + view, {
    method: body ? "POST" : "GET", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    cache: "no-store", signal, ...(body && { body: JSON.stringify(body) }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "unavailable");
  return data;
}
