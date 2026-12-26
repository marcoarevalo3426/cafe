import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { MenuImageQueue } from "./menu-image-queue";
const Context = createContext<{
  queue: MenuImageQueue;
  version: number;
} | null>(null);
export const notifyMenuScroll = () => {};
export function MenuImageProvider({
  urls,
  children,
}: {
  urls: string[];
  children: React.ReactNode;
}) {
  const [version, update] = useState(0);
  const key = JSON.stringify(urls);
  const queue = useMemo(
    () =>
      new MenuImageQueue(
        urls,
        (url) =>
          new Promise((resolve, reject) => {
            const image = new window.Image();
            image.onload = resolve;
            image.onerror = reject;
            image.decoding = "async";
            image.src = url;
          }),
        () => update((n) => n + 1),
      ),
    [key],
  );
  useEffect(() => {
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => queue.seal());
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
      queue.stop();
    };
  }, [queue]);
  return (
    <Context.Provider value={{ queue, version }}>{children}</Context.Provider>
  );
}
export function MenuImage({ uri, label }: { uri: string; label: string }) {
  const queue = useContext(Context)!.queue;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const show = () => queue.show(uri);
    if (!window.IntersectionObserver) {
      show();
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          show();
          observer.disconnect();
        }
      },
      { rootMargin: "0px", threshold: 0.01 },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [queue, uri]);
  return (
    <div
      ref={ref}
      style={{
        width: 80,
        height: 80,
        flexShrink: 0,
        borderRadius: 8,
        overflow: "hidden",
        background: "#f2f2f2",
      }}
    >
      {queue.ready.has(uri) && (
        <img
          src={uri}
          alt={label}
          width={80}
          height={80}
          decoding="async"
          style={{ objectFit: "cover", display: "block" }}
        />
      )}
    </div>
  );
}
