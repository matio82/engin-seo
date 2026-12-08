import Link from "next/link";

export function BrandMark({
  href = "/",
  size = "md",
  inverse = false,
}: {
  href?: string;
  size?: "sm" | "md" | "lg";
  inverse?: boolean;
}) {
  const iconBoxSize = size === "lg" ? 42 : size === "sm" ? 32 : 36;
  const titleSize = size === "lg" ? "1.15rem" : size === "sm" ? "0.95rem" : "1.05rem";

  return (
    <Link
      href={href}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "11px",
        textDecoration: "none",
        color: inverse ? "#F3F6F2" : "var(--text)",
      }}
    >
      <span
        style={{
          width: `${iconBoxSize}px`,
          height: `${iconBoxSize}px`,
          borderRadius: "11px",
          background: "linear-gradient(145deg, #D9B773 0%, #C6A15B 60%, #A9833D 100%)",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          boxShadow: "0 6px 18px -6px rgba(198, 161, 91, 0.55), inset 0 1px 0 rgba(255,255,255,0.45)",
          flexShrink: 0,
        }}
        aria-hidden="true"
      >
        <svg
          width={Math.round(iconBoxSize * 0.58)}
          height={Math.round(iconBoxSize * 0.58)}
          viewBox="0 0 24 24"
          fill="none"
        >
          <rect
            x="3"
            y="4"
            width="18"
            height="16"
            rx="4"
            stroke="#0D1912"
            strokeWidth="1.9"
          />
          <path
            d="M7 14.5L10.2 11.3L12.8 13.4L17 8.5"
            stroke="#0D1912"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="17" cy="8.5" r="1.4" fill="#0D1912" />
        </svg>
      </span>
      <span style={{ display: "flex", flexDirection: "column", lineHeight: 1.15 }}>
        <strong
          className="se-latin"
          style={{
            fontSize: titleSize,
            fontWeight: 800,
            letterSpacing: "0.03em",
          }}
        >
          SEO ENGIN
        </strong>
        <span
          style={{
            fontSize: "0.68rem",
            letterSpacing: "0.08em",
            color: inverse ? "#C6A15B" : "var(--se-gold-text)",
            fontWeight: 600,
          }}
        >
          هوش مهندسی سئو
        </span>
      </span>
    </Link>
  );
}
