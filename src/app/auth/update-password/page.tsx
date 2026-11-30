import { AuthPanel } from "@/components/auth-panel";
import { Ui } from "@/components/locale-provider";
import { localizedTitle } from "@/lib/locale-server";
export const generateMetadata = () =>
  localizedTitle("Choose a new password", "authUpdateTitle");
export default function Update() {
  return (
    <section className="auth-container">
      <h1>
        <Ui id="authUpdateTitle" />
      </h1>
      <AuthPanel mode="update" />
    </section>
  );
}
