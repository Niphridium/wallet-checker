import type { Lang } from "@/lib/i18n";

/** Образовательные статьи («гид»): контент для поисковых запросов вокруг проверки кошельков. Факты — только те, что уже описаны на странице «Как это работает». */
export type GuideSection = { h: string; p?: string[]; ul?: string[]; ol?: string[] };
export type GuideFaq = { q: string; a: string };
export type Guide = {
  slug: string;
  title: string;
  metaTitle: string;
  description: string;
  lede: string;
  updated: string; // ISO date
  sections: GuideSection[];
  faq: GuideFaq[];
  related: string[]; // slugs
};

const UPDATED = "2026-10-13";

const RU: Guide[] = [
  {
    slug: "how-to-check-usdt-address",
    title: "Как проверить USDT-адрес в сети TRON перед переводом",
    metaTitle: "Как проверить USDT-адрес (TRC-20) перед переводом",
    description: "Пошаговая проверка адреса USDT TRC-20: санкции OFAC, заморозка Tether, связи с рискованными кошельками и поведение адреса. Бесплатно, без регистрации.",
    lede: "Перед тем как отправить USDT незнакомому получателю или принять оплату, адрес можно проверить за минуту. Ниже — что именно смотреть и как читать результат.",
    updated: UPDATED,
    sections: [
      { h: "Что такое адрес USDT в TRON", p: ["USDT в сети TRON (стандарт TRC-20) — самый распространённый способ переводить «доллары в крипте». Адрес TRON начинается с буквы T и состоит из 34 символов. Один и тот же адрес может принадлежать бирже, обменнику, частному лицу или мошеннику — по внешнему виду этого не понять."] },
      { h: "Шаг 1. Вставьте адрес на главной", p: ["Проверка не требует регистрации. Сервис сверяет адрес с несколькими источниками и строит снимок: что известно об адресе, с кем он обменивался USDT и есть ли среди находок что-то серьёзное."] },
      { h: "Шаг 2. Посмотрите на четыре вещи", ol: [
        "Санкции. Есть ли адрес в официальном списке OFAC SDN (Минфин США); если подключён OpenSanctions — и в списках ЕС, Великобритании, ООН и других. Совпадение — самый серьёзный флаг.",
        "Заморозка. Не заблокировал ли Tether USDT на этом адресе. Замороженные средства нельзя вывести.",
        "Связи. Нет ли среди контрагентов адреса санкционных или замороженных кошельков и адресов с импортированными метками сервисов повышенного риска.",
        "Поведение. Возраст адреса, «транзитный» характер движения средств (пришло — сразу ушло), попытки подмены адреса в истории.",
      ] },
      { h: "Шаг 3. Прочитайте оценку правильно", p: [
        "Оценка от 0 до 100: 0–34 — низкий риск, 35–69 — средний, 70–100 — высокий. Серьёзная находка весит 90, предупреждение — 45 или 15, наблюдение — 0; итог — вес самой серьёзной находки плюс 15% от остальных.",
        "Низкий риск не значит «адрес точно чистый». Это значит, что в проверенном охвате нет среднего или высокого риска. Мошенник может использовать совершенно новый адрес без истории — тогда проверять просто нечего.",
      ] },
      { h: "Шаг 4. Для крупной суммы — тестовый перевод", p: ["Отправьте сначала небольшую сумму и дождитесь подтверждения от получателя. Это защищает от подмены адреса в буфере обмена и от опечаток, которые никакая проверка не поймает."] },
      { h: "Чего проверка не делает", ul: ["Не устанавливает владельца адреса — показывает только атрибуцию и связи из записей источников.", "Не даёт юридического заключения и не заменяет проверку, которую обязаны проводить лицензированные организации.", "Не уведомляет владельца адреса и ничего на адрес не отправляет."] },
    ],
    faq: [
      { q: "Нужно ли регистрироваться, чтобы проверить адрес?", a: "Нет. Обычная проверка работает без аккаунта. Аккаунт нужен только для сохранения отчётов, личных списков и мониторинга." },
      { q: "Какие сети поддерживаются?", a: "Сейчас — USDT в сети TRON (TRC-20). Адрес начинается с T." },
      { q: "Можно ли по проверке узнать, кто владелец адреса?", a: "Нет. Сервис показывает атрибуцию из источников (например, запись в санкционном списке или метку сервиса), но не устанавливает владельца самостоятельно." },
      { q: "Что делать, если адрес получателя показал высокий риск?", a: "Не отправлять средства, пока получатель не объяснит ситуацию и не предложит другой адрес. Если это оплата за товар или услугу — это повод отказаться от сделки." },
    ],
    related: ["tether-freeze-blacklist", "ofac-sanctioned-wallets", "low-risk-does-not-mean-clean"],
  },
  {
    slug: "tether-freeze-blacklist",
    title: "Что значит «адрес в чёрном списке Tether» и можно ли вернуть замороженные USDT",
    metaTitle: "Заморозка USDT: чёрный список Tether и что это значит",
    description: "Как Tether замораживает USDT, как проверить, не заблокирован ли адрес, и почему переводить на замороженный кошелёк нельзя.",
    lede: "У эмитента USDT есть право заблокировать токены на любом адресе. Проверить это можно напрямую в контракте — именно так делает сервис.",
    updated: UPDATED,
    sections: [
      { h: "Как устроена заморозка", p: ["USDT — централизованный токен. В его смарт-контракте есть чёрный список адресов: токены на таких адресах нельзя переводить. Tether вносит адреса в список по запросам правоохранительных органов, в связи с санкциями или по собственным расследованиям. Публичного реестра с причинами нет — есть только сам факт блокировки в контракте."] },
      { h: "Как сервис это проверяет", p: ["При сборке снимка сервис делает запрос к контракту USDT в сети TRON и смотрит, внесён ли адрес в чёрный список. Это прямая проверка в блокчейне, а не чужая база. Отчёт может храниться в кэше до 5 минут."] },
      { h: "Почему это важно перед переводом", ul: [
        "Если адрес получателя заморожен, отправленные на него USDT тоже будут заблокированы: вы не сможете их вернуть, а получатель — использовать.",
        "Если среди контрагентов адреса есть замороженные кошельки, это сигнал о рискованном окружении, даже если сам адрес пока чист.",
        "Заморозка — один из самых серьёзных флагов в оценке: её вес — 90 из 100.",
      ] },
      { h: "Можно ли разморозить", p: ["Решение принимает только Tether. Обращаться нужно к эмитенту с документами, подтверждающими законность средств; сервис в этом не участвует и не даёт советов по разблокировке. Любой, кто предлагает «вернуть замороженные USDT за процент», с высокой вероятностью мошенник."] },
    ],
    faq: [
      { q: "Как узнать, заморожен ли мой адрес?", a: "Вставьте адрес на главной. В отчёте есть отдельная находка «Заморозка», если адрес внесён в чёрный список контракта USDT." },
      { q: "Заморозка касается всех монет на адресе?", a: "Нет, только USDT. TRX и другие токены на том же адресе блокировка не затрагивает." },
      { q: "Если адрес разморозили, отчёт это покажет?", a: "Да, при новой проверке. Повторная проверка обходит кэш после минимального интервала в 20 секунд." },
    ],
    related: ["how-to-check-usdt-address", "ofac-sanctioned-wallets"],
  },
  {
    slug: "ofac-sanctioned-wallets",
    title: "Санкционные крипто-кошельки: что такое список OFAC SDN и как его проверяют",
    metaTitle: "OFAC SDN и санкционные кошельки: как проверить адрес",
    description: "Что такое список OFAC SDN, как в него попадают крипто-адреса, чем отличаются списки ЕС, Великобритании и ООН, и как бесплатно проверить адрес по OFAC.",
    lede: "Санкционные списки — единственный официальный источник, который прямо называет адреса «запрещёнными». Остальное — метки и эвристики.",
    updated: UPDATED,
    sections: [
      { h: "Что такое OFAC SDN", p: ["OFAC — управление Минфина США по контролю за иностранными активами. Список SDN (Specially Designated Nationals) содержит людей, компании и с 2018 года — криптовалютные адреса, с которыми запрещены операции лицам под юрисдикцией США. На практике большинство бирж и платёжных сервисов по всему миру блокируют такие адреса, чтобы не потерять доступ к долларовой инфраструктуре."] },
      { h: "Другие списки", p: ["Если подключён OpenSanctions — агрегатор официальных санкционных списков ЕС, Великобритании, ООН, Израиля, Японии и других стран, — сервис сверяет адрес и с ним. Там есть атрибуция, санкционные записи и связи между сущностями."] },
      { h: "Как сервис использует списки", ul: [
        "OFAC SDN загружается из официальной выгрузки; число TRON-адресов в базе и дата публикации указаны на странице «Как это работает».",
        "OpenSanctions, если подключён, запрашивается при сборке снимка.",
        "Совпадение адреса — серьёзный флаг весом 90. Санкционный кошелёк среди контрагентов — предупреждение весом 45 (при объёме от 1 USDT в окне наблюдения).",
      ] },
      { h: "Чем санкции отличаются от меток сервисов", p: ["Кроме санкций, сервис использует импортированные метки сервисов (биржи, миксеры, площадки повышенного риска). Метки — это атрибуция из файлов, без независимой проверки. Они влияют на балл, но не являются официальными санкциями и не подтверждают владение или нарушение. В отчёте эти два типа находок разделены."] },
    ],
    faq: [
      { q: "Если адрес есть в OFAC, можно ли с ним работать не из США?", a: "Формально санкции США обязательны для лиц под юрисдикцией США, но биржи и банки в других странах обычно тоже блокируют такие операции. Для любой лицензированной организации это как минимум основание для отказа и внутреннего расследования." },
      { q: "Как часто обновляется список?", a: "OFAC публикует обновления нерегулярно. Сервис загружает официальную выгрузку; дата публикации загруженной версии видна на странице «Как это работает»." },
      { q: "Почему адрес из новостей о санкциях не находится?", a: "В SDN попадают не все адреса, упомянутые в новостях, а только включённые в официальную выгрузку. Кроме того, сервис проверяет сейчас только адреса TRON." },
    ],
    related: ["how-to-check-usdt-address", "tether-freeze-blacklist", "low-risk-does-not-mean-clean"],
  },
  {
    slug: "low-risk-does-not-mean-clean",
    title: "Почему «низкий риск» не значит «чистый адрес»",
    metaTitle: "Низкий риск кошелька: что это значит на самом деле",
    description: "Как читать оценку риска крипто-адреса, почему новый кошелёк мошенника выглядит «чистым» и что делать, если проверка ничего не нашла.",
    lede: "Самая частая ошибка — считать зелёную оценку гарантией. Проверка отвечает на вопрос «есть ли известные проблемы», а не «проблем нет».",
    updated: UPDATED,
    sections: [
      { h: "Как считается оценка", p: ["Каждая находка имеет вес: серьёзная — 90, предупреждение — 45 или 15, наблюдение — 0. Итог — вес самой серьёзной находки плюс 15% от остальных, но не больше 100. Уровни: 0–34 — низкий, 35–69 — средний, 70–100 — высокий."] },
      { h: "Что значит «низкий»", p: ["В проверенном охвате — санкции, заморозка, контрагенты, поведение — нет ничего среднего или высокого. Небольшие предупреждения возможны. Это не оценка владельца и не оценка законности средств."] },
      { h: "Три случая, когда «низкий» обманывает", ol: [
        "Новый адрес. У мошенника всегда есть свежий кошелёк без истории. Проверять нечего, оценка низкая. Признак: возраст адреса — часы или дни, переводов почти нет.",
        "Транзитный адрес. Средства приходят и сразу уходят дальше. Сам адрес «чист», но служит прокладкой. Сервис отмечает транзитный характер как поведение.",
        "Задержка источников. Санкционные списки обновляются с запозданием, метки сервисов — при импорте. Адрес мог попасть в список вчера, а в базу — ещё нет.",
      ] },
      { h: "Что делать, если оценка низкая, а сомнения есть", ul: [
        "Посмотреть возраст адреса и число переводов: «новый и пустой» — повод насторожиться при крупной сумме.",
        "Сделать тестовый перевод и дождаться подтверждения получателя.",
        "Проверить адрес повторно перед самим переводом: отчёт мог быть из кэша (до 5 минут).",
        "Для сделки с незнакомым контрагентом — использовать эскроу или платформу с защитой покупателя, а не прямой перевод.",
      ] },
    ],
    faq: [
      { q: "Если оценка низкая, можно ли считать перевод безопасным?", a: "Безопаснее, чем без проверки, но не гарантированно. Проверка исключает известные проблемы, а не доказывает отсутствие неизвестных." },
      { q: "Почему у биржевого адреса средний риск?", a: "У крупных адресов много контрагентов, среди них могут быть помеченные кошельки. Это предупреждение о связях, а не обвинение биржи. Смотрите, какие именно находки дали балл." },
      { q: "Можно ли следить за адресом после проверки?", a: "Да, в аккаунте доступен мониторинг: адрес проверяется повторно, и вы получаете уведомление, если появились новые находки." },
    ],
    related: ["how-to-check-usdt-address", "ofac-sanctioned-wallets"],
  },
];

