import { HeartHandshake } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

const PROMPTS = [
  "支付通道还没接通，先用公益收款码撑一下服务器和模型账单。",
  "哪怕 0.5 元，也是在帮更多人继续免费学下去。",
  "你扫一下，我们就能多撑一会儿 Token 和带宽。",
  "正式扣款上线前，先请你随缘支持——学习进度不会丢。",
];

type CharityPayDialogProps = {
  open: boolean;
  planName: string;
  busy?: boolean;
  onOpenChange: (open: boolean) => void;
  onSkip: () => void;
  onSupported: () => void;
};

export function CharityPayDialog({
  open,
  planName,
  busy,
  onOpenChange,
  onSkip,
  onSupported,
}: CharityPayDialogProps) {
  const prompt = PROMPTS[Math.floor(Date.now() / 60000) % PROMPTS.length];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <HeartHandshake className="h-5 w-5 text-emerald-600" />
            订阅 {planName} · 公益支持
          </DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-2 text-sm text-slate-600 pt-1">
              <p className="text-slate-800 font-medium leading-relaxed">{prompt}</p>
              <p>
                正式支付尚未接入。微信扫码随意支持后，点「我已支持」即可开启{" "}
                <span className="font-medium text-slate-900">{planName}</span>{" "}
                预览权益；不支持也能继续用，学习数据照常保留。
              </p>
            </div>
          </DialogDescription>
        </DialogHeader>

        <div className="mx-auto w-full max-w-[260px] rounded-xl overflow-hidden border border-emerald-100 shadow-sm bg-[#07c160]">
          <img
            src="/images/wechat-charity-pay.jpg"
            alt="微信支付公益收款码"
            className="w-full h-auto block"
            loading="lazy"
          />
        </div>

        <p className="text-center text-xs text-slate-500">
          推荐使用微信支付 · 金额可自定 · 感谢每一位支持者
        </p>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={onSkip}
          >
            先开通，稍后再说
          </Button>
          <Button
            type="button"
            className="bg-emerald-600 hover:bg-emerald-700"
            disabled={busy}
            onClick={onSupported}
          >
            {busy ? "开通中…" : "我已支持，继续开通"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default CharityPayDialog;
