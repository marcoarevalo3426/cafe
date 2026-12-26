import { createContext, useContext } from "react";
import type { OwnerOrderReport } from "./order-reports";
import type {
  Bootstrap,
  CartLine,
  MenuItem,
  Order,
  PendingVoucherPurchase,
  VoucherPurchaseConfirmation,
} from "./types";
export interface AppContextValue {
  ownerReport: OwnerOrderReport | null;
  setOwnerReport: (report: OwnerOrderReport | null) => void;
  data: Bootstrap;
  refresh: () => Promise<void>;
  loadMenu: (storeId: string, force?: boolean) => Promise<MenuItem[]>;
  nav: (page: string) => void;
  goBack: () => boolean;
  reviewVoucherPurchase: (purchase: PendingVoucherPurchase) => void;
  scrollToTop: () => void;
  page: string;
  run: <T>(fn: () => Promise<T>, success?: string) => Promise<T | undefined>;
  notice: (message: string) => void;
  selectedItem: MenuItem | null;
  setSelectedItem: (item: MenuItem | null) => void;
  cart: CartLine[];
  setCart: (cart: CartLine[]) => void;
  storeId: string;
  setStoreId: (id: string) => void;
  lastOrder: Order | null;
  setLastOrder: (order: Order | null) => void;
  voucherConfirmation: VoucherPurchaseConfirmation | null;
  setVoucherConfirmation: (
    purchase: VoucherPurchaseConfirmation | null,
  ) => void;
  logout: () => Promise<void>;
}
export const AppContext = createContext<AppContextValue>(null!);
export const useApp = () => useContext(AppContext);
