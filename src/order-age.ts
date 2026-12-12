export function orderAge(createdAt: number, now = Date.now()) {
  const seconds = Math.max(0, Math.floor((now - createdAt) / 1000));
  const [amount, unit] =
    seconds < 60
      ? [seconds, "sec"]
      : seconds < 3600
        ? [Math.floor(seconds / 60), "min"]
        : seconds < 86400
          ? [Math.floor(seconds / 3600), "hr"]
          : [Math.floor(seconds / 86400), "day"];
  return `${amount} ${unit}${amount === 1 ? "" : "s"} ago`;
}
