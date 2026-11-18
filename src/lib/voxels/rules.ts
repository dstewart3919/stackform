export const VIEW_RULES = [
  "One folder per model. Side, front, back, and top. A height image is optional.",
  "One side is enough. Draw the other side only when the object is not symmetric.",
  "No bottom view. A thin rocker between the wheels is opened. Turn that off for a hull that should stay solid.",
  "Same pixel scale on every view. Views are fit evenly and padded, not stretched. They share a ground line.",
  "The nose cross-section blends into the tail. The side decides the rows. The top decides the plan.",
  "Side: nose points left. Front: image-left is the model's left. Back: as seen from behind.",
  "Top: rear at the top of the image, nose at the bottom. Height: white is full height, black drops that column.",
  "No perspective, ground shadow, or caption. A three-quarter view is rejected. A gap stays empty.",
  "Numbered layers beat flat views. glTF and VOX are voxelized instead of guessed from pictures.",
] as const;