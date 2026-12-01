import { requireSession } from "@/lib/data";
import { ShoppingAssistant } from "@/components/shopping-assistant";
import { assistantConfiguration } from "@/services/approved-content-assistant";
export const metadata = { title: "Product assistant" };
export default async function Assistant() {
  await requireSession();
  const config = assistantConfiguration();
  return (
    <div className="stack">
      <h2>Product and order assistant</h2>
      {config.sandbox && (
        <p className="notice">
          Sandbox mode uses synthetic reference content and local search.
        </p>
      )}
      {!config.enabled && !config.sandbox && (
        <p className="notice">
          AI product answers are awaiting provider configuration and approved
          reference content. Shopping, signed-in order lookup, and RIWAY support
          are available.
        </p>
      )}
      <ShoppingAssistant voiceEnabled={config.voice} />
    </div>
  );
}
