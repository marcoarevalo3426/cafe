import React, { useState } from "react";
import { Pressable, ScrollView } from "react-native";
import {
  Box,
  Row,
  Copy,
  Heading,
  Small,
  Section,
  Btn,
  Field,
  Select,
  Dialog,
  Check,
  Link,
  Empty,
} from "./ui";
import { useApp } from "./context";
import { api } from "./api";
import { money, type User, type Store } from "./types";
import { chooseFile, exportJSON } from "./platform";
import { parseCafeImport } from "./import";
import AppLogo from "./AppLogo";
import { APP_LOGO } from "./brand-logo";
import { AdminFeedback, AdminErrorLogs } from "./AdminReports";
import { ManagementReports, AwsManagement } from "./AdminMonitoring";
import {
  isAdminAccount,
  canChangeProtectedAccountType,
} from "./allowed-accounts";
import { CafeSettings, SquareIntegrationPage } from "./CafeSettings";
import TierManagement from "./TierManagement";
import { TIER_IDS, TIER_LABELS, normalizeTier, tierPlans } from "./tiers";
export const ADMIN_MANAGEMENT_PAGES = [
  "Cafes",
  "Accounts",
  "Import cafes",
  "Subscriptions",
  "Tier management",
  "App logo",
  "Feedback",
  "Announcements",
  "App builds",
  "Error logs",
  "Reports",
  "AWS",
] as const;
export type AdminManagementPage = (typeof ADMIN_MANAGEMENT_PAGES)[number];

