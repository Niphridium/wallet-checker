import type { Lang } from "@/lib/i18n";
import type { LegalSection } from "@/components/LegalSections";

const ru = {
  title: "Сообщения сообщества: как мы проверяем",
  lede: "Пострадавшие и исследователи сообщают об адресах. На сайте показывается только то, что проверил модератор, и только с транзакцией в блокчейне.",
  sections: [
    { h: "Что принимается", ul: [
      "Адрес TRON, куда ушли ваши средства или откуда пришла мошенническая операция.",
      "Хотя бы одна транзакция, в которой этот адрес — отправитель или получатель. Сервер сам проверяет её в сети TRON.",
      "Описание того, что произошло, без имён, телефонов, e-mail и ников людей.",
    ] },
    { h: "Как проходит проверка", ul: [
      "Автопроверка: транзакция существует и связана с адресом, текст не похож на рекламу «возврата средств», нет дублей.",
      "Модератор смотрит транзакции, связи адреса и источники (OFAC, заморозка USDT) и решает: проверено, отклонено или нужны уточнения.",
      "Адреса бирж и сервисов не публикуются без отдельной проверки администратором: часто жертва указывает адрес депозита биржи, куда мошенник вывел деньги, а не самого мошенника.",
      "Сообщения с высокой и критической тяжестью публикует только администратор.",
      "Пока сообщение не проверено, его никто не видит, кроме автора и модератора.",
    ] },
    { h: "Что показываем", p: [
      "Число проверенных сообщений, категорию, тяжесть, текст после модерации и подтверждающие транзакции. Данные автора не публикуются.",
      "Это сообщения пользователей, а не решение суда или регулятора. Модератор подтверждает факт транзакций, но не все обстоятельства.",
    ] },
    { h: "Если это ваш адрес", p: [
      "Владелец адреса может оспорить сообщение. Пока спор рассматривается, у сообщения стоит пометка «оспаривается». Подтверждение владения подписью сообщения появится в следующей версии; до этого напишите на контактный адрес сайта с номером сообщения (WCR-…).",
      "Мы не берём денег за снятие или публикацию сообщений. Требования об удалении по закону рассматриваются в течение 7 дней.",
    ] },
    { h: "Лимиты и нарушения", ul: [
      "Аккаунт с подтверждённой почтой не моложе суток; не больше 3 сообщений в сутки и 10 в неделю.",
      "Ложные сообщения, спам и попытки опорочить адрес удаляются; аккаунт блокируется.",
    ] },
  ] satisfies LegalSection[],
};

const en: typeof ru = {
  title: "Community reports: how we verify",
  lede: "Victims and investigators report addresses. The site shows only what a moderator has checked, and only with an on-chain transaction behind it.",
  sections: [
    { h: "What we accept", ul: [
      "A TRON address that received your funds or sent a fraudulent transfer.",
      "At least one transaction in which that address is the sender or receiver. The server checks it on the TRON network itself.",
      "A description of what happened, without people's names, phone numbers, emails or handles.",
    ] },
    { h: "How review works", ul: [
      "Automatic check: the transaction exists and involves the address, the text is not a “fund recovery” ad, and it is not a duplicate.",
      "A moderator reviews the transactions, the address's links and sources (OFAC, USDT freeze) and decides: verified, rejected or more info needed.",
      "Exchange and service addresses are never published without a separate admin review: victims often report the exchange deposit address the scammer cashed out to, not the scammer.",
      "Only an admin can publish high and critical severity reports.",
      "Until a report is verified, nobody sees it except the reporter and moderators.",
    ] },
    { h: "What we show", p: [
      "The number of verified reports, category, severity, the moderated text and supporting transactions. Reporter details are never published.",
      "These are user reports, not a court or regulator decision. A moderator confirms the transactions, not every circumstance.",
    ] },
    { h: "If this is your address", p: [
      "The address owner can dispute a report. While a dispute is open the report is marked “disputed”. Proof of ownership by signed message is coming in the next version; until then, email the site contact address with the report number (WCR-…).",
      "We never take money to remove or publish reports. Legal takedown requests are handled within 7 days.",
    ] },
    { h: "Limits and abuse", ul: [
      "A confirmed-email account at least one day old; up to 3 reports a day and 10 a week.",
      "False reports, spam and attempts to smear an address are removed and the account is blocked.",
    ] },
  ],
};

export const communityRules = (lang: Lang) => (lang === "ru" ? ru : en);
