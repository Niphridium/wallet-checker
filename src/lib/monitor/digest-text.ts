export function digestText(ru: boolean, count: number) {
  const link = "https://app-one-alpha-10.vercel.app/" + (ru ? "ru" : "en") + "/monitoring/alerts";
  return ru
    ? { subject: "Wallet Checker — новые алерты", text: `Новых алертов мониторинга: ${count}.\n\nОткрыть очередь или отключить письма в настройках алертов:\n${link}` }
    : { subject: "Wallet Checker — new alerts", text: `New monitoring alerts: ${count}.\n\nOpen the queue or turn off emails in alert settings:\n${link}` };
}
