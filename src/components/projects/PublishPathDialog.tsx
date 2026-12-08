import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useI18n } from "@/i18n";
import { communityPathDisplayTitle } from "@/utils/learning/displayLearningTopic";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  topic: string;
  title?: string | null;
  busy?: boolean;
  onConfirm: (publicTitle: string) => void | Promise<void>;
};

export default function PublishPathDialog({
  open,
  onOpenChange,
  topic,
  title,
  busy = false,
  onConfirm,
}: Props) {
  const { t } = useI18n();
  const defaultName = communityPathDisplayTitle({ title, topic });
  const [name, setName] = useState(defaultName);

  useEffect(() => {
    if (open) setName(communityPathDisplayTitle({ title, topic }));
  }, [open, title, topic]);

  const trimmed = name.trim();
  const canSubmit = trimmed.length >= 2 && !busy;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-md"
        onClick={(e) => e.stopPropagation()}
      >
        <DialogHeader>
          <DialogTitle>{t.projects.publishDialogTitle}</DialogTitle>
          <DialogDescription>{t.projects.publishDialogDesc}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2 py-1">
          <Label htmlFor="publish-path-title">{t.projects.publishNameLabel}</Label>
          <Input
            id="publish-path-title"
            value={name}
            maxLength={80}
            disabled={busy}
            placeholder={t.projects.publishNamePlaceholder}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && canSubmit) {
                e.preventDefault();
                void onConfirm(trimmed);
              }
            }}
          />
          <p className="text-[11px] text-muted-foreground">
            {t.projects.publishNameHint}
          </p>
        </div>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            {t.projects.publishCancel}
          </Button>
          <Button
            type="button"
            disabled={!canSubmit}
            className="brand-gradient text-white"
            onClick={() => void onConfirm(trimmed)}
          >
            {busy ? t.projects.publishing : t.projects.publishConfirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
