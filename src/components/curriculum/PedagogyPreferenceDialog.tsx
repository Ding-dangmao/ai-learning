import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import type { CurriculumPedagogy } from "@/utils/curriculum/types";
import { REDIS_TRACKS } from "@/utils/learning/redisByorCurriculum";
import { useEffect, useMemo, useState } from "react";

type Props = {
  open: boolean;
  options: CurriculumPedagogy[];
  title?: string;
  description?: string;
  confirmLabel?: string;
  initial?: CurriculumPedagogy | null;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: (pedagogy: CurriculumPedagogy) => void;
};

export function PedagogyPreferenceDialog({
  open,
  options,
  title = "选择教学偏好",
  description = "同一套章节骨架，偏好只影响教程形态。开启后按该偏好生成各节点前置教程。",
  confirmLabel = "开始规划",
  initial = null,
  busy = false,
  onCancel,
  onConfirm,
}: Props) {
  const choices = useMemo(
    () =>
      REDIS_TRACKS.filter((t) =>
        options.includes(t.id as CurriculumPedagogy),
      ),
    [options],
  );
  const [selected, setSelected] = useState<CurriculumPedagogy | null>(
    initial || choices[0]?.id || null,
  );

  useEffect(() => {
    if (!open) return;
    setSelected(initial || choices[0]?.id || null);
  }, [open, initial, choices]);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onCancel();
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2 py-2">
          {choices.map((opt) => {
            const active = selected === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                disabled={busy}
                onClick={() => setSelected(opt.id)}
                className={cn(
                  "rounded-xl border px-4 py-3 text-left transition-colors",
                  active
                    ? "border-primary bg-primary/5"
                    : "border-border hover:border-primary/40",
                )}
              >
                <div className="font-semibold text-sm text-foreground">
                  {opt.labelZh}
                </div>
                <div className="text-xs text-muted-foreground mt-1 leading-relaxed">
                  {opt.blurbZh}
                </div>
              </button>
            );
          })}
        </div>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" disabled={busy} onClick={onCancel}>
            取消
          </Button>
          <Button
            className="brand-gradient text-white"
            disabled={busy || !selected}
            onClick={() => selected && onConfirm(selected)}
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
