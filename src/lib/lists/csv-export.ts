export function csvField(value: string | number | null | undefined) {
  let text = String(value ?? "");
  // Spreadsheet applications may evaluate a value even when the CSV field is quoted.
  if (typeof value === "string" && /^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}
