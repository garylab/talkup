import { redirect } from "next/navigation";
import { getServerSession } from "@/lib/session";
import { getOrCreateDefaultCollection } from "@/lib/api-helpers";
import { AppShell } from "./_components/app-shell";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getServerSession();
  if (!session) redirect("/login");
  // Every script needs a collection, so make sure the fallback one exists
  // before any page under here tries to list or create scripts.
  await getOrCreateDefaultCollection(Number(session.user.id));

  return <AppShell>{children}</AppShell>;
}
