"use client";

import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { DailyPractice } from "@/components/DailyPractice";
import { useT } from "@/hooks/useT";

const PracticeStudio = dynamic(() => import("../practice/_components/practice-studio").then(m => m.PracticeStudio));

export function DailyPracticeView() {
  const { t } = useT();
  const practicing = useSearchParams().get("section") === "content";
  return (
    <div className="animate-fade-in">
      <div hidden={practicing}><DailyPractice t={t} /></div>
      {practicing && <PracticeStudio linkedScript={null} />}
    </div>
  );
}
