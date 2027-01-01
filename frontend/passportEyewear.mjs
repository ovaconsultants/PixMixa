export const eyewearRules = {
  US: "Take off glasses for US photos. A medical exception requires a signed doctor's note.",
  IN: "Passport Seva advises taking off glasses to avoid reflections. Check your mission's instructions.",
  GB: "Avoid glasses unless necessary. Tinted lenses and sunglasses are not allowed. Keep both eyes clear of frames, glare and shadows.",
  CA: "Clear prescription glasses may be worn if both eyes are visible without glare. Tinted lenses and sunglasses are not allowed.",
  AU: "Remove glasses unless a medical condition prevents removal. Check medical documentation requirements.",
  DE: "Both eyes must be visible without reflections or obstructing frames. No sunglasses or tinted lenses.",
  FR: "Clear glasses are allowed if the frames do not obscure the eyes. Avoid thick frames, reflections and tinted lenses.",
};

// Only edit the eyewear band. The segmentation model returns raw logits.
export function eyewearMask(logits, eyeLine, faceWidth, dark) {
  const pixels = new Uint8ClampedArray(256 * 256 * 4);
  let area = 0;
  for (let i = 0; i < logits.length; i++) {
    const y = (i >> 8) / 256;
    if (
      Math.abs(y - eyeLine) > faceWidth * 0.31 ||
      logits[i] < (dark ? -0.45 : -0.7)
    )
      continue;
    pixels[i * 4 + 3] = 255;
    area++;
  }
  if (area < 90 || area > 256 * 256 * 0.32)
    throw Error(
      "Could not isolate the glasses safely. Try a clearer photo without glasses.",
    );
  return pixels;
}