const EN: Guide[] = [
  {
    slug: "how-to-check-usdt-address",
    title: "How to check a USDT (TRC-20) address before you send",
    metaTitle: "How to check a USDT TRC-20 address before sending",
    description: "Step-by-step check of a USDT TRC-20 address: OFAC sanctions, Tether freeze, links to risky wallets and address behaviour. Free, no sign-up.",
    lede: "Before you send USDT to someone you don't know or accept a payment, the address can be checked in a minute. Here is what to look at and how to read the result.",
    updated: UPDATED,
    sections: [
      { h: "What a USDT address on TRON is", p: ["USDT on the TRON network (the TRC-20 standard) is the most common way to move \"dollars in crypto\". A TRON address starts with T and is 34 characters long. The same-looking address can belong to an exchange, an OTC desk, a private person or a scammer; you cannot tell by looking at it."] },
      { h: "Step 1. Paste the address on the home page", p: ["No sign-up is needed. The service checks the address against several sources and builds a snapshot: what is known about the address, who it has exchanged USDT with, and whether anything serious was found."] },
      { h: "Step 2. Look at four things", ol: [
        "Sanctions. Is the address on the official OFAC SDN list (US Treasury)? When OpenSanctions is connected, also on the EU, UK, UN and other lists. A match is the most serious flag.",
        "Freeze. Has Tether blacklisted USDT on this address? Frozen funds cannot be moved.",
        "Links. Are there sanctioned or frozen wallets, or addresses with imported high-risk service labels, among the address's counterparties?",
        "Behaviour. Address age, pass-through movement (funds arrive and leave at once), address-substitution attempts in the history.",
      ] },
      { h: "Step 3. Read the score correctly", p: [
        "The score runs from 0 to 100: 0–34 low risk, 35–69 medium, 70–100 high. A serious finding weighs 90, a warning 45 or 15, an observation 0; the total is the heaviest finding plus 15% of the rest.",
        "Low risk does not mean \"this address is definitely clean\". It means nothing of medium or high risk was found within the checked scope. A scammer can use a brand-new address with no history, and then there is nothing to check.",
      ] },
      { h: "Step 4. For a large amount, send a test transfer first", p: ["Send a small amount and wait for the recipient to confirm. This protects you against clipboard address substitution and typos, which no check can catch."] },
      { h: "What the check does not do", ul: ["It does not identify the owner; it shows attribution and links from source records.", "It is not a legal opinion and does not replace the checks that licensed institutions must perform.", "It does not notify the address owner and sends nothing to the address."] },
    ],
    faq: [
      { q: "Do I need an account to check an address?", a: "No. A regular check works without an account. An account is only needed to save reports, keep personal lists and monitor addresses." },
      { q: "Which networks are supported?", a: "Currently USDT on TRON (TRC-20). The address starts with T." },
      { q: "Can the check tell me who owns the address?", a: "No. The service shows attribution from sources (for example a sanctions-list entry or a service label) but does not identify the owner itself." },
      { q: "What if the recipient's address shows high risk?", a: "Do not send until the recipient explains and offers another address. If this is a payment for goods or services, it is a reason to walk away." },
    ],
    related: ["tether-freeze-blacklist", "ofac-sanctioned-wallets", "low-risk-does-not-mean-clean"],
  },
  {
    slug: "tether-freeze-blacklist",
    title: "What \"address on Tether's blacklist\" means, and whether frozen USDT can be recovered",
    metaTitle: "USDT freeze: Tether's blacklist explained",
    description: "How Tether freezes USDT, how to check whether an address is blacklisted, and why you must not send to a frozen wallet.",
    lede: "The issuer of USDT can block tokens on any address. This can be checked directly in the contract, which is exactly what the service does.",
    updated: UPDATED,
    sections: [
      { h: "How the freeze works", p: ["USDT is a centralised token. Its smart contract keeps a blacklist of addresses: tokens on those addresses cannot be transferred. Tether adds addresses at the request of law enforcement, in connection with sanctions, or after its own investigations. There is no public register of reasons; only the fact of the block in the contract."] },
      { h: "How the service checks it", p: ["When building a snapshot, the service queries the USDT contract on TRON and checks whether the address is blacklisted. This is a direct on-chain check, not a third-party database. A report may be cached for up to 5 minutes."] },
      { h: "Why it matters before you send", ul: [
        "If the recipient's address is frozen, USDT sent to it is blocked too: you cannot get it back and the recipient cannot use it.",
        "Frozen wallets among the counterparties signal a risky environment, even if the address itself is still clean.",
        "A freeze is one of the heaviest flags in the score: it weighs 90 out of 100.",
      ] },
      { h: "Can it be unfrozen", p: ["Only Tether decides. The owner has to approach the issuer with documents proving the funds are legitimate; the service plays no part in this and gives no advice on unfreezing. Anyone offering to \"recover frozen USDT for a fee\" is very likely a scammer."] },
    ],
    faq: [
      { q: "How do I know whether my address is frozen?", a: "Paste the address on the home page. The report has a separate \"Freeze\" finding if the address is on the USDT contract's blacklist." },
      { q: "Does the freeze affect all coins on the address?", a: "No, only USDT. TRX and other tokens on the same address are not affected." },
      { q: "If the address was unfrozen, will the report show it?", a: "Yes, on a new check. A re-check bypasses the cache after a minimum interval of 20 seconds." },
    ],
    related: ["how-to-check-usdt-address", "ofac-sanctioned-wallets"],
  },
  {
    slug: "ofac-sanctioned-wallets",
    title: "Sanctioned crypto wallets: what the OFAC SDN list is and how addresses are checked",
    metaTitle: "OFAC SDN and sanctioned wallets: how to check an address",
    description: "What the OFAC SDN list is, how crypto addresses end up on it, how EU, UK and UN lists differ, and how to check an address against OFAC for free.",
    lede: "Sanctions lists are the only official source that explicitly names addresses as prohibited. Everything else is labels and heuristics.",
    updated: UPDATED,
    sections: [
      { h: "What OFAC SDN is", p: ["OFAC is the US Treasury's Office of Foreign Assets Control. Its SDN (Specially Designated Nationals) list contains people, companies and, since 2018, cryptocurrency addresses that US persons are prohibited from dealing with. In practice most exchanges and payment services worldwide block such addresses to keep access to dollar infrastructure."] },
      { h: "Other lists", p: ["When OpenSanctions is connected, the service also checks the address against it: an aggregator of official sanctions lists from the EU, the UK, the UN, Israel, Japan and other countries, with attribution, sanctions records and links between entities."] },
      { h: "How the service uses the lists", ul: [
        "OFAC SDN is loaded from the official export; the number of TRON addresses in the database and the publication date are shown on the \"How it works\" page.",
        "OpenSanctions, when connected, is queried when a snapshot is built.",
        "An address match is a serious flag weighing 90. A sanctioned wallet among counterparties is a warning weighing 45 (with volume of 1 USDT or more in the observation window).",
      ] },
      { h: "How sanctions differ from service labels", p: ["Besides sanctions, the service uses imported service labels (exchanges, mixers, high-risk venues). Labels are attribution from files without independent verification. They affect the score but are not official sanctions and do not prove ownership or wrongdoing. The report keeps the two kinds of findings apart."] },
    ],
    faq: [
      { q: "If an address is on OFAC, can I deal with it from outside the US?", a: "Formally, US sanctions bind US persons, but exchanges and banks elsewhere usually block such transactions too. For any licensed institution it is at least grounds for refusal and an internal investigation." },
      { q: "How often is the list updated?", a: "OFAC publishes updates irregularly. The service loads the official export; the publication date of the loaded version is shown on the \"How it works\" page." },
      { q: "Why isn't an address from the news about sanctions found?", a: "Not every address mentioned in the news is on SDN, only those included in the official export. The service also currently checks TRON addresses only." },
    ],
    related: ["how-to-check-usdt-address", "tether-freeze-blacklist", "low-risk-does-not-mean-clean"],
  },
  {
    slug: "low-risk-does-not-mean-clean",
    title: "Why \"low risk\" does not mean \"clean address\"",
    metaTitle: "Low-risk wallet score: what it really means",
    description: "How to read a crypto address risk score, why a scammer's new wallet looks clean, and what to do when the check finds nothing.",
    lede: "The most common mistake is to treat a green score as a guarantee. The check answers \"are there known problems\", not \"there are no problems\".",
    updated: UPDATED,
    sections: [
      { h: "How the score is calculated", p: ["Every finding has a weight: serious 90, warning 45 or 15, observation 0. The total is the heaviest finding plus 15% of the rest, capped at 100. Levels: 0–34 low, 35–69 medium, 70–100 high."] },
      { h: "What \"low\" means", p: ["Within the checked scope (sanctions, freeze, counterparties, behaviour) nothing of medium or high risk was found. Minor warnings are possible. It is not an assessment of the owner or of the legality of the funds."] },
      { h: "Three cases where \"low\" misleads", ol: [
        "A new address. A scammer always has a fresh wallet with no history. There is nothing to check, so the score is low. The tell: address age in hours or days and almost no transfers.",
        "A pass-through address. Funds arrive and leave at once. The address itself is clean but serves as a hop. The service flags pass-through movement as behaviour.",
        "Source lag. Sanctions lists update with a delay; service labels update on import. An address may have been listed yesterday and not be in the database yet.",
      ] },
      { h: "What to do when the score is low but you have doubts", ul: [
        "Look at the address age and number of transfers: \"new and empty\" is a reason for caution with a large amount.",
        "Send a test transfer and wait for the recipient's confirmation.",
        "Re-check right before sending: the report may have come from the cache (up to 5 minutes).",
        "For a deal with a stranger, use escrow or a platform with buyer protection instead of a direct transfer.",
      ] },
    ],
    faq: [
      { q: "If the score is low, is the transfer safe?", a: "Safer than with no check, but not guaranteed. The check rules out known problems; it does not prove the absence of unknown ones." },
      { q: "Why does an exchange address show medium risk?", a: "Large addresses have many counterparties, some of them labelled. That is a warning about links, not an accusation against the exchange. Look at which findings produced the score." },
      { q: "Can I keep watching an address after the check?", a: "Yes. With an account you can monitor an address: it is re-checked and you are notified when new findings appear." },
    ],
    related: ["how-to-check-usdt-address", "ofac-sanctioned-wallets"],
  },
];

