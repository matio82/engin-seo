import { LandingPageView } from "@/components/landing/LandingPageView";
import { getServerSession } from "@/lib/api-server";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  let session = null;
  try {
    session = await getServerSession();
  } catch {
    // Render public landing page cleanly even when API/DB isn't reachable
  }

  return <LandingPageView isAuthenticated={Boolean(session)} />;
}
