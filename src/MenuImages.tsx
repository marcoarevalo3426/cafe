import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Dimensions, Image, View } from "react-native";
import { MenuImageQueue } from "./menu-image-queue";
import { apiBase } from "./platform";
const Context = createContext<{
  queue: MenuImageQueue;
  version: number;
} | null>(null);
const listeners = new Set<() => void>();
export const notifyMenuScroll = () => listeners.forEach((fn) => fn());
const absolute = (url: string) => (url.startsWith("/") ? apiBase + url : url);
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
        (url) => Image.prefetch(absolute(url)),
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
  const ref = useRef<React.ComponentRef<typeof View>>(null);
  const visible = () =>
    ref.current?.measureInWindow(
      (_x: number, y: number, _w: number, height: number) => {
        if (y < Dimensions.get("window").height && y + height > 0)
          queue.show(uri);
      },
    );
  useEffect(() => {
    listeners.add(visible);
    return () => {
      listeners.delete(visible);
    };
  }, [queue, uri]);
  return (
    <View
      ref={ref}
      onLayout={visible}
      style={{
        width: 80,
        height: 80,
        borderRadius: 8,
        backgroundColor: "#f2f2f2",
        overflow: "hidden",
      }}
    >
      {queue.ready.has(uri) && (
        <Image
          source={{ uri: absolute(uri) }}
          accessibilityLabel={label}
          style={{ width: 80, height: 80 }}
          resizeMode="cover"
        />
      )}
    </View>
  );
}
