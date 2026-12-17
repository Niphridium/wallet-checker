import { Notice } from "@/components/ui/Notice";
import { Tabs } from "@/components/ui/Tabs";
import { href, type Lang } from "@/lib/i18n";
import type { NavItem } from "@/shared/nav";

/** Сегменты страницы из пункта меню её программы (spec 5.2): ссылки с aria-current. У пункта без `tabs` сегментов нет. */
export function WorkspaceTabs({ lang, item, current }: { lang: Lang; item: NavItem; current: string }) {
  if (!item.tabs?.length) return null;
  return <Tabs label={(lang === "ru" ? "Разделы: " : "Sections: ") + item.label[lang]} current={current}
    items={item.tabs.map(tab => ({ id: tab.id, label: tab.label[lang], href: href(tab.href, lang) }))} />;
}

/** Хранилище не подключено (нет адреса или ключа Supabase): раздел владельца не работает. */
export function StorageNotice({ lang }: { lang: Lang }) {
  return <Notice kind="warn" title={lang === "ru" ? "Хранилище не подключено" : "Storage is not connected"}>
    {lang === "ru" ? "Этот раздел хранит данные владельца и откроется, когда к сайту подключат базу." : "This section keeps the owner's data and opens once the site's database is connected."}
  </Notice>;
}
