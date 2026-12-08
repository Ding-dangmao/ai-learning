/** Bump when the guided tour content/flow changes so users see it again. */
export const PRODUCT_GUIDE_VERSION = 2;

export const OPEN_PRODUCT_GUIDE_EVENT = "open-product-guide";

export const PRODUCT_GUIDE_STEP_KEYS = [
  "overview",
  "projects",
  "bookLearning",
  "curriculum",
  "generation",
  "helloWorld",
] as const;

export type ProductGuideStepKey = (typeof PRODUCT_GUIDE_STEP_KEYS)[number];

/** Route each tour step jumps to (helloWorld stays / acts via /plan). */
export const PRODUCT_GUIDE_STEP_PATH: Record<ProductGuideStepKey, string> = {
  overview: "/",
  projects: "/projects",
  bookLearning: "/book-learning",
  curriculum: "/curriculum",
  generation: "/projects",
  helloWorld: "/projects",
};

export const HELLO_WORLD_TOPIC_ZH = "Hello World 编程入门";
export const HELLO_WORLD_TOPIC_EN = "Hello World Programming Basics";

export function openProductGuide() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(OPEN_PRODUCT_GUIDE_EVENT));
}
