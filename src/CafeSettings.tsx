import React, { useEffect, useState } from "react";
import { ScrollView, Switch } from "react-native";
import {
  Box,
  Row,
  Copy,
  Small,
  Section,
  Heading,
  Btn,
  Field,
  Select,
  Dialog,
  Link,
} from "./ui";
import { useApp } from "./context";
import { api } from "./api";
import { chooseFile, externalLink } from "./platform";
import type { Store, SquareIntegrationStatus } from "./types";
import AppLogo from "./AppLogo";
import { TIER_IDS, TIER_LABELS, normalizeTier, cafePlan } from "./tiers";

export function CafeSettings({
  store,
  onClose,
  onIntegration,
}: {
  store: Store;
  onClose: () => void;
  onIntegration: (draft: Store) => void;
}) {
  const { data, run, refresh } = useApp();
  const [draft, setDraft] = useState({
    ...store,
    onlinePaymentsEnabled: store.onlinePaymentsEnabled ?? false,
  });
  const [configured, setConfigured] = useState(false);
  const [status, setStatus] = useState("Loading Square connection…");
  useEffect(() => {
    let active = true;
    void api<SquareIntegrationStatus>(
      `/cafes/${encodeURIComponent(store.id)}/square`,
    )
      .then((result) => {
        if (!active) return;
        setConfigured(result.configured);
        setStatus(
          result.configured
            ? `Square connected · ${result.environment === "sandbox" ? "Sandbox" : "Production"}`
            : "Configure Square before activating online payments.",
        );
      })
      .catch(() => {
        if (active)
          setStatus(
            "Square connection could not be loaded. You can still edit the cafe profile.",
          );
      });
    return () => {
      active = false;
    };
  }, [store.id]);
  const update = (values: Partial<Store>) =>
    setDraft((current) => ({ ...current, ...values }));
  const save = async () => {
    const saved = await api<Store>("/admin", {
      ...draft,
      storeId: store.id,
      action: "cafe",
    });
    await refresh();
    return saved;
  };
  return (
    <Dialog visible title={`Edit cafe · ${store.name}`} onClose={onClose}>
      <ScrollView
        style={{ flexShrink: 1 }}
        contentContainerStyle={{ gap: 20 }}
        keyboardShouldPersistTaps="handled"
      >
        <Field
          label="Cafe name"
          value={draft.name}
          onChange={(name) => update({ name })}
          maxLength={120}
        />
        <Field
          label="Cafe address"
          value={draft.address}
          onChange={(address) => update({ address })}
          maxLength={300}
          multiline
        />
        <Field
          label="Contact number"
          value={draft.phone}
          onChange={(phone) => update({ phone })}
          maxLength={40}
          keyboardType="phone-pad"
        />
        <Select
          label="Currency"
          value={draft.currency}
          onChange={(currency) => update({ currency })}
          options={["AUD", "USD", "NZD", "GBP", "EUR"].map((value) => ({
            value,
            label: value,
          }))}
        />
        {!!draft.logo && (
          <AppLogo uri={draft.logo} label="Cafe logo preview" maxWidth={280} />
        )}
        <Btn
          outline
          disabled={!cafePlan(draft, data.tierPlans).brandedLogo}
          onPress={() =>
            void run(async () => {
              const file = await chooseFile("image/png,image/jpeg,image/webp");
              if (file) {
                if (!file.data || file.data.length >= 180000)
                  throw new Error(
                    "Choose a PNG, JPEG or WebP image smaller than 130 KB.",
                  );
                update({ logo: file.data });
              }
            })
          }
        >
          Upload cafe logo
        </Btn>
        {!!draft.logo && (
          <Link onPress={() => update({ logo: "" })}>Remove cafe logo</Link>
        )}
        <Select
          label="Tier"
          value={normalizeTier(draft.tier)}
          onChange={(tier) => update({ tier: tier as Store["tier"] })}
          options={TIER_IDS.map((id) => ({
            value: id,
            label: TIER_LABELS[id],
          }))}
        />
        <Box style={{ gap: 8 }}>
          <Row>
            <Copy style={{ flex: 1 }}>Activate online payments</Copy>
            <Switch
              accessibilityLabel="Activate online payments"
              value={draft.onlinePaymentsEnabled}
              disabled={!configured && !draft.onlinePaymentsEnabled}
              onValueChange={(onlinePaymentsEnabled) =>
                update({ onlinePaymentsEnabled })
              }
              trackColor={{ false: "#b3b3b3", true: "#000" }}
            />
          </Row>
          <Small>{status}</Small>
          <Small>
            Customers can pay by credit card and eligible Apple Pay or Google
            Pay wallets at Square checkout.
          </Small>
        </Box>
        <Btn outline onPress={() => onIntegration(draft)}>
          Modify payment integration
        </Btn>
        <Btn
          compact
          outline
          onPress={() =>
            void run(async () => {
              await save();
              await api("/admin", { action: "build", storeId: store.id });
              await refresh();
            }, "Cafe saved and app configuration duplicated.")
          }
        >
          Duplicate app config
        </Btn>
        <Btn
          onPress={() =>
            void run(async () => {
              await save();
              onClose();
            }, "Cafe updated.")
          }
        >
          Save cafe
        </Btn>
      </ScrollView>
    </Dialog>
  );
}

