import React, { useState } from "react";
import { View, Pressable, ScrollView, Image } from "react-native";
import {
  Box,
  Row,
  Copy,
  Small,
  Section,
  Btn,
  Field,
  Select,
  Check,
  Circle,
  Dialog,
  Line,
} from "./ui";
import { useApp } from "./context";
import { api } from "./api";
import { money, type MenuItem, type MenuGroup } from "./types";
import { prebuiltMenuCategories } from "./prebuilt-menu-categories";
import { chooseFile } from "./platform";
import { cafePlan, MENU_IMAGE_UPLOAD_BYTES } from "./tiers";
import { useCafeMenu } from "./useCafeMenu";
const uid = () => Math.random().toString(36).slice(2, 14);
export default function MenuBuilder() {
  const { data } = useApp();
  const menu = useCafeMenu(data.user?.storeId ?? "");
  if (menu.loading)
    return (
      <Section>
        <Small>Loading menu…</Small>
      </Section>
    );
  if (menu.error)
    return (
      <Section>
        <Copy>{menu.error}</Copy>
        <Btn onPress={menu.retry}>Try again</Btn>
      </Section>
    );
  return <MenuBuilderForm />;
}
function MenuBuilderForm() {
  const { data, run, refresh, scrollToTop } = useApp();
  const [mode, setMode] = useState("templates"),
    [category, setCategory] = useState(""),
    [sub, setSub] = useState(""),
    [editing, setEditing] = useState<MenuItem | null>(null),
    [remove, setRemove] = useState<{
      category?: string;
      id?: string;
      name: string;
    } | null>(null);
  const [groups, setGroups] = useState<MenuGroup[]>([
    { id: uid(), name: "", variations: [{ id: uid(), name: "", amount: 0 }] },
  ]);
  const [amountInputs, setAmountInputs] = useState<Record<string, string>>({});
  const [image, setImage] = useState("");
  const [imageDetails, setImageDetails] = useState("");
  const [templateGroupIds, setTemplateGroupIds] = useState<string[]>([]);
  const [addGroupStep, setAddGroupStep] = useState<
    "choose" | "template" | null
  >(null);
  const [groupTemplateIds, setGroupTemplateIds] = useState<string[]>([]);
  const [renamingTemplate, setRenamingTemplate] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [deletingTemplateId, setDeletingTemplateId] = useState<string | null>(
    null,
  );
  const menu = data.menu.filter((m) => m.storeId === data.user?.storeId);
  const categories = [...new Set(menu.map((m) => m.category))];
  const store = data.stores.find((row) => row.id === data.user?.storeId);
  const plan = cafePlan(store, data.tierPlans);
  const itemLimit = !editing && menu.length >= plan.menuItems;
  const categoryLimit =
    !editing &&
    !categories.includes(category.trim()) &&
    categories.length >= plan.categories;
  const variationLimit = groups.some(
    (group) =>
      group.variations.length >
      Math.max(
        plan.variations,
        editing?.groups.find((row) => row.id === group.id)?.variations.length ??
          0,
      ),
  );
  const itemGroupsVisible = editing !== null || sub.trim().length > 0;
  const groupTemplates = data.templates.flatMap((item) =>
    item.groups.map((group) => ({
      id: `${item.id}:${group.id}`,
      templateId: item.id,
      label: group.name,
      group,
    })),
  );
  const selectedGroupTemplates = groupTemplates.filter((item) =>
    groupTemplateIds.includes(item.id),
  );
  const remainingGroupSlots = 10 - groups.length;
  const currency = data.stores.find(
    (store) => store.id === data.user?.storeId,
  )?.currency;
  function addGroups(sources: MenuGroup[] = []) {
    // Each copy needs its own IDs so its variations and amounts can be edited independently.
    const additions: MenuGroup[] = sources.length
      ? sources.map((source) => ({
          ...source,
          id: uid(),
          variations: source.variations.map((variation) => ({
            ...variation,
            id: uid(),
          })),
        }))
      : [
          {
            id: uid(),
            name: "",
            variations: [{ id: uid(), name: "", amount: 0 }],
          },
        ];
    if (groups.length + additions.length > 10) return;
    setGroups((current) =>
      current.length + additions.length <= 10
        ? [...current, ...additions]
        : current,
    );
    setAddGroupStep(null);
    setGroupTemplateIds([]);
    setRenamingTemplate(null);
    setDeletingTemplateId(null);
  }
  function edit(item: MenuItem) {
    setEditing(item);
    setCategory(item.category);
    setSub(item.subcategory);
    setGroups(JSON.parse(JSON.stringify(item.groups)));
    setImage(item.image ?? "");
    setImageDetails("");
    setAmountInputs({});
    setTemplateGroupIds([]);
    setMode("builder");
    requestAnimationFrame(scrollToTop);
  }
  function groupChange(i: number, update: Partial<MenuGroup>) {
    setGroups(groups.map((g, j) => (j === i ? { ...g, ...update } : g)));
  }
  async function save() {
    await run(
      async () => {
        if (
          groups.some((group) =>
            group.variations.some((variation) => {
              const amount =
                amountInputs[variation.id] ?? String(variation.amount / 100);
              return !/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(amount);
            }),
          )
        ) {
          throw new Error(
            "Enter a valid variation amount with up to 2 decimal places.",
          );
        }
        await api("/menu", {
          id: editing?.id,
          category,
          subcategory: sub,
          groups,
          ...(plan.menuImages ? { image } : {}),
          templateGroupIds: templateGroupIds.filter((id) =>
            groups.some((group) => group.id === id),
          ),
        });
        await refresh();
        setEditing(null);
        setImage("");
        setImageDetails("");
        setSub("");
        setAmountInputs({});
        setTemplateGroupIds([]);
        setGroups([
          {
            id: uid(),
            name: "",
            variations: [{ id: uid(), name: "", amount: 0 }],
          },
        ]);
      },
      editing ? "Menu updated." : "Menu added.",
    );
  }
  return (
    <Box style={{ gap: 0 }}>
      <Section style={{ minHeight: 100, justifyContent: "center" }}>
        <Row>
          <Copy style={{ flex: 1 }}>Generate using</Copy>
          <View style={{ flex: 1.6 }}>
            <Select
              label={undefined}
              value={mode}
              onChange={(v) => {
                setMode(v);
                setEditing(null);
                setImage("");
                setImageDetails("");
              }}
              options={[
                { value: "templates", label: "Pre-built templates" },
                { value: "builder", label: "Menu Builder" },
              ]}
            />
          </View>
        </Row>
      </Section>
      <Line />
      {mode === "templates" ? (
        <Section style={{ gap: 0, paddingTop: 0, paddingBottom: 30 }}>
          {prebuiltMenuCategories.map((name) => (
            <Row
              key={name}
              style={{
                minHeight: 74,
                borderBottomWidth: 1,
                borderColor: "#d9d9d9",
                paddingLeft: 15,
              }}
            >
              <Copy style={{ fontWeight: "600", flex: 1 }}>
                All {name} {categories.includes(name) && <Small>(Added)</Small>}
              </Copy>
              <Circle
                kind="plus"
                label={`Add all ${name}`}
                onPress={() =>
                  void run(async () => {
                    await api("/menu/template", { name });
                    await refresh();
                  }, `${name} menu added.`)
                }
              />
            </Row>
          ))}
        </Section>
      ) : (
        <Section>
          {editing ? (
            <Copy>
              Update: {category} &gt;{" "}
              <Copy style={{ fontWeight: "700" }}>{sub}</Copy>
            </Copy>
          ) : (
            <>
              <Field
                label="Category"
                placeholder="New category"
                value={category}
                onChange={setCategory}
              />
              {categories.length > 0 && (
                <Select
                  label="Use existing category"
                  value={category}
                  onChange={setCategory}
                  options={categories.map((c) => ({ value: c, label: c }))}
                />
              )}
              <Field
                label="Sub category"
                placeholder="New sub category"
                value={sub}
                onChange={setSub}
              />
              {menu.some((m) => m.category === category) && (
                <Select
                  label="Edit an existing sub category"
                  value=""
                  onChange={(id) => {
                    const item = menu.find((m) => m.id === id);
                    if (item) edit(item);
                  }}
                  options={menu
                    .filter((m) => m.category === category)
                    .map((m) => ({ value: m.id, label: m.subcategory }))}
                />
              )}
              {itemGroupsVisible && data.templates.length > 0 && (
                <Select
                  label="Use an item template"
                  value=""
                  onChange={(id) => {
                    const t = data.templates.find((x) => x.id === id);
                    if (t) {
                      setGroups(JSON.parse(JSON.stringify(t.groups)));
                      setAmountInputs({});
                      setTemplateGroupIds([]);
                    }
                  }}
                  options={data.templates.map((t) => ({
                    value: t.id,
                    label: `${t.subcategory} · ${t.groups.map((g) => g.name).join(", ")}`,
                  }))}
                />
              )}
            </>
          )}
          {editing && (
            <Btn
              outline
              onPress={() => {
                setEditing(null);
                setImage("");
                setImageDetails("");
                setSub("");
                setAmountInputs({});
                setTemplateGroupIds([]);
                setGroups([
                  {
                    id: uid(),
                    name: "",
                    variations: [{ id: uid(), name: "", amount: 0 }],
                  },
                ]);
              }}
            >
              Create a new sub category
            </Btn>
          )}
          {itemGroupsVisible && (
            <>
              {plan.menuImages && (
                <Box>
                  <Copy style={{ fontWeight: "600" }}>Menu image</Copy>
                  <Small>
                    PNG, JPEG or WebP, up to 8 MB to upload. Images are
                    automatically converted and stored at a maximum of 1 MB.
                  </Small>
                  {!!image && (
                    <Image
                      source={{ uri: image }}
                      accessibilityLabel="Menu image preview"
                      style={{ width: 200, height: 140, borderRadius: 8 }}
                      resizeMode="cover"
                    />
                  )}
                  {!!imageDetails && <Small>{imageDetails}</Small>}
                  <Btn
                    outline
                    onPress={() =>
                      void run(async () => {
                        const file = await chooseFile(
                          "image/png,image/jpeg,image/webp",
                          MENU_IMAGE_UPLOAD_BYTES,
                        );
                        if (!file) return;
                        if (!file.data)
                          throw new Error(
                            "Choose a PNG, JPEG or WebP image no larger than 8 MB.",
                          );
                        const prepared = await api<{
                          image: string;
                          bytes: number;
                        }>("/menu/image/prepare", { image: file.data });
                        setImage(prepared.image);
                        setImageDetails(
                          `${(prepared.bytes / 1024).toFixed(1)} KB · Saved when you ${editing ? "update" : "add"} the menu item.`,
                        );
                      })
                    }
                  >
                    Upload menu image
                  </Btn>
                  {!!image && (
                    <Btn
                      small
                      outline
                      onPress={() => {
                        setImage("");
                        setImageDetails("");
                      }}
                    >
                      Remove menu image
                    </Btn>
                  )}
                  {editing && (
                    <Btn
                      disabled={itemLimit || categoryLimit || variationLimit}
                      style={{ width: 120, alignSelf: "flex-end" }}
                      onPress={() => void save()}
                    >
                      Update
                    </Btn>
                  )}
                </Box>
              )}
              {groups.map((g, i) => (
                <Box
                  key={g.id}
                  style={{
                    backgroundColor: "#d9d9d9",
                    borderRadius: 10,
                    padding: 20,
                    gap: 24,
                  }}
                >
                  <Box style={{ gap: 8 }}>
                    <Row style={{ minHeight: 44 }}>
                      <Copy style={{ flex: 1 }}>Item</Copy>
                      {groups.length > 1 && (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Remove item group ${g.name || i + 1}`}
                          onPress={() =>
                            setGroups((current) =>
                              current.length > 1
                                ? current.filter((group) => group.id !== g.id)
                                : current,
                            )
                          }
                          style={({ pressed }) => ({
                            width: 44,
                            height: 44,
                            alignItems: "center",
                            justifyContent: "center",
                            opacity: pressed ? 0.6 : 1,
                          })}
                        >
                          <Copy style={{ fontSize: 28, lineHeight: 32 }}>
                            ×
                          </Copy>
                        </Pressable>
                      )}
                    </Row>
                    <Field
                      accessibilityLabel="Item"
                      placeholder="Example: Size, Milk Type, Strength"
                      value={g.name}
                      onChange={(name) => groupChange(i, { name })}
                    />
                  </Box>
                  <Copy>
                    Variation <Small>Example: Reg, Large, X Large</Small>
                  </Copy>
                  <Row>
                    <View style={{ flex: 2 }} />
                    <Small style={{ flex: 1 }}>AMOUNT</Small>
                    <View style={{ width: 48 }} />
                  </Row>
                  {g.variations.map((v, j) => (
                    <Row key={v.id} style={{ gap: 8 }}>
                      <Field
                        style={{ flex: 2 }}
                        value={v.name}
                        onChange={(name) =>
                          groupChange(i, {
                            variations: g.variations.map((x, k) =>
                              k === j ? { ...x, name } : x,
                            ),
                          })
                        }
                        placeholder="Variation name"
                        label={undefined}
                        accessibilityLabel={`Variation ${j + 1} name`}
                      />
                      <Field
                        style={{ flex: 1, minWidth: 64 }}
                        value={amountInputs[v.id] ?? String(v.amount / 100)}
                        keyboardType="decimal-pad"
                        onChange={(amount) => {
                          if (!/^\d*(?:\.\d{0,2})?$/.test(amount)) return;
                          setAmountInputs((current) => ({
                            ...current,
                            [v.id]: amount,
                          }));
                          groupChange(i, {
                            variations: g.variations.map((x, k) =>
                              k === j
                                ? {
                                    ...x,
                                    amount: Math.round(
                                      Number(amount === "." ? "0" : amount) *
                                        100,
                                    ),
                                  }
                                : x,
                            ),
                          });
                        }}
                        accessibilityLabel={`Variation ${j + 1} amount`}
                      />
                      {j > 0 ? (
                        <Circle
                          kind="minus"
                          label={`Delete variation ${j + 1}`}
                          onPress={() =>
                            groupChange(i, {
                              variations: g.variations.filter(
                                (_, k) => k !== j,
                              ),
                            })
                          }
                        />
                      ) : (
                        <View style={{ width: 48 }} />
                      )}
                    </Row>
                  ))}
                  {g.variations.length < plan.variations && (
                    <Row style={{ justifyContent: "flex-end" }}>
                      <Small>
                        Add variation ({g.variations.length}/{plan.variations})
                      </Small>
                      <Circle
                        kind="plus"
                        label="Add variation"
                        onPress={() =>
                          groupChange(i, {
                            variations: [
                              ...g.variations,
                              { id: uid(), name: "", amount: 0 },
                            ],
                          })
                        }
                      />
                    </Row>
                  )}
                  <Box style={{ gap: 8 }}>
                    <Check
                      label="Allow multiple selections"
                      checked={g.allowMultiple === true}
                      onPress={() =>
                        groupChange(i, { allowMultiple: !g.allowMultiple })
                      }
                    />
                    <Small>
                      When enabled, customers can choose more than one variation
                      in this item group.
                    </Small>
                    <Check
                      checked={templateGroupIds.includes(g.id)}
                      onPress={() =>
                        setTemplateGroupIds((current) =>
                          current.includes(g.id)
                            ? current.filter((id) => id !== g.id)
                            : [...current, g.id],
                        )
                      }
                      label="Save as Item template"
                    />
                  </Box>
                </Box>
              ))}
              {groups.length < 10 && (
                <Btn
                  outline
                  onPress={() => {
                    setGroupTemplateIds([]);
                    setRenamingTemplate(null);
                    setDeletingTemplateId(null);
                    setAddGroupStep("choose");
                  }}
                >
                  Add item group
                </Btn>
              )}
              <Btn
                disabled={itemLimit || categoryLimit || variationLimit}
                style={{ width: 120, alignSelf: "flex-end" }}
                onPress={() => void save()}
              >
                {editing ? "Update" : "Add"}
              </Btn>
              {(itemLimit || categoryLimit || variationLimit) && (
                <Small>
                  This draft exceeds your tier limits. Reduce the items,
                  categories or variations, or ask Admin to update your tier.
                </Small>
              )}
              {editing && (
                <>
                  <Copy>Item preview</Copy>
                  <Box style={{ backgroundColor: "#e8e8e8", padding: 20 }}>
                    <Copy style={{ fontSize: 20 }}>{sub}</Copy>
                    {groups.map((g) => (
                      <Box key={g.id}>
                        <Copy>{g.name.toUpperCase()}</Copy>
                        <Row style={{ flexWrap: "wrap" }}>
                          {g.variations.map((v) => (
                            <View
                              key={v.id}
                              style={{
                                padding: 12,
                                backgroundColor: "white",
                                borderRadius: 4,
                              }}
                            >
                              <Copy>
                                {v.name} · {money(v.amount)}
                              </Copy>
                            </View>
                          ))}
                        </Row>
                      </Box>
                    ))}
                  </Box>
                </>
              )}
            </>
          )}
        </Section>
      )}
      <Line />
      <Section>
        <Copy style={{ fontSize: 20 }}>Categories preview</Copy>
        {!menu.length && (
          <Small>
            Create a category or add a pre-built menu to get started.
          </Small>
        )}
        {categories.map((c) => (
          <Box key={c} style={{ gap: 0 }}>
            <Row
              style={{
                backgroundColor: "#000",
                paddingLeft: 15,
                minHeight: 40,
              }}
            >
              <Copy style={{ color: "white", flex: 1 }}>{c}</Copy>
              <Circle
                kind="minus"
                label={`Delete category ${c}`}
                onPress={() => setRemove({ category: c, name: c })}
              />
            </Row>
            {menu
              .filter((m) => m.category === c)
              .map((m) => (
                <Row
                  key={m.id}
                  style={{ borderBottomWidth: 1, borderColor: "#d9d9d9" }}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Edit ${m.subcategory}`}
                    onPress={() => edit(m)}
                    style={{ flex: 1, padding: 15, gap: 4 }}
                  >
                    <Copy>{m.subcategory}</Copy>
                    <Copy>
                      {money(
                        m.groups.reduce(
                          (sum, g) =>
                            sum +
                            Math.min(...g.variations.map((v) => v.amount)),
                          0,
                        ),
                      )}
                      +
                    </Copy>
                  </Pressable>
                  <Circle
                    kind="minus"
                    label={`Delete ${m.subcategory}`}
                    onPress={() => setRemove({ id: m.id, name: m.subcategory })}
                  />
                </Row>
              ))}
          </Box>
        ))}
      </Section>
      <Dialog
        visible={addGroupStep !== null}
        title="Add item group"
        onClose={() => setAddGroupStep(null)}
      >
        {addGroupStep === "choose" ? (
          <>
            <Copy>
              Would you like to create a new item group or use existing item
              group templates?
            </Copy>
            <Btn onPress={() => addGroups()}>Create new item group</Btn>
            <Btn
              outline
              disabled={!groupTemplates.length}
              onPress={() => setAddGroupStep("template")}
            >
              Use item group templates
            </Btn>
            {!groupTemplates.length && (
              <Small>
                No item group templates yet. Save a menu item with “Save as Item
                template” to reuse its groups here.
              </Small>
            )}
          </>
        ) : (
          <>
            <ScrollView
              style={{ maxHeight: 300, flexShrink: 1 }}
              contentContainerStyle={{ gap: 12 }}
            >
              <Copy>
                Select the item groups to add. Each copy can be edited
                independently.
              </Copy>
              <Small>
                You can add {remainingGroupSlots} more item group
                {remainingGroupSlots === 1 ? "" : "s"}.
              </Small>
              {groupTemplates.map((item) => {
                const checked = groupTemplateIds.includes(item.id);
                return (
                  <Box
                    key={item.id}
                    style={{
                      padding: 12,
                      gap: 8,
                      borderWidth: 1,
                      borderColor: "#b3b3b3",
                      borderRadius: 8,
                    }}
                  >
                    <Row>
                      <View style={{ flex: 1 }}>
                        <Check
                          label={item.label}
                          checked={checked}
                          disabled={
                            !checked &&
                            groupTemplateIds.length >= remainingGroupSlots
                          }
                          onPress={() =>
                            setGroupTemplateIds((current) =>
                              current.includes(item.id)
                                ? current.filter((id) => id !== item.id)
                                : current.length < remainingGroupSlots
                                  ? [...current, item.id]
                                  : current,
                            )
                          }
                        />
                      </View>
                      <Row style={{ gap: 6 }}>
                        <Btn
                          compact
                          outline
                          label={`Rename ${item.label} template`}
                          onPress={() => {
                            setDeletingTemplateId(null);
                            setRenamingTemplate({
                              id: item.id,
                              name: item.label,
                            });
                          }}
                        >
                          Rename
                        </Btn>
                        <Btn
                          compact
                          outline
                          label={`Delete ${item.label} template`}
                          onPress={() => {
                            setRenamingTemplate(null);
                            setDeletingTemplateId(item.id);
                          }}
                        >
                          Delete
                        </Btn>
                      </Row>
                    </Row>
                    {deletingTemplateId === item.id && (
                      <Box style={{ gap: 8 }}>
                        <Small>
                          Delete this saved group template? Existing menu items
                          will stay unchanged.
                        </Small>
                        <Row>
                          <Btn
                            compact
                            outline
                            onPress={() => setDeletingTemplateId(null)}
                          >
                            Cancel
                          </Btn>
                          <Btn
                            compact
                            label={`Confirm delete ${item.label} template`}
                            onPress={() =>
                              void run(async () => {
                                await api("/menu/group-template/delete", {
                                  templateId: item.templateId,
                                  groupId: item.group.id,
                                });
                                setGroupTemplateIds((current) =>
                                  current.filter((id) => id !== item.id),
                                );
                                setDeletingTemplateId(null);
                                await refresh();
                              })
                            }
                          >
                            Delete template
                          </Btn>
                        </Row>
                      </Box>
                    )}
                    {renamingTemplate?.id === item.id && (
                      <Box style={{ gap: 8 }}>
                        <Field
                          label="Template name"
                          value={renamingTemplate.name}
                          maxLength={80}
                          onChange={(name) =>
                            setRenamingTemplate({ id: item.id, name })
                          }
                        />
                        <Row>
                          <Btn
                            small
                            disabled={!renamingTemplate.name.trim()}
                            onPress={() =>
                              void run(async () => {
                                await api("/menu/group-template/rename", {
                                  templateId: item.templateId,
                                  groupId: item.group.id,
                                  name: renamingTemplate.name,
                                });
                                await refresh();
                                setRenamingTemplate(null);
                              })
                            }
                          >
                            Save name
                          </Btn>
                          <Btn
                            small
                            outline
                            onPress={() => setRenamingTemplate(null)}
                          >
                            Cancel
                          </Btn>
                        </Row>
                      </Box>
                    )}
                    {item.group.allowMultiple && (
                      <Small>Multiple selections allowed</Small>
                    )}
                    {checked &&
                      item.group.variations.map((variation) => (
                        <Row key={variation.id}>
                          <Copy style={{ flex: 1 }}>{variation.name}</Copy>
                          <Copy>{money(variation.amount, currency)}</Copy>
                        </Row>
                      ))}
                  </Box>
                );
              })}
            </ScrollView>
            <Btn
              disabled={
                !selectedGroupTemplates.length ||
                selectedGroupTemplates.length > remainingGroupSlots ||
                renamingTemplate !== null ||
                deletingTemplateId !== null
              }
              onPress={() => {
                if (selectedGroupTemplates.length)
                  addGroups(selectedGroupTemplates.map((item) => item.group));
              }}
            >
              Add selected groups ({selectedGroupTemplates.length})
            </Btn>
            <Btn outline onPress={() => setAddGroupStep("choose")}>
              Back
            </Btn>
          </>
        )}
      </Dialog>
      <Dialog
        visible={!!remove}
        title="Delete menu"
        onClose={() => setRemove(null)}
      >
        <Copy>
          Deleting the {remove?.category ? "category" : "Sub category"}{" "}
          {remove?.name} will also delete all the{" "}
          {remove?.category ? "Sub categorys" : "items and variations"}{" "}
          associated with it.
        </Copy>
        <Row>
          <Btn style={{ flex: 1 }} outline onPress={() => setRemove(null)}>
            Cancel
          </Btn>
          <Btn
            style={{ flex: 1 }}
            onPress={() =>
              void run(async () => {
                await api("/menu/delete", remove);
                setRemove(null);
                await refresh();
              }, "Menu deleted.")
            }
          >
            Delete
          </Btn>
        </Row>
      </Dialog>
    </Box>
  );
}
