import { loyaltyCupArtwork } from "./coffee-cup-artwork";

export function coffeeIconSvg(inverted = false) {
  return inverted ? loyaltyCupArtwork.black : loyaltyCupArtwork.white;
}
