import { RecordingsPageView } from "./_components/recordings-view";

// The authed layout reads the session (and thus Cloudflare bindings), so
// nothing under /(app) can be prerendered at build time.
export const dynamic = "force-dynamic";
export const metadata = { title: "Recordings · TalkUp" };

export default function RecordingsPage() {
  return <RecordingsPageView />;
}