export function SquareIntegrationPage({
  store,
  onBack,
  backLabel = "Back to cafe settings",
}: {
  store: Store;
  onBack?: () => void;
  backLabel?: string;
}) {
  const { data, run, refresh } = useApp();
  const currentStore =
    data.stores.find((cafe) => cafe.id === store.id) ?? store;
  const [settings, setSettings] = useState<SquareIntegrationStatus>({
    environment: "sandbox",
    locationId: "",
    applicationId: "",
    configured: false,
  });
  const [accessToken, setAccessToken] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [instructions, setInstructions] = useState(false);
  const load = async () => {
    setError("");
    try {
      setSettings(await api(`/cafes/${encodeURIComponent(store.id)}/square`));
      setLoaded(true);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    void load();
  }, [store.id]);
  return (
    <Section>
      <Heading>Square payment integration</Heading>
      <Copy>{store.name}</Copy>
      <Btn outline onPress={() => setInstructions(true)}>
        Square integration instructions
      </Btn>
      {onBack && (
        <Btn outline onPress={onBack}>
          {backLabel}
        </Btn>
      )}
      {!!error && (
        <>
          <Small>{error}</Small>
          <Btn outline onPress={() => void load()}>
            Retry loading integration
          </Btn>
        </>
      )}
      <Dialog
        visible={instructions}
        title="Square Production setup"
        onClose={() => setInstructions(false)}
      >
        <ScrollView
          style={{ flexShrink: 1 }}
          contentContainerStyle={{ gap: 16 }}
        >
          <Copy style={{ fontWeight: "700" }}>
            Step 1: Open or create an application
          </Copy>
          <Copy>
            Sign in to the Square Developer Dashboard with your Square account.
            Select an existing application under Applications, or choose New
            Application, enter a name and save it.
          </Copy>
          <Link
            onPress={() =>
              void externalLink(
                "https://developer.squareup.com/console/en/apps",
              )
            }
          >
            Square Developer Dashboard
          </Link>
          <Copy style={{ fontWeight: "700" }}>Step 2: Choose Production</Copy>
          <Copy>
            Select Production at the top of your application's page. Production
            credentials accept real, live payments.
          </Copy>
          <Copy style={{ fontWeight: "700" }}>
            Step 3: Copy your credentials
          </Copy>
          <Copy>
            Application ID: Open Credentials in the left menu and copy the
            Production Application ID.
          </Copy>
          <Copy>
            Access Token: On the Credentials page, find the Access token
            section. Choose Show and copy the Production Personal Access Token.
          </Copy>
          <Small>
            Keep your access token secret. It grants access to your Square
            account data.
          </Small>
          <Copy>
            Location ID: Open Locations in the left menu and copy the Location
            ID for this cafe's business location.
          </Copy>
          <Copy>
            Enter these values on this page, choose Production and press Verify
            and save Square integration. Then activate online payments when you
            are ready to accept payments.
          </Copy>
          <Copy style={{ fontWeight: "700" }}>Step 4: Enable Apple Pay</Copy>
          <Copy>
            In the same Square application, select Apple Pay and add your app's
            exact HTTPS domain, including its subdomain. Complete domain
            verification. This app provides Square's verification file at
            /.well-known/apple-developer-merchantid-domain-association.
          </Copy>
          <Small>
            Apple Pay requires a registered HTTPS domain and Safari with Apple
            Pay set up. Google Pay requires HTTPS and an available Google Pay
            wallet. Both wallets require HTTPS; Apple Pay also cannot be
            completed on localhost.
          </Small>
          <Btn onPress={() => setInstructions(false)}>Close instructions</Btn>
        </ScrollView>
      </Dialog>
      {!loaded ? (
        <Small>Loading integration details…</Small>
      ) : (
        <>
          <Select
            label="Environment"
            value={settings.environment}
            onChange={(environment) => {
              setSettings({
                ...settings,
                environment:
                  environment as SquareIntegrationStatus["environment"],
              });
              setAccessToken("");
            }}
            options={[
              { value: "sandbox", label: "Sandbox · test payments" },
              { value: "production", label: "Production · live payments" },
            ]}
          />
          <Field
            label="Square application ID"
            value={settings.applicationId}
            onChange={(applicationId) =>
              setSettings({ ...settings, applicationId })
            }
            autoCapitalize="none"
            maxLength={150}
          />
          <Field
            label="Square location ID"
            value={settings.locationId}
            onChange={(locationId) =>
              setSettings({ ...settings, locationId: locationId.trim() })
            }
            autoCapitalize="none"
            maxLength={100}
          />
          <Field
            label="Square access token"
            value={accessToken}
            onChange={setAccessToken}
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
            autoComplete="off"
            maxLength={4096}
            placeholder={
              settings.configured
                ? "Leave blank to keep the saved token"
                : "Enter access token"
            }
          />
          <Small>
            The token is encrypted on the server and is never displayed after
            saving. Use a Square token with merchant profile, orders, payments,
            customers and cards access.
          </Small>
          <Small>
            {settings.environment === "sandbox"
              ? "Sandbox uses test cards. Wallet availability depends on your Square setup, browser and device."
              : "Production accepts real payments. Apple Pay and Google Pay appear on supported devices for eligible Square accounts."}
          </Small>
          <Btn
            onPress={() =>
              void run(async () => {
                const saved = await api<SquareIntegrationStatus>(
                  `/cafes/${encodeURIComponent(store.id)}/square`,
                  { ...settings, accessToken },
                );
                setSettings(saved);
                setAccessToken("");
                await refresh();
              }, "Square integration verified and saved. Activate online payments in Settings when ready.")
            }
          >
            Verify and save Square integration
          </Btn>
          {data.user?.role === "admin" && (
            <Row>
              <Copy style={{ flex: 1 }}>Activate online payments</Copy>
              <Switch
                accessibilityLabel="Activate online payments"
                value={currentStore.onlinePaymentsEnabled === true}
                disabled={
                  !settings.configured &&
                  currentStore.onlinePaymentsEnabled !== true
                }
                onValueChange={(enabled) =>
                  void run(async () => {
                    await api(
                      `/cafes/${encodeURIComponent(store.id)}/payments`,
                      {
                        enabled,
                      },
                    );
                    await refresh();
                  }, "Online payment settings updated.")
                }
                trackColor={{ false: "#b3b3b3", true: "#000" }}
              />
            </Row>
          )}
        </>
      )}
    </Section>
  );
}
