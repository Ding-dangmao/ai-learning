import { useState } from "react";
import { Share2, Check, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/use-toast";
import { useI18n } from "@/i18n";
import { createTutorialShare } from "@/utils/learning/articleShare";
import { readStoredReadingFont } from "@/hooks/content/useReadingFont";

type Props = {
  pathId?: string | null;
  /** @deprecated ignored — always shares full tutorial */
  stepId?: string | null;
  disabled?: boolean;
  className?: string;
};

export default function ShareArticleButton({
  pathId,
  disabled,
  className,
}: Props) {
  const { t } = useI18n();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const onShare = async () => {
    if (!pathId || busy) return;
    setBusy(true);
    try {
      const { shareUrl } = await createTutorialShare(
        pathId,
        readStoredReadingFont(),
      );
      try {
        await navigator.clipboard.writeText(shareUrl);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2000);
      } catch {
        /* ignore */
      }
      toast({
        title: t.shareArticle.linkReady,
        description: shareUrl,
      });
    } catch (e) {
      toast({
        title: t.shareArticle.linkFailed,
        description: e instanceof Error ? e.message : String(e),
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={disabled || busy || !pathId}
      onClick={(e) => {
        e.stopPropagation();
        void onShare();
      }}
      className={className}
    >
      {busy ? (
        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
      ) : copied ? (
        <Check className="mr-1.5 h-3.5 w-3.5 text-emerald-600" />
      ) : (
        <Share2 className="mr-1.5 h-3.5 w-3.5" />
      )}
      {copied ? t.shareArticle.copied : t.shareArticle.share}
    </Button>
  );
}
