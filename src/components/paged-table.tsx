"use client";

import { useState, type ReactNode } from "react";

export const PAGE_SIZE = 50;

/**
 * Урт жагсаалт: нэг хуудсанд 50 мөр, мөр бүрийн эхэнд дугаар (№), доор нь хуудаслалт.
 * head — толгойн <tr>, rows — <tr> мөрүүд (key-тэй), foot — нийлбэрийн <tr> (заавал биш).
 * № баганыг CSS counter-оор зурна (.table-numbered): серверээс ирсэн мөрийг өөрчлөхгүй тул hydration зөрөхгүй.
 */
export function PagedTable({
  head,
  rows,
  foot,
  size = PAGE_SIZE,
  className = "table",
}: {
  head: ReactNode;
  rows: ReactNode[];
  foot?: ReactNode;
  size?: number;
  className?: string;
}) {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const [page, setPage] = useState(1);
  const cur = Math.min(page, pages);
  const start = (cur - 1) * size;
  return (
    <>
      <div className="overflow-x-auto">
        <table className={`${className} table-numbered`}>
          <thead>{head}</thead>
          <tbody style={{ counterReset: `row ${start}` }}>{rows.slice(start, start + size)}</tbody>
          {foot && <tfoot>{foot}</tfoot>}
        </table>
      </div>
      <Pager page={cur} pages={pages} total={rows.length} size={size} onPage={setPage} />
    </>
  );
}

/** Хуудаслалт: Эхэнд · Өмнөх · n / N · Дараах · Сүүлд */
export function Pager({ page, pages, total, size, onPage }: { page: number; pages: number; total: number; size: number; onPage: (n: number) => void }) {
  if (pages <= 1) return null;
  const btn = (n: number, label: string) => (
    <button type="button" className="btn-ghost" onClick={() => onPage(n)}>
      {label}
    </button>
  );
  return (
    <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5 text-sm">
      {page > 1 && (
        <>
          {btn(1, "« Эхэнд")}
          {btn(page - 1, "← Өмнөх")}
        </>
      )}
      <span className="px-1 text-gray-500">
        {page} / {pages} <span className="text-xs text-gray-400">· {(page - 1) * size + 1}–{Math.min(page * size, total)} / {total} мөр</span>
      </span>
      {page < pages && (
        <>
          {btn(page + 1, "Дараах →")}
          {btn(pages, "Сүүлд »")}
        </>
      )}
    </div>
  );
}
