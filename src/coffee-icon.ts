export function coffeeIconSvg(inverted = false) {
  const ink = inverted ? "#fff" : "#000",
    paper = inverted ? "#000" : "#fff";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80" viewBox="0 0 100 80"><rect width="100" height="80" rx="10" fill="${paper}"/><ellipse cx="46" cy="65" rx="40" ry="9" fill="${paper}" stroke="${ink}" stroke-width="3.5"/><path d="M75 25C98 17 98 52 72 51" fill="${paper}" stroke="${ink}" stroke-width="4" stroke-linecap="round"/><path d="M17 25C17 42 23 58 32 62Q46 67 61 62C71 57 77 41 77 25Z" fill="${paper}" stroke="${ink}" stroke-width="4" stroke-linejoin="round"/><ellipse cx="47" cy="25" rx="30" ry="8" fill="${paper}" stroke="${ink}" stroke-width="4"/><ellipse cx="47" cy="26" rx="24" ry="4" fill="${ink}"/></svg>`;
}
