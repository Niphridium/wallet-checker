import { readFile } from "node:fs/promises";
import path from "node:path";

export async function GET() {
  const root = process.cwd();
  const [template, library, license, receiptDecoder] = await Promise.all([
    readFile(path.join(root, "assets/verify-case.html"), "utf8"),
    readFile(path.join(root, "node_modules/fflate/umd/index.js"), "utf8"),
    readFile(path.join(root, "node_modules/fflate/LICENSE"), "utf8"),
    readFile(path.join(root, "src/lib/tron/receipt-proof.cjs"), "utf8"),
  ]);
  // The separately downloaded verifier embeds its own decoder and works from file:// without a network.
  const html = template.replace("<!-- ZIP decoder -->", () => `<script>/*\n${license}\n*/\n${library}</script><script>${receiptDecoder}</script>`);
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8",
    "Content-Disposition": 'attachment; filename="wallet-checker-verify.html"', "X-Content-Type-Options": "nosniff" } });
}
