import { redirect } from "next/navigation";
import { AuthForm } from "@/components/AuthForm";
import { getServerSession } from "@/lib/api-server";

export const dynamic = "force-dynamic";

export default async function RegisterPage() {
  try {
    const session = await getServerSession();
    if (session) {
      redirect("/dashboard");
    }
  } catch {
    // Allow rendering form even if runtime check fails
  }

  return <AuthForm mode="register" />;
}
