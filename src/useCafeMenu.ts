import { useEffect, useState } from "react";
import { useApp } from "./context";
import { apiErrorMessage } from "./api-response";
export function useCafeMenu(id: string) {
  const { loadMenu } = useApp();
  const [state, setState] = useState({ loading: !!id, error: "" });
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setState({ loading: !!id, error: "" });
    if (id)
      void loadMenu(id, retry > 0).then(
        () => {
          if (active) setState({ loading: false, error: "" });
        },
        (error) => {
          if (active)
            setState({ loading: false, error: apiErrorMessage(error) });
        },
      );
    return () => {
      active = false;
    };
  }, [id, loadMenu, retry]);
  return { ...state, retry: () => setRetry((n) => n + 1) };
}
