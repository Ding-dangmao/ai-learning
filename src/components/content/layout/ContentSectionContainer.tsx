import { memo } from "react";
import { cn } from "@/lib/utils";

interface ContentSectionContainerProps {
  isVisible: boolean;
  children: React.ReactNode;
}

// Article paper surface — colors come from reading-font paper prefs
const ContentSectionContainer = memo(({ isVisible, children }: ContentSectionContainerProps) => {
  return (
    <div
      className={cn(
        "article-paper transition-all duration-300 ease-in-out rounded-2xl shadow-xl p-8 md:p-10 mb-8 w-full overflow-hidden relative backdrop-blur-sm",
        isVisible ? "opacity-100 translate-y-0" : "opacity-0 translate-y-4"
      )}
      style={{
        backgroundColor: "color-mix(in srgb, var(--article-bg, #F7F1E8) 92%, transparent)",
        color: "var(--article-fg, #2C2825)",
        border: "1px solid var(--article-border, #E4D8C8)",
      }}
    >
      {children}
    </div>
  );
});

ContentSectionContainer.displayName = "ContentSectionContainer";

export default ContentSectionContainer;
