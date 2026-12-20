import React, { useEffect, useState } from "react";
import { Pressable } from "react-native";
import { useApp } from "./context";
import { api } from "./api";
import type { Feedback } from "./types";
import { Box, Row, Copy, Small, Empty, Btn, Dialog } from "./ui";
import TrashIcon from "./TrashIcon";

const PAGE_SIZE = 5;

export default function FeedbackInbox({
  heading,
  entries: filteredEntries,
  emptyMessage = "No feedback yet.",
}: {
  heading?: string;
  entries?: Feedback[];
  emptyMessage?: string;
}) {
  const { data, run, refresh } = useApp();
  const [page, setPage] = useState(1);
  const [deleting, setDeleting] = useState<Feedback | null>(null);
  const entries = [...(filteredEntries ?? data.feedback ?? [])].sort(
    (a, b) => b.createdAt - a.createdAt,
  );
  const pages = Math.max(1, Math.ceil(entries.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages);
  const offset = (currentPage - 1) * PAGE_SIZE;
  useEffect(() => setPage((current) => Math.min(current, pages)), [pages]);
  if (data.user?.role !== "owner" && data.user?.role !== "admin") return null;
  return (
    <Box style={{ gap: 20 }}>
      {!!heading && (
        <Copy
          accessibilityRole="header"
          style={{ fontSize: 20, fontWeight: "600" }}
        >
          {heading}
        </Copy>
      )}
      {!entries.length && <Empty>{emptyMessage}</Empty>}
      {entries.slice(offset, offset + PAGE_SIZE).map((feedback) => (
        <Box
          key={feedback.id}
          style={{
            paddingBottom: 20,
            borderBottomWidth: 1,
            borderColor: "#d9d9d9",
          }}
        >
          <Row>
            <Copy style={{ flex: 1, fontWeight: "600" }}>
              {feedback.subject} · {feedback.rating}/5
            </Copy>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Delete feedback: ${feedback.subject}`}
              onPress={() => setDeleting(feedback)}
              style={{
                width: 44,
                height: 44,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <TrashIcon />
            </Pressable>
          </Row>
          <Copy>{feedback.message}</Copy>
          <Small>
            {feedback.storeName ? `${feedback.storeName} · ` : ""}
            {feedback.senderRole
              ? `${feedback.senderRole === "owner" ? "Owner" : "Customer"} · `
              : ""}
            {feedback.email} ·{" "}
            {new Date(feedback.createdAt).toLocaleString("en-AU")}
          </Small>
        </Box>
      ))}
      {!!entries.length && (
        <Box style={{ gap: 8 }}>
          <Small style={{ textAlign: "center" }}>
            Showing {offset + 1}–{Math.min(offset + PAGE_SIZE, entries.length)}{" "}
            of {entries.length}
          </Small>
          <Row style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
            <Btn
              small
              outline
              disabled={currentPage === 1}
              onPress={() => setPage(currentPage - 1)}
            >
              Previous
            </Btn>
            <Small accessibilityLiveRegion="polite">
              Page {currentPage} of {pages}
            </Small>
            <Btn
              small
              outline
              disabled={currentPage === pages}
              onPress={() => setPage(currentPage + 1)}
            >
              Next
            </Btn>
          </Row>
        </Box>
      )}
      <Dialog
        visible={!!deleting}
        title="Delete feedback?"
        onClose={() => setDeleting(null)}
      >
        <Copy>Remove this message from your feedback inbox?</Copy>
        <Btn
          onPress={() =>
            void run(async () => {
              if (!deleting) return;
              await api("/feedback/delete", { id: deleting.id });
              setDeleting(null);
              await refresh();
            })
          }
        >
          Delete feedback
        </Btn>
        <Btn outline onPress={() => setDeleting(null)}>
          Cancel
        </Btn>
      </Dialog>
    </Box>
  );
}
