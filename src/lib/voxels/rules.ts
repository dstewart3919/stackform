export const VIEW_RULES = [
  "One folder per model, with side, front, back, and top.",
  "Same pixel scale on every view. Side, front, and back share a height and sit on one ground line.",
  "Side: nose, barrel, or front points left.",
  "Front: looking at the nose. Image-left is the model's left.",
  "Back: as seen from behind, so image-left is the model's right.",
  "Top: looking down. Rear at the top of the image, nose at the bottom. Width matches the front, length matches the side.",
  "No perspective, ground shadow, or caption inside the sprite. A gap stays empty so the hull does not fill it.",
] as const;
