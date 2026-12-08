import type { DataForSeoLocationPreset } from "@seo-engine/core";
import Link from "next/link";
import { LiveDemoAnalyzer } from "@/components/LiveDemoAnalyzer";
import { faDictionary } from "@/i18n/fa";
import { fetchBackendApi } from "@/lib/api-server";

export const dynamic = "force-dynamic";

interface DemoMetaResponse {
  dataForSeoConfigured: boolean;
  locations: DataForSeoLocationPreset[];
}

export default async function DemoPage() {
  let initialConfigured = false;
  let locations: DataForSeoLocationPreset[] | undefined;

  try {
    const res = await fetchBackendApi<DemoMetaResponse>("/api/demo/analyze");
    if (res.ok && res.data) {
      initialConfigured = res.data.dataForSeoConfigured;
      locations = res.data.locations;
    }
  } catch {
    // Render cleanly even if API metadata fetch fails transiently
  }

  return (
    <main className="container">
      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "12px",
          marginBottom: "24px",
        }}
      >
        <Link href="/" style={{ textDecoration: "none", color: "inherit" }}>
          <strong style={{ fontSize: "1.15rem" }}>{faDictionary.appName}</strong>
        </Link>
        <nav style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
          <Link href="/dashboard" className="btn btn-secondary">
            داشبورد
          </Link>
          <Link href="/login" className="btn btn-secondary">
            {faDictionary.nav.login}
          </Link>
          <Link href="/register" className="btn btn-primary">
            {faDictionary.nav.register}
          </Link>
        </nav>
      </header>

      <LiveDemoAnalyzer
        initialDataForSeoConfigured={initialConfigured}
        locations={locations}
      />
    </main>
  );
}
