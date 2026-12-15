export type DeepCheckEvent =
  | { step: "collect" | "analyze" | "save" }
  | { step: "saved"; version: number; partial: boolean }
  | { step: "error"; code: string };

export async function runCaseDeepCheck(endpoint: string, token: string, run: { address: string; runId: string }, onEvent: (event: DeepCheckEvent) => void) {
  const response = await fetch(endpoint, {
    method: "POST", cache: "no-store",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(run),
  });
  return readDeepCheckStream(response, onEvent);
}

export async function readDeepCheckStream(response: Response, onEvent: (event: DeepCheckEvent) => void) {
  if (!response.ok) throw new Error((await response.json()).error);
  if (!response.body || !response.headers.get("Content-Type")?.startsWith("text/event-stream")) {
    throw new Error("stream_interrupted");
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) throw new Error("stream_interrupted");
      buffer += value;
      let end: number;
      while ((end = buffer.indexOf("\n\n")) !== -1) {
        const frame = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (!frame.startsWith("data: ")) continue;
        const event: DeepCheckEvent = JSON.parse(frame.slice(6));
        onEvent(event);
        if (event.step === "error") throw new Error(event.code);
        if (event.step === "saved") return event;
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
