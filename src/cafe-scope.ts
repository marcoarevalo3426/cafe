import type { Bootstrap } from "./types";

export function scopeCafeBootstrap(
  data: Bootstrap,
  preferredStoreId: string,
): Bootstrap {
  // A branded cafe can be the guest entry point. Signed-in accounts keep
  // access to all cafes, their own order history and their voucher wallet.
  if (!preferredStoreId || data.user) return data;
  return {
    ...data,
    stores: data.stores.filter((store) => store.id === preferredStoreId),
    menu: data.menu.filter((item) => item.storeId === preferredStoreId),
    orders: data.orders.filter((order) => order.storeId === preferredStoreId),
    vouchers: data.vouchers.filter(
      (voucher) => voucher.storeId === preferredStoreId,
    ),
  };
}
