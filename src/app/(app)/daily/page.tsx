import { DailyPracticeView } from "./view";

// The authed layout reads the session (and thus Cloudflare bindings), so
// nothing under /(app) can be prerendered at build time.
export const dynamic = "force-dynamic";
export const metadata = { title: "Daily practice · TalkUp" };

export default function DailyPage() {
  return <DailyPracticeView />;
}
