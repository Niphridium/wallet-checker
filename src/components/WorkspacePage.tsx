import { Notice } from "@/components/ui/Notice";
import { Tabs } from "@/components/ui/Tabs";
import { workspaceItem } from "@/components/workspace-nav";
import { href, type Lang } from "@/lib/i18n";

/** Вкладки страницы из меню рабочего места (spec 5.2): ссылки с aria-current. */
export function WorkspaceTabs({ lang, item, current }: { lang: Lang; item: string; current: string }) {
  const entry = workspaceItem(item);
  return <Tabs label={(lang === "ru" ? "Разделы: " : "Sections: ") + entry.label[lang]} current={current}
    items={(entry.tabs ?? []).map(tab => ({ id: tab.id, label: tab.label[lang], href: href(tab.href, lang) }))} />;
}

/** Хранилище не подключено (нет адреса или ключа Supabase): раздел владельца не работает. */
export function StorageNotice({ lang }: { lang: Lang }) {
  return <Notice kind="warn" title={lang === "ru" ? "Хранилище не подключено" : "Storage is not connected"}>
    {lang === "ru" ? "Этот раздел хранит данные владельца и откроется, когда к сайту подключат базу." : "This section keeps the owner's data and opens once the site's database is connected."}
  </Notice>;
}
