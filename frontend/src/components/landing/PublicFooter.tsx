import Link from "next/link";
import { BrandMark } from "@/components/ui/BrandMark";

export function PublicFooter() {
  return (
    <footer
      className="no-print"
      style={{
        background: "#0D1912",
        color: "#F3F6F2",
        borderTop: "1px solid rgba(198, 161, 91, 0.22)",
        padding: "56px 0 32px",
        marginTop: "72px",
      }}
    >
      <div className="se-container">
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
            gap: "32px",
            paddingBottom: "36px",
            borderBottom: "1px solid rgba(243, 246, 242, 0.08)",
          }}
        >
          <div style={{ maxWidth: "320px" }}>
            <BrandMark href="/" size="lg" inverse />
            <p
              style={{
                margin: "14px 0 0",
                fontSize: "0.88rem",
                color: "#A6BDB0",
                lineHeight: 1.75,
              }}
            >
              زیرساخت مهندسی و هوش سئوی مبتنی بر شواهد؛ اتصال مستقیم میان داده‌های خزش، سرچ کنسول،
              سرعت صفحه و کد منبع وب‌سایت.
            </p>
          </div>

          <div>
            <h4 style={{ margin: "0 0 12px", fontSize: "0.92rem", color: "#C6A15B" }}>
              مسیرهای پلتفرم
            </h4>
            <ul
              style={{
                margin: 0,
                padding: 0,
                listStyle: "none",
                display: "flex",
                flexDirection: "column",
                gap: "8px",
                fontSize: "0.88rem",
              }}
            >
              <li>
                <Link href="/demo" style={{ color: "#F3F6F2" }}>
                  تحلیل فوری وب‌سایت (رایگان)
                </Link>
              </li>
              <li>
                <Link href="/dashboard" style={{ color: "#A6BDB0" }}>
                  پنل مدیریت فضای کاری
                </Link>
              </li>
              <li>
                <Link href="/register" style={{ color: "#A6BDB0" }}>
                  ایجاد حساب کاربری
                </Link>
              </li>
              <li>
                <Link href="/login" style={{ color: "#A6BDB0" }}>
                  ورود به حساب
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h4 style={{ margin: "0 0 12px", fontSize: "0.92rem", color: "#C6A15B" }}>
              هسته فناوری
            </h4>
            <ul
              style={{
                margin: 0,
                padding: 0,
                listStyle: "none",
                display: "flex",
                flexDirection: "column",
                gap: "8px",
                fontSize: "0.86rem",
                color: "#A6BDB0",
              }}
            >
              <li>خزنده ایمن + ۶۷ قانون تخصصی</li>
              <li>سنجش عرض پیکسلی فارسی و SERP</li>
              <li>تحلیل AST کد Next.js و WordPress</li>
              <li>گارد ۷ لایه هوش مصنوعی مبتنی بر شواهد</li>
            </ul>
          </div>

          <div>
            <h4 style={{ margin: "0 0 12px", fontSize: "0.92rem", color: "#C6A15B" }}>
              استاندارد معماری
            </h4>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
              {["Forest Green & Gold", "Light + Dark UI", "Zero-Hallucination AI", "Multi-Tenant Isolation"].map(
                (tag) => (
                  <span
                    key={tag}
                    className="se-latin"
                    style={{
                      fontSize: "0.74rem",
                      padding: "4px 10px",
                      borderRadius: "999px",
                      background: "rgba(36, 100, 72, 0.25)",
                      border: "1px solid rgba(198, 161, 91, 0.22)",
                      color: "#F3F6F2",
                    }}
                  >
                    {tag}
                  </span>
                ),
              )}
            </div>
          </div>
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "12px",
            paddingTop: "20px",
            fontSize: "0.8rem",
            color: "#789384",
          }}
        >
          <span>© ۱۴۰۵ SEO ENGIN — تمامی حقوق محفوظ است.</span>
          <span className="se-latin" style={{ color: "#C6A15B", fontWeight: 600 }}>
            ENGINEERED BY ENGIN
          </span>
        </div>
      </div>
    </footer>
  );
}
