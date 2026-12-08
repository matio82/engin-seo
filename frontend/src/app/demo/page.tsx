import { LiveDemoAnalyzer } from "@/components/LiveDemoAnalyzer";
import { PublicFooter } from "@/components/landing/PublicFooter";
import { PublicNavbar } from "@/components/landing/PublicNavbar";
import { getServerSession } from "@/lib/api-server";

export const dynamic = "force-dynamic";

export default async function DemoPage({
  searchParams,
}: {
  searchParams?: Promise<{ url?: string }>;
}) {
  const resolved = searchParams ? await searchParams : {};
  let isAuthenticated = false;
  try {
    const session = await getServerSession();
    isAuthenticated = Boolean(session);
  } catch {
    // Allow public access even if session check fails transiently
  }

  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>
      <PublicNavbar isAuthenticated={isAuthenticated} isDemoPage />
      <main className="se-container" style={{ flex: 1, paddingTop: "32px", paddingBottom: "40px" }}>
        <LiveDemoAnalyzer initialUrl={resolved.url ?? ""} />
      </main>
      <PublicFooter />
    </div>
  );
}
