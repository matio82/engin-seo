import type { PublicOnboardingInviteView } from "@seo-engine/core";
import { ConnectInviteClient } from "@/components/ConnectInviteClient";
import { fetchBackendApi } from "@/lib/api-server";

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

  const res = await fetchBackendApi<{ invite: PublicOnboardingInviteView }>(
    `/api/connect/${encodeURIComponent(decodedToken)}`,
  );

  if (!res.ok || !res.data?.invite) {
    return (
      <main className="container">
        <div className="card" style={{ maxWidth: "560px", margin: "40px auto" }}>
          <h1 style={{ margin: "0 0 10px", fontSize: "1.25rem" }}>
            لینک اتصال معتبر نیست
          </h1>
          <p style={{ margin: 0, color: "var(--text-muted)" }}>
            لینک دعوت معتبر نیست یا منقضی شده است.
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className="container">
      <ConnectInviteClient
        token={decodedToken}
        initialInvite={res.data.invite}
        justConnectedGsc={Boolean(query.gsc)}
      />
    </main>
  );
}
