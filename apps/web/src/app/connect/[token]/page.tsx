import { GscError } from "@seo-engine/core";
import { ConnectInviteClient } from "@/components/ConnectInviteClient";
import { getServices } from "@/lib/runtime";

export const dynamic = "force-dynamic";

export default async function ConnectInvitePage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ gsc?: string }>;
}) {
  const { token } = await params;
  const query = await searchParams;
  const decodedToken = decodeURIComponent(token);

  try {
    const { siteOnboardingService } = await getServices();
    const invite = await siteOnboardingService.getPublicInviteView(decodedToken);

    return (
      <main className="container">
        <ConnectInviteClient
          token={decodedToken}
          initialInvite={invite}
          justConnectedGsc={Boolean(query.gsc)}
        />
      </main>
    );
  } catch (err) {
    const message =
      err instanceof GscError
        ? err.message
        : "لینک دعوت معتبر نیست یا منقضی شده است.";

    return (
      <main className="container">
        <div className="card" style={{ maxWidth: "560px", margin: "40px auto" }}>
          <h1 style={{ margin: "0 0 10px", fontSize: "1.25rem" }}>
            لینک اتصال معتبر نیست
          </h1>
          <p style={{ margin: 0, color: "var(--text-muted)" }}>{message}</p>
        </div>
      </main>
    );
  }
}