export default function Admin({ section }: { section: AdminManagementPage }) {
  const { data, run, refresh, nav } = useApp();
  const [importText, setImportText] = useState(""),
    [announcement, setAnnouncement] = useState(""),
    [defaultLogo, setDefaultLogo] = useState(data.appLogo ?? ""),
    [editor, setEditor] = useState<Partial<User> | null>(null),
    [deleteUser, setDeleteUser] = useState<User | null>(null),
    [resetUser, setResetUser] = useState<User | null>(null),
    [deleteCafe, setDeleteCafe] = useState<Store | null>(null),
    [cafeEditor, setCafeEditor] = useState<Store | null>(null),
    [integrationCafe, setIntegrationCafe] = useState<Store | null>(null),
    [search, setSearch] = useState("");
  const execute = (body: any, message: string) =>
    run(async () => {
      await api("/admin", body);
      await refresh();
    }, message);
  const accounts = (data.users ?? []).filter((account) =>
    `${account.email} ${account.name} ${data.stores.find((store) => store.id === account.storeId)?.name ?? ""}`
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  const editingAccount = data.users?.find(
    (account) => account.id === editor?.id,
  );
  if (integrationCafe)
    return (
      <SquareIntegrationPage
        store={integrationCafe}
        onBack={() => {
          const current = data.stores.find(
            (store) => store.id === integrationCafe.id,
          );
          setCafeEditor({
            ...integrationCafe,
            paymentProvider: current?.paymentProvider,
            onlinePaymentsEnabled: current?.onlinePaymentsEnabled,
            onlinePaymentsAvailable: current?.onlinePaymentsAvailable,
          });
          setIntegrationCafe(null);
        }}
      />
    );
  return (
    <Section>
      <Heading>{section}</Heading>
      {section === "Cafes" ? (
        <>
          <ScrollView horizontal contentContainerStyle={{ flexGrow: 1 }}>
            <Box
              role="table"
              aria-label="Cafes"
              style={{ flex: 1, minWidth: 580, gap: 0 }}
            >
              <Row
                role="row"
                style={{
                  padding: 16,
                  borderBottomWidth: 1,
                  borderColor: "#b3b3b3",
                }}
              >
                <Copy
                  role="columnheader"
                  style={{ flex: 1, minWidth: 180, fontWeight: "700" }}
                >
                  Cafe
                </Copy>
                <Copy
                  role="columnheader"
                  style={{ width: 150, fontWeight: "700" }}
                >
                  Subscription
                </Copy>
                <Copy
                  role="columnheader"
                  style={{ width: 100, fontWeight: "700", textAlign: "center" }}
                >
                  Edit
                </Copy>
                <Copy
                  role="columnheader"
                  style={{ width: 56, fontWeight: "700", textAlign: "center" }}
                >
                  Delete
                </Copy>
              </Row>
              {!data.stores.length && <Empty>No cafes yet.</Empty>}
              {data.stores.map((s) => (
                <Row
                  key={s.id}
                  role="row"
                  style={{
                    padding: 16,
                    borderBottomWidth: 1,
                    borderColor: "#d9d9d9",
                  }}
                >
                  <Box role="cell" style={{ flex: 1, minWidth: 180, gap: 4 }}>
                    <Copy style={{ fontWeight: "600" }}>{s.name}</Copy>
                    {!!s.address && <Small>{s.address}</Small>}
                  </Box>
                  <Copy role="cell" style={{ width: 150 }}>
                    {s.subscription}
                  </Copy>
                  <Box role="cell" style={{ width: 100 }}>
                    <Btn
                      compact
                      outline
                      label={`Edit cafe ${s.name}`}
                      onPress={() => setCafeEditor(s)}
                    >
                      Edit
                    </Btn>
                  </Box>
                  <Box role="cell" style={{ width: 56, alignItems: "center" }}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Delete cafe ${s.name}`}
                      hitSlop={6}
                      onPress={() => setDeleteCafe(s)}
                      style={({ pressed }) => ({
                        width: 32,
                        height: 32,
                        borderWidth: 1,
                        borderColor: "#2c2c2c",
                        borderRadius: 8,
                        backgroundColor: "#fff",
                        alignItems: "center",
                        justifyContent: "center",
                        opacity: pressed ? 0.75 : 1,
                      })}
                    >
                      <Copy style={{ fontSize: 22, lineHeight: 24 }}>×</Copy>
                    </Pressable>
                  </Box>
                </Row>
              ))}
            </Box>
          </ScrollView>
          <Btn onPress={() => nav("Generate vouchers")}>
            Generate vouchers for a cafe
          </Btn>
        </>
      ) : section === "Accounts" ? (
        <>
          <Field
            label="Search accounts"
            value={search}
            onChange={setSearch}
            placeholder="Email, account name or cafe name"
          />
          <Btn
            onPress={() =>
              setEditor({
                email: "",
                name: "",
                phone: "",
                role: "customer",
                disabled: false,
              })
            }
          >
            Add account
          </Btn>
          <ScrollView horizontal contentContainerStyle={{ flexGrow: 1 }}>
            <Box
              role="table"
              aria-label="Accounts"
              style={{ flex: 1, minWidth: 600, gap: 0 }}
            >
              <Row
                role="row"
                style={{
                  padding: 16,
                  borderBottomWidth: 1,
                  borderColor: "#b3b3b3",
                }}
              >
                <Copy
                  role="columnheader"
                  style={{ flex: 1, minWidth: 240, fontWeight: "700" }}
                >
                  Email address
                </Copy>
                <Copy
                  role="columnheader"
                  style={{ width: 120, fontWeight: "700" }}
                >
                  Type
                </Copy>
                <Copy
                  role="columnheader"
                  style={{ width: 180, fontWeight: "700" }}
                >
                  Cafe name
                </Copy>
                <Copy
                  role="columnheader"
                  style={{ width: 100, fontWeight: "700" }}
                >
                  Tier
                </Copy>
              </Row>
              {!accounts.length && (
                <Empty>
                  {search.trim() ? "No matching accounts." : "No accounts yet."}
                </Empty>
              )}
              {accounts.map((u) => (
                <Row
                  key={u.id}
                  role="row"
                  style={{
                    padding: 16,
                    borderBottomWidth: 1,
                    borderColor: "#d9d9d9",
                  }}
                >
                  <Box role="cell" style={{ flex: 1, minWidth: 240, gap: 4 }}>
                    <Link onPress={() => setEditor(u)}>{u.email}</Link>
                    {u.disabled && <Small>Disabled</Small>}
                  </Box>
                  <Box role="cell" style={{ width: 120, gap: 4 }}>
                    <Copy>
                      {(isAdminAccount(u) &&
                        !canChangeProtectedAccountType(u)) ||
                      u.role === "admin"
                        ? "Admin"
                        : u.role === "owner"
                          ? "Cafe Owner"
                          : u.role === "customer"
                            ? "Customer"
                            : "Unassigned"}
                    </Copy>
                    {canChangeProtectedAccountType(u) &&
                      isAdminAccount(u) &&
                      u.role !== "admin" && <Small>Admin access</Small>}
                  </Box>
                  <Copy role="cell" style={{ width: 180 }}>
                    {data.stores.find((store) => store.id === u.storeId)
                      ?.name || "—"}
                  </Copy>
                  <Copy role="cell" style={{ width: 100 }}>
                    {u.role === "admin"
                      ? "—"
                      : TIER_LABELS[
                          normalizeTier(
                            u.tier ??
                              data.stores.find(
                                (store) => store.id === u.storeId,
                              )?.tier,
                          )
                        ]}
                  </Copy>
                </Row>
              ))}
            </Box>
          </ScrollView>
        </>
      ) : section === "Import cafes" ? (
        <>
          <Copy>Import cafes from CSV or JSON</Copy>
          <Small>
            Required fields: name, ownerEmail. Optional: ownerName, address.
            Existing cafes are updated by owner email.
          </Small>
          <Btn
            outline
            onPress={() =>
              void run(async () => {
                const file = await chooseFile(
                  ".csv,.json,text/csv,application/json",
                );
                if (file) {
                  if (!file.text)
                    throw new Error("The file is empty or larger than 700 KB.");
                  setImportText(file.text);
                }
              })
            }
          >
            Choose file
          </Btn>
          <Field
            label="CSV or JSON data"
            value={importText}
            onChange={setImportText}
            multiline
            numberOfLines={8}
            placeholder={
              "name,ownerEmail,ownerName,address\nGordon,owner@example.com,Anne,123 Bourke Street"
            }
          />
          <Btn
            onPress={() =>
              void run(async () => {
                const cafes = parseCafeImport(importText);
                await api("/admin", { action: "import", cafes });
                await refresh();
                setImportText("");
              }, "Cafes imported successfully.")
            }
          >
            Import cafes
          </Btn>
        </>
      ) : section === "Tier management" ? (
        <TierManagement />
      ) : section === "Subscriptions" ? (
        <>
          <Btn outline onPress={() => nav("Tier management")}>
            Manage tier prices and features
          </Btn>
          <Small>
            Subscription status is managed manually here. Automated recurring
            billing is not configured.
          </Small>
          {data.stores.map((s) => (
            <Row key={s.id}>
              <Copy style={{ flex: 1 }}>{s.name}</Copy>
              <Copy>
                {TIER_LABELS[normalizeTier(s.tier)]} ·{" "}
                {money(
                  tierPlans(data.tierPlans)[normalizeTier(s.tier)].monthlyPrice,
                )}{" "}
                / month
              </Copy>
            </Row>
          ))}
        </>
      ) : section === "App logo" ? (
        <>
          <Copy style={{ fontWeight: "700" }}>Default app logo</Copy>
          <Small>
            Shown above page headings for customers and admins. Owners can use
            their cafe logo.
          </Small>
          {!!defaultLogo && (
            <AppLogo
              uri={defaultLogo}
              label="Default app logo preview"
              maxWidth={280}
            />
          )}
          <Btn
            outline
            onPress={() =>
              void run(async () => {
                const file = await chooseFile(
                  "image/png,image/jpeg,image/webp",
                );
                if (!file) return;
                if (
                  !file.data ||
                  file.data.length >= 180000 ||
                  !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(
                    file.data,
                  )
                )
                  throw new Error(
                    "Choose a PNG, JPEG or WebP image smaller than 130 KB.",
                  );
                setDefaultLogo(file.data);
              })
            }
          >
            Upload default logo
          </Btn>
          {!!defaultLogo && defaultLogo !== APP_LOGO && (
            <Link onPress={() => setDefaultLogo(APP_LOGO)}>
              Use My Local Cafe logo
            </Link>
          )}
          <Btn
            onPress={() =>
              void execute(
                { action: "branding", logo: defaultLogo },
                "App logo saved.",
              )
            }
          >
            Save logo
          </Btn>
        </>
      ) : section === "Feedback" ? (
        <AdminFeedback />
      ) : section === "Announcements" ? (
        <>
          <Field
            label="Announcement"
            value={announcement}
            onChange={setAnnouncement}
            multiline
            numberOfLines={5}
            maxLength={1000}
          />
          <Btn
            onPress={() =>
              void execute(
                { action: "announcement", message: announcement },
                "Announcement queued for users who enabled announcements.",
              )
            }
          >
            Send push announcement
          </Btn>
        </>
      ) : section === "App builds" ? (
        <>
          <Small>
            Configurations are generated for separate branded builds. Export a
            configuration and follow the README to build and deploy it with
            unique signing identities.
          </Small>
          {data.builds?.map((b) => (
            <Box key={b.id}>
              <Copy>{b.name}</Copy>
              <Small>{new Date(b.createdAt).toLocaleString()}</Small>
              <Btn
                outline
                onPress={() =>
                  void run(async () => {
                    const config = await api(`/admin/build/${b.id}`);
                    await exportJSON(config, `cafe-${b.id.slice(0, 8)}.json`);
                  })
                }
              >
                Export app configuration
              </Btn>
            </Box>
          ))}
        </>
      ) : section === "Reports" ? (
        <ManagementReports />
      ) : section === "AWS" ? (
        <AwsManagement />
      ) : (
        <AdminErrorLogs />
      )}
      {cafeEditor && (
        <CafeSettings
          key={cafeEditor.id}
          store={cafeEditor}
          onClose={() => setCafeEditor(null)}
          onIntegration={(draft) => {
            setCafeEditor(null);
            setIntegrationCafe(draft);
          }}
        />
      )}
      <Dialog
        visible={!!deleteCafe}
        title="Delete cafe?"
        onClose={() => setDeleteCafe(null)}
      >
        <Copy>
          Delete {deleteCafe?.name} and its menu, templates, vouchers, orders,
          checkout history and app configurations? The owner account will be
          kept. This cannot be undone.
        </Copy>
        <Row>
          <Btn outline style={{ flex: 1 }} onPress={() => setDeleteCafe(null)}>
            Cancel
          </Btn>
          <Btn
            style={{ flex: 1 }}
            onPress={() =>
              void run(async () => {
                await api("/admin", {
                  action: "delete-cafe",
                  storeId: deleteCafe?.id,
                });
                setDeleteCafe(null);
                await refresh();
              }, "Cafe deleted.")
            }
          >
            Delete cafe
          </Btn>
        </Row>
      </Dialog>
      <Dialog
        visible={!!editor && !deleteUser && !resetUser}
        title={editor?.id ? "Account details" : "Add account"}
        onClose={() => setEditor(null)}
      >
        <ScrollView
          style={{ flexShrink: 1 }}
          contentContainerStyle={{ gap: 20 }}
          keyboardShouldPersistTaps="handled"
        >
          <Field
            label="Email address"
            value={editor?.email ?? ""}
            onChange={(email) => setEditor({ ...editor, email })}
            autoCapitalize="none"
            keyboardType="email-address"
            maxLength={254}
          />
          <Field
            label="Name"
            value={editor?.name ?? ""}
            onChange={(name) => setEditor({ ...editor, name })}
          />
          <Field
            label="Mobile number"
            value={editor?.phone ?? ""}
            onChange={(phone) => setEditor({ ...editor, phone })}
            keyboardType="phone-pad"
          />
          {(editor?.role !== "admin" ||
            canChangeProtectedAccountType({ email: editor?.email ?? "" })) && (
            <Select
              label="Role"
              value={editor?.role ?? "customer"}
              onChange={(role) =>
                setEditor({
                  ...editor,
                  role: role as User["role"],
                  cardPaymentsDisabled:
                    role === "customer" ? editor?.cardPaymentsDisabled : false,
                })
              }
              options={[
                ...(data.users?.find((account) => account.id === editor?.id)
                  ?.role === "admin"
                  ? ["admin"]
                  : []),
                "owner",
                "customer",
              ].map((r) => ({
                value: r,
                label: r,
              }))}
            />
          )}
          {canChangeProtectedAccountType({ email: editor?.email ?? "" }) && (
            <Small>
              This account can use Customer or Cafe Owner and keeps Admin
              access. Changing account type keeps its cafe available for
              switching back to Owner.
            </Small>
          )}
          {editor?.role !== "admin" && (
            <Select
              label="Account tier"
              value={normalizeTier(
                editor?.tier ??
                  data.stores.find((store) => store.id === editor?.storeId)
                    ?.tier,
              )}
              onChange={(tier) =>
                setEditor({ ...editor, tier: tier as User["tier"] })
              }
              options={TIER_IDS.map((id) => ({
                value: id,
                label: TIER_LABELS[id],
              }))}
            />
          )}
          {editor?.role === "owner" && (
            <Select
              label="Cafe store"
              value={editor.storeId ?? ""}
              onChange={(storeId) => setEditor({ ...editor, storeId })}
              options={[
                {
                  value: "",
                  label:
                    data.users?.find((account) => account.id === editor.id)
                      ?.role === "owner"
                      ? "Select a cafe"
                      : "Create a new cafe",
                },
                ...data.stores.map((store) => ({
                  value: store.id,
                  label: `${store.name}${store.address ? ` · ${store.address}` : ""}`,
                })),
              ]}
            />
          )}
          {editor?.role === "owner" &&
            editor.storeId &&
            data.stores.some(
              (store) =>
                store.id === editor.storeId &&
                store.id !==
                  data.users?.find((account) => account.id === editor.id)
                    ?.storeId,
            ) && (
              <Small>
                Saving transfers this cafe to this account. Its previous owner
                loses access to this cafe.
              </Small>
            )}
          {(editor?.role ?? "customer") === "customer" && (
            <Check
              checked={!!editor?.cardPaymentsDisabled}
              label="Disable Card / Apple Pay / Google Pay"
              onPress={() =>
                setEditor({
                  ...editor,
                  cardPaymentsDisabled: !editor?.cardPaymentsDisabled,
                })
              }
            />
          )}
          <Check
            checked={!!editor?.disabled}
            label="Disable account"
            onPress={() =>
              setEditor({ ...editor, disabled: !editor?.disabled })
            }
          />
          <Btn
            onPress={() =>
              void run(async () => {
                await api("/admin", {
                  ...editor,
                  role: editor?.role === "admin" ? undefined : editor?.role,
                  storeId:
                    editor?.role === "owner" ? editor.storeId : undefined,
                  action: "user",
                });
                setEditor(null);
                await refresh();
              }, "Account saved.")
            }
          >
            Save
          </Btn>
          {editingAccount && (
            <Btn outline onPress={() => setResetUser(editingAccount)}>
              Reset password
            </Btn>
          )}
          {editingAccount?.emailVerificationRequired && (
            <Small>
              Email verification is pending. Resetting this password also sends
              a new verification link.
            </Small>
          )}
          {editingAccount && (
            <Btn
              outline
              disabled={
                editingAccount.role === "admin" ||
                isAdminAccount(editingAccount)
              }
              label={`Delete account ${editingAccount.email}`}
              onPress={() => setDeleteUser(editingAccount)}
            >
              Delete
            </Btn>
          )}
        </ScrollView>
      </Dialog>
      <Dialog
        visible={!!resetUser}
        title="Reset account password?"
        onClose={() => setResetUser(null)}
      >
        <Copy>
          Send a new temporary password to {resetUser?.email}? The current
          password and existing sign-in sessions will stop working.
        </Copy>
        <Btn
          onPress={() =>
            void run(async () => {
              if (!resetUser) return;
              await api("/admin/accounts/reset-password", { id: resetUser.id });
              setResetUser(null);
              await refresh();
            }, "A new temporary password has been emailed to the account.")
          }
        >
          Reset and email password
        </Btn>
        <Btn outline onPress={() => setResetUser(null)}>
          Cancel
        </Btn>
      </Dialog>
      <Dialog
        visible={!!deleteUser}
        title="Delete account?"
        onClose={() => setDeleteUser(null)}
      >
        <Copy>
          Delete {deleteUser?.email}? Owned cafe data will also be deleted.
        </Copy>
        <Row>
          <Btn outline style={{ flex: 1 }} onPress={() => setDeleteUser(null)}>
            Cancel
          </Btn>
          <Btn
            style={{ flex: 1 }}
            onPress={() =>
              void run(async () => {
                await api("/admin", {
                  action: "delete-user",
                  id: deleteUser?.id,
                });
                setEditor(null);
                setDeleteUser(null);
                await refresh();
              }, "Account deleted.")
            }
          >
            Delete
          </Btn>
        </Row>
      </Dialog>
    </Section>
  );
}
