"use client";

import { DailyPractice } from "@/components/DailyPractice";
import { useT } from "@/hooks/useT";

export function DailyPracticeView() {
  const { t } = useT();
  return (
    <div className="animate-fade-in">
      <DailyPractice t={t} />
    </div>
  );
}
