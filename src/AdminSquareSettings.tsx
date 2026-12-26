import React, { useEffect, useRef, useState } from "react";
import { ScrollView, Switch } from "react-native";
import { api } from "./api";
import { useApp } from "./context";
import type { SquareConfigurations, SquareIntegrationStatus } from "./types";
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
  Empty,
} from "./ui";

type Environment = SquareIntegrationStatus["environment"];
const name = (environment: Environment) =>
  environment === "sandbox" ? "Testing" : "Production";

export default function AdminSquareSettings() {
  const { data, run, refresh } = useApp();
  const [storeId, setStoreId] = useState("");
  const [configs, setConfigs] = useState<SquareConfigurations | null>(null);
  const [environment, setEnvironment] = useState<Environment>("sandbox");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState<Environment | null>(null);
  const [applicationId, setApplicationId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const generation = useRef(0);
  const path = `/admin/cafes/${encodeURIComponent(storeId)}/square`;
  const store = data.stores.find((cafe) => cafe.id === storeId);
  useEffect(() => {
    const id = ++generation.current;
    setConfigs(null);
    setError("");
    setLoading(false);
    if (storeId) {
      setLoading(true);
      void api<SquareConfigurations>(`${path}/configurations`)
        .then((result) => {
          if (id !== generation.current) return;
          setConfigs(result);
          setEnvironment(result.activeEnvironment ?? "sandbox");
        })
        .catch((err) => {
          if (id === generation.current)
            setError(
              err instanceof Error
                ? err.message
                : "Could not load Square settings.",
            );
        })
        .finally(() => {
          if (id === generation.current) setLoading(false);
        });
    }
    return () => {
      generation.current++;
    };
  }, [storeId, revision]);
  const close = () => {
    if (!saving) {
      setEditing(null);
      setAccessToken("");
    }
  };
  const edit = (next: Environment) => {
    if (!configs) return;
    setEditing(next);
    setApplicationId(configs[next].applicationId);
    setLocationId(configs[next].locationId);
    setAccessToken("");
  };
  return (
    <Section>
      <Heading>Square payment settings</Heading>
      <Select
        label="Cafe for payment settings"
        value={storeId}
        onChange={(value) => {
          if (saving) return;
          setStoreId(value);
          setEditing(null);
          setAccessToken("");
        }}
        options={[
          { value: "", label: "Select a cafe" },
          ...data.stores.map((cafe) => ({ value: cafe.id, label: cafe.name })),
        ]}
      />
      {!storeId ? (
        <Empty>Select a cafe to manage Testing and Production payments.</Empty>
      ) : loading ? (
        <Copy>Loading Square settings…</Copy>
      ) : (
        configs && (
          <Box style={{ gap: 20 }}>
            <Copy style={{ fontWeight: "700" }}>{store?.name}</Copy>
            <Small>
              Active payment environment:{" "}
              {configs.activeEnvironment
                ? name(configs.activeEnvironment)
                : "Not configured"}
            </Small>
            <Row style={{ flexWrap: "wrap" }}>
              <Copy>Testing</Copy>
              <Switch
                accessibilityLabel="Accept Production payments instead of Testing payments"
                value={environment === "production"}
                disabled={saving}
                onValueChange={(production) =>
                  setEnvironment(production ? "production" : "sandbox")
                }
                trackColor={{ false: "#b3b3b3", true: "#000" }}
              />
              <Copy>Production</Copy>
            </Row>
            <Small>
              Testing uses Square Sandbox. Production accepts real payments.
              Changes apply only to the selected cafe after saving.
            </Small>
            {!configs[environment].configured && (
              <Small>
                Configure and verify Square {name(environment)} before
                activating it.
              </Small>
            )}
            <Btn
              disabled={
                saving ||
                !configs[environment].configured ||
                configs.activeEnvironment === environment
              }
              onPress={() => {
                setSaving(true);
                void run(
                  async () => {
                    const result = await api<SquareConfigurations>(
                      `${path}/environment`,
                      { environment },
                    );
                    setConfigs(result);
                    await refresh();
                  },
                  `Square ${name(environment)} payments selected.`,
                ).finally(() => setSaving(false));
              }}
            >
              Save payment environment
            </Btn>
            <Row style={{ flexWrap: "wrap" }}>
              <Btn outline disabled={saving} onPress={() => edit("sandbox")}>
                Configure Square Sandbox
              </Btn>
              <Btn outline disabled={saving} onPress={() => edit("production")}>
                Configure Square Production
              </Btn>
            </Row>
            <Small>
              Sandbox:{" "}
              {configs.sandbox.configured ? "Verified" : "Not configured"} ·
              Production:{" "}
              {configs.production.configured ? "Verified" : "Not configured"}
            </Small>
            <Small>
              Online payment activation is controlled separately in the cafe's
              settings.
            </Small>
          </Box>
        )
      )}
      {!!error && (
        <Box style={{ gap: 12 }}>
          <Copy style={{ color: "#b3261e" }}>{error}</Copy>
          <Btn outline onPress={() => setRevision((value) => value + 1)}>
            Retry loading settings
          </Btn>
        </Box>
      )}
      <Dialog
        visible={!!editing}
        title={`Square ${editing === "sandbox" ? "Sandbox" : "Production"} configuration`}
        onClose={close}
      >
        <ScrollView
          style={{ flexShrink: 1 }}
          contentContainerStyle={{ gap: 20 }}
          keyboardShouldPersistTaps="handled"
        >
          <Copy>{store?.name}</Copy>
          <Small>
            {editing === "sandbox"
              ? "Use credentials from your Square Sandbox application."
              : "Use Production credentials for this cafe's Square account."}
          </Small>
          <Field
            label="Square application ID"
            value={applicationId}
            onChange={setApplicationId}
            maxLength={150}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Field
            label="Square location ID"
            value={locationId}
            onChange={setLocationId}
            maxLength={100}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Field
            label="Square access token"
            value={accessToken}
            onChange={setAccessToken}
            maxLength={4096}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            secureTextEntry
            placeholder={
              editing && configs?.[editing].configured
                ? "Leave blank to keep this environment's token"
                : "Enter access token"
            }
          />
          <Small>
            Saved access tokens are encrypted and never displayed. Saving the
            active environment updates its configuration immediately; saving the
            other environment does not activate it.
          </Small>
          <Btn
            disabled={
              saving || !applicationId.trim() || !locationId.trim() || !editing
            }
            onPress={() => {
              if (!editing) return;
              setSaving(true);
              void run(async () => {
                await api(`${path}/configurations/${editing}`, {
                  applicationId,
                  locationId: locationId.trim(),
                  accessToken,
                });
                setAccessToken("");
                setEditing(null);
                setConfigs(
                  await api<SquareConfigurations>(`${path}/configurations`),
                );
                await refresh();
              }, "Square configuration verified and saved.").finally(() =>
                setSaving(false),
              );
            }}
          >
            {saving ? "Verifying…" : "Verify and save configuration"}
          </Btn>
          <Btn outline disabled={saving} onPress={close}>
            Cancel
          </Btn>
        </ScrollView>
      </Dialog>
    </Section>
  );
}
