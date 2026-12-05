import type { ReactNode } from "react";
import IconBox from "./IconBox";

interface StatCardProps {
  label: string;
  value: string | number;
  icon?: ReactNode;
  valueClassName?: string;
  details?: { label: string; value: string | number }[];
  detailsTitle?: string;
}

const StatCard = ({ label, value, icon, valueClassName = "text-stone-800 dark:text-stone-100", details, detailsTitle }: StatCardProps) => (
  <div className="relative group bg-white dark:bg-stone-800 border border-blue-200 dark:border-blue-800 rounded-lg p-4 shadow-sm">
    <div className="flex items-center justify-between">
      <p className="text-sm text-stone-500 dark:text-stone-400">{label}</p>
      {icon && <IconBox icon={icon} />}
    </div>
    <p className={`text-xl font-bold mt-2 ${valueClassName}`}>{value}</p>
    {details && (
      <div
        role="tooltip"
        className="invisible opacity-0 group-hover:visible group-hover:opacity-100 transition-opacity absolute start-0 top-full mt-2 z-50 w-72 max-w-[90vw] rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-stone-800 shadow-lg p-3"
      >
        {detailsTitle && <p className="text-xs font-semibold uppercase tracking-wide text-blue-500 dark:text-blue-400 mb-2">{detailsTitle}</p>}
        {details.length === 0 ? (
          <p className="text-sm text-stone-500 dark:text-stone-400">No torrents</p>
        ) : (
          <ul className="flex flex-col gap-1.5 max-h-60 overflow-y-auto">
            {details.map((d, i) => (
              <li key={i} className="flex items-center justify-between gap-3 text-sm">
                <span className="truncate text-stone-700 dark:text-stone-200" title={d.label}>{d.label}</span>
                <span className="shrink-0 font-medium text-stone-800 dark:text-stone-100">{d.value}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    )}
  </div>
);

export default StatCard;
