import type { ReactNode } from "react";

type Column<Row> = {
  key: string;
  header: string;
  align?: "left" | "right";
  mono?: boolean;
  /** На телефоне — заголовок карточки. */
  primary?: boolean;
  hideOnPhone?: boolean;
  render: (row: Row) => ReactNode;
};

type DataTableProps<Row> = {
  caption: string;
  columns: Column<Row>[];
  rows: Row[];
  rowKey: (row: Row) => string;
  /** <EmptyState> */
  empty: ReactNode;
  /** Обязателен, если показана часть данных: «Показаны 12 крупнейших из 100». */
  footnote?: ReactNode;
};

/** Одна разметка <table>; на экране уже 640 px строки становятся карточками (.data-table в globals.css). */
export function DataTable<Row>({ caption, columns, rows, rowKey, empty, footnote }: DataTableProps<Row>) {
  if (!rows.length) return <>{empty}</>;
  const cell = (column: Column<Row>) => `${column.mono ? "font-mono" : ""}${column.hideOnPhone ? " max-sm:hidden" : ""}` || undefined;
  return (
    <div>
      <div className="overflow-x-auto">
        <table className="data-table">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              {columns.map((column) => (
                <th key={column.key} scope="col" data-align={column.align} className={column.hideOnPhone ? "max-sm:hidden" : undefined}>{column.header}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={rowKey(row)}>
                {columns.map((column) => (
                  <td key={column.key} data-label={column.header} data-align={column.align} data-primary={column.primary || undefined} className={cell(column)}>
                    {column.render(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {footnote && <p className="type-small mt-3 text-ink-soft">{footnote}</p>}
    </div>
  );
}
