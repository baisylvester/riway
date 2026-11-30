import { AuthPanel } from "@/components/auth-panel";
import { Ui } from "@/components/locale-provider";
import { localizedTitle } from "@/lib/locale-server";
export const generateMetadata = () =>
  localizedTitle("Create your account", "authCreate");
export default function Register() {
  return (
    <section className="auth-container">
      <span className="eyebrow">
        <Ui id="authRegisterEyebrow" />
      </span>
      <h1>
        <Ui id="authRegisterTitle" />
      </h1>
      <p className="muted">
        <Ui id="authRegisterText" />
      </p>
      <AuthPanel mode="register" />
    </section>
  );
}
