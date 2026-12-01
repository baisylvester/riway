import { createRoot } from "react-dom/client";
import { Checkout } from "../../src/components/checkout";
import { StoreProvider } from "../../src/components/store-provider";

createRoot(document.getElementById("root")!).render(
  <StoreProvider>
    <Checkout
      market="PH"
      assistantHandoff
      savedAddresses={[
        {
          id: "75000000-0000-4000-8000-000000000001",
          full_name: "Synthetic Checkout Buyer",
          phone: "0000000000",
          line1: "1 Synthetic Checkout Street",
          city: "Manila",
          postal_code: "1000",
          country: "PH",
        },
      ]}
      payment={{
        enabled: true,
        mode: "test",
        message: "Synthetic payment control",
        termsVersion: "synthetic-terms",
      }}
    />
  </StoreProvider>,
);