const BY_LANG: Record<Lang, Guide[]> = { ru: RU, en: EN };

export const GUIDE_SLUGS = RU.map((g) => g.slug);

export function getGuides(lang: Lang): Guide[] {
  return BY_LANG[lang];
}

export function getGuide(lang: Lang, slug: string): Guide | undefined {
  return BY_LANG[lang].find((g) => g.slug === slug);
}

export const GUIDE_INDEX = {
  ru: { title: "Гид по проверке кошельков", metaTitle: "Гид: как проверять крипто-адреса", description: "Короткие статьи о том, как проверять USDT-адреса, читать оценку риска, что такое санкционные списки и заморозка Tether.", lede: "Короткие статьи о том, как устроена проверка адреса и как читать результат.", readMore: "Читать", updated: "Обновлено", relatedTitle: "Читайте также", faqTitle: "Частые вопросы", checkCta: "Проверить адрес", all: "Все статьи" },
  en: { title: "Wallet check guide", metaTitle: "Guide: how to check crypto addresses", description: "Short articles on checking USDT addresses, reading the risk score, sanctions lists and Tether freezes.", lede: "Short articles on how the address check works and how to read the result.", readMore: "Read", updated: "Updated", relatedTitle: "Related", faqTitle: "Frequently asked questions", checkCta: "Check an address", all: "All articles" },
} as const;
