export const apiBase = process.env.APP_BASE_PATH ?? "";
export const appIsVisible = () => document.visibilityState !== "hidden";
export const loadToken = async () => null;
export const saveToken = async (_token: string | null) => {};
export const nativeHeaders = {};
export const enablePush = async () => {
  throw new Error("Push alerts are available in the iOS and Android app.");
};
export const checkUpdate = async () => {
  throw new Error("The website updates automatically.");
};
export const openLink = async (url: string) => {
  window.location.assign(url);
};
export const externalLink = async (url: string) => {
  window.open(url, "_blank", "noopener,noreferrer");
};
export async function chooseBannerFile(): Promise<{
  name: string;
  data: string;
} | null> {
  const { BANNER_UPLOAD_BYTES, BANNER_FILE_TYPES } =
    await import("./cafe-banner");
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = BANNER_FILE_TYPES;
    input.oncancel = () => resolve(null);
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      const extension = file.name.split(".").pop()?.toLowerCase();
      const mime = (
        {
          webp: "webp",
          jpeg: "jpeg",
          jpg: "jpeg",
          heic: "heic",
          png: "png",
        } as Record<string, string>
      )[extension ?? ""];
      if (!mime)
        return reject(
          new Error("Choose a WebP, JPEG, JPG, HEIC or PNG image."),
        );
      if (file.size > BANNER_UPLOAD_BYTES)
        return reject(new Error("Choose a banner smaller than 4 MB."));
      const reader = new FileReader();
      reader.onerror = () =>
        reject(new Error("This banner file could not be read."));
      reader.onload = () =>
        resolve({
          name: file.name,
          data: `data:image/${mime};base64,${String(reader.result).split(",")[1]}`,
        });
      reader.readAsDataURL(file);
    };
    input.click();
  });
}
export async function chooseFile(
  accept: string,
  maxBytes = 700000,
): Promise<{ name: string; text: string; data: string } | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.oncancel = () => resolve(null);
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) {
        resolve(null);
        return;
      }
      if (file.size > maxBytes) {
        resolve({ name: file.name, text: "", data: "" });
        return;
      }
      const reader = new FileReader();
      reader.onload = async () =>
        resolve({
          name: file.name,
          text: file.type.startsWith("image/") ? "" : await file.text(),
          data: String(reader.result),
        });
      reader.readAsDataURL(file);
    };
    input.click();
  });
}
export async function exportJSON(data: unknown, name: string) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}
export async function exportCSV(data: string, name: string) {
  const url = URL.createObjectURL(
    new Blob([data], { type: "text/csv;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}
export const checkoutParams = () => ({
  businessVerification: new URLSearchParams(location.hash.slice(1)).get(
    "verify-business",
  ),
  signIn: new URLSearchParams(location.search).get("signin") === "1",
  checkout: new URLSearchParams(location.search).get("checkout"),
  cancelled: new URLSearchParams(location.search).get("cancelled"),
});
export const clearCheckoutParams = () =>
  history.replaceState({}, "", location.pathname);

export const prepareFonts = async () => {};

export const preferredStoreId = process.env.CAFE_STORE_ID ?? "";

export const localTestingClient = () =>
  ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);

export const currentLocation = () =>
  new Promise<{ latitude: number; longitude: number }>((resolve, reject) => {
    if (!navigator.geolocation)
      return reject(
        new Error(
          "Location is unavailable. Search by cafe name or suburb instead.",
        ),
      );
    navigator.geolocation.getCurrentPosition(
      (p) =>
        resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude }),
      () =>
        reject(
          new Error("Location wasn't shared. You can still search all cafes."),
        ),
      { timeout: 10000, maximumAge: 300000, enableHighAccuracy: false },
    );
  });

export async function exportPDF(base64: string, name: string) {
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  const url = URL.createObjectURL(
    new Blob([bytes], { type: "application/pdf" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
