import Link from "next/link";
import { redirect } from "next/navigation";
import { faDictionary } from "@/i18n/fa";
import { getServerSession } from "@/lib/api-server";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  let session = null;
  try {
    session = await getServerSession();
  } catch {
    // Allow landing page to render if DB/env isn't configured yet
  }

  if (session) {
    redirect("/dashboard");
  }

  return (
    <main className="container">
      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: "36px",
        }}
      >
        <div>
          <strong style={{ fontSize: "1.15rem" }}>{faDictionary.appName}</strong>
        </div>
        <nav style={{ display: "flex", gap: "12px" }}>
          <Link href="/demo" className="btn btn-secondary">
            دموی آنلاین (بدون اکانت)
          </Link>
          <Link href="/login" className="btn btn-secondary">
            {faDictionary.nav.login}
          </Link>
          <Link href="/register" className="btn btn-primary">
            {faDictionary.nav.register}
          </Link>
        </nav>
      </header>

      <section
        className="card"
        style={{ padding: "36px 28px", marginBottom: "24px" }}
      >
        <span className="badge badge-teal" style={{ marginBottom: "14px" }}>
          {faDictionary.home.badge}
        </span>
        <h1 style={{ fontSize: "1.85rem", margin: "0 0 12px" }}>
          {faDictionary.home.headline}
        </h1>
        <p
          style={{
            color: "var(--text-muted)",
            maxWidth: "740px",
            margin: "0 0 24px",
          }}
        >
          {faDictionary.home.description}
        </p>
        <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
          <Link href="/demo" className="btn btn-primary">
            تست و پرزنت زنده (بدون اکانت + DataForSEO)
          </Link>
          <Link href="/register" className="btn btn-secondary">
            {faDictionary.home.startCta}
          </Link>
          <Link href="/login" className="btn btn-secondary">
            {faDictionary.home.loginCta}
          </Link>
        </div>
      </section>

      <section>
        <h2 style={{ fontSize: "1.15rem", marginBottom: "14px" }}>
          {faDictionary.home.pillarsTitle}
        </h2>
        <div className="grid-3">
          {faDictionary.home.pillars.map((pillar) => (
            <article key={pillar.title} className="card">
              <h3 style={{ margin: "0 0 8px", fontSize: "1rem" }}>
                {pillar.title}
              </h3>
              <p
                style={{
                  margin: 0,
                  color: "var(--text-muted)",
                  fontSize: "0.92rem",
                }}
              >
                {pillar.body}
              </p>
            </article>
          ))}
        </div>
      </section>
    </main>
  );
}
