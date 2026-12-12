import { z } from "zod";

export const STICKER_COLOR_IDS = [
  "sticker-white",
  "sticker-gray",
  "sticker-salmon",
  "sticker-peach",
  "sticker-yellow",
  "sticker-green",
  "sticker-mint",
  "sticker-blue",
  "sticker-lavender",
  "sticker-pink",
] as const;

export const SHAPE_SOLID_COLOR_IDS = [
  "shape-black",
  "shape-gray",
  "shape-red",
  "shape-orange",
  "shape-yellow",
  "shape-green",
  "shape-teal",
  "shape-blue",
  "shape-purple",
  "shape-magenta",
  "shape-white",
] as const;

export const SHAPE_TINT_COLOR_IDS = [
  "shape-gray-tint",
  "shape-gray-soft",
  "shape-red-tint",
  "shape-orange-tint",
  "shape-yellow-tint",
  "shape-green-tint",
  "shape-teal-tint",
  "shape-blue-tint",
  "shape-purple-tint",
  "shape-magenta-tint",
  "shape-white-tint",
] as const;

export const SHAPE_COLOR_IDS = [
  ...SHAPE_SOLID_COLOR_IDS,
  ...SHAPE_TINT_COLOR_IDS,
] as const;

export const COLOR_IDS = [...STICKER_COLOR_IDS, ...SHAPE_COLOR_IDS] as const;

export const TEXT_COLOR_IDS = [
  "yellow",
  "pink",
  "blue",
  "green",
  "orange",
  "lavender",
] as const;

export const zStickerColorId = z.enum(STICKER_COLOR_IDS);
export const zShapeColorId = z.enum(SHAPE_COLOR_IDS);
export const zTextColorId = z.enum(TEXT_COLOR_IDS);
export const zColorId = z.enum(COLOR_IDS);
