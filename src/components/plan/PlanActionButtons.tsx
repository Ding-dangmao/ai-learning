import { motion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { ArrowRight, Loader2, RotateCcw, Sparkles, X } from "lucide-react";
import { Input } from "@/components/ui/input";

interface PlanActionButtonsProps {
  handleReset: () => void;
  handleApprove: () => Promise<void>;
  revisionPrompt: string;
  setRevisionPrompt: (v: string) => void;
  handleReviseOutline: (promptOverride?: string) => Promise<void>;
  handleCancelGeneration: () => Promise<void>;
  isRevising?: boolean;
  isCancelling?: boolean;
  disabled?: boolean;
}

const PlanActionButtons = ({
  handleReset,
  handleApprove,
  revisionPrompt,
  setRevisionPrompt,
  handleReviseOutline,
  handleCancelGeneration,
  isRevising = false,
  isCancelling = false,
  disabled = false,
}: PlanActionButtonsProps) => {
  const busy = disabled || isRevising || isCancelling;

  return (
    <motion.div
      className="relative max-w-5xl mx-auto w-full px-3 sm:px-4 md:px-6 pt-2.5 pb-3 sm:pb-4 md:pb-5"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.2, duration: 0.3 }}
    >
      <div className="flex flex-col sm:flex-row gap-2 sm:items-center mb-2.5">
        <Input
          value={revisionPrompt}
          onChange={(e) => setRevisionPrompt(e.target.value)}
          placeholder="用自己的话改大纲，例如：偏实践 / 合并前三步 / 更适合零基础"
          className="flex-1 h-10 text-sm"
          disabled={busy}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && revisionPrompt.trim().length >= 4) {
              e.preventDefault();
              void handleReviseOutline();
            }
          }}
        />
        <Button
          type="button"
          variant="secondary"
          disabled={busy || revisionPrompt.trim().length < 4}
          onClick={() => void handleReviseOutline()}
          className="rounded-lg h-10 shrink-0"
        >
          {isRevising ? (
            <Loader2 className="w-4 h-4 mr-2 animate-spin" />
          ) : (
            <Sparkles className="w-4 h-4 mr-2" />
          )}
          {isRevising ? "重构中…" : "重构大纲"}
        </Button>
      </div>

      <div className="flex flex-col sm:flex-row gap-2 sm:gap-3 justify-center items-stretch sm:items-center">
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => void handleCancelGeneration()}
          className="w-full sm:w-auto h-10 px-4 text-sm border border-rose-200 text-rose-700 hover:bg-rose-50 rounded-lg"
        >
          {isCancelling ? (
            <Loader2 className="w-4 h-4 mr-2 animate-spin" />
          ) : (
            <X className="w-4 h-4 mr-2" />
          )}
          {isCancelling ? "取消中…" : "取消（退回额度）"}
        </Button>

        <Button
          variant="outline"
          disabled={busy}
          onClick={handleReset}
          className="w-full sm:w-auto h-10 px-4 text-sm border border-gray-300 text-gray-700 hover:bg-gray-50 rounded-lg"
        >
          <RotateCcw className="w-4 h-4 mr-2" />
          换个主题
        </Button>

        <Button
          disabled={busy}
          onClick={() => void handleApprove()}
          className="w-full sm:w-auto h-10 px-5 text-sm brand-gradient text-white rounded-lg font-semibold"
        >
          确认并开始学习
          <ArrowRight className="w-4 h-4 ml-2" />
        </Button>
      </div>
    </motion.div>
  );
};

export default PlanActionButtons;
