import { AuthPanel } from "@/components/auth-panel";
import { Ui } from "@/components/locale-provider";
import { localizedTitle } from "@/lib/locale-server";
export const generateMetadata = () =>
  localizedTitle("Reset your password", "authResetTitle");
export default function Reset() {
  return (
    <section className="auth-container">
      <h1>
        <Ui id="authResetTitle" />
      </h1>
      <AuthPanel mode="reset" />
    </section>
  );
}
