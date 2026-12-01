import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  ExternalLink,
  History,
  RefreshCw,
  ShoppingBag,
  Sparkles,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/lib/toast";
import {
  oioiAccountApi,
  type OiOiBalanceSummary,
  type OiOiCodexOrderView,
  type OiOiCodexPlan,
  type OiOiCodexPlansView,
} from "@/lib/api/oioiAccount";

interface OiOiTopUpDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentBalanceUsd?: number;
  onBalanceUpdated: (balance?: OiOiBalanceSummary | null) => void;
}

interface ActiveCheckoutOrder {
  orderNo: string;
  paymentUrl?: string;
  planName: string;
  quotaUsd: number;
  amount: string;
  payStatus: string;
  fulfillStatus: string;
  fulfillError?: string;
}

const POLL_INTERVAL_MS = 2000;
const MAX_POLL_ATTEMPTS = 150; // 5 分钟上限

function errMsg(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) return err.message;
  if (typeof err === "string" && err.trim()) return err;
  return fallback;
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function orderBadge(order: { payStatus: string; fulfillStatus: string }) {
  if (order.fulfillStatus === "fulfilled") {
    return (
      <Badge
        variant="outline"
        className="border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
      >
        已到账
      </Badge>
    );
  }
  if (order.payStatus === "paid") {
    if (order.fulfillStatus === "failed") {
      return <Badge variant="destructive">已付款·同步待重试</Badge>;
    }
    return <Badge variant="secondary">已付款·正在入账</Badge>;
  }
  return <Badge variant="outline">待支付</Badge>;
}

export function OiOiTopUpDialog({
  open,
  onOpenChange,
  currentBalanceUsd,
  onBalanceUpdated,
}: OiOiTopUpDialogProps) {
  const [tab, setTab] = useState<"plans" | "orders">("plans");
  const [loadingPlans, setLoadingPlans] = useState(false);
  const [plansData, setPlansData] = useState<OiOiCodexPlansView | null>(null);
  const [plansError, setPlansError] = useState<string | null>(null);

  const [loadingOrders, setLoadingOrders] = useState(false);
  const [orders, setOrders] = useState<OiOiCodexOrderView[]>([]);
  const [checkingOrderNo, setCheckingOrderNo] = useState<string | null>(null);

  const [creatingPlanId, setCreatingPlanId] = useState<number | null>(null);
  const [activeOrder, setActiveOrder] = useState<ActiveCheckoutOrder | null>(
    null,
  );
  const [polling, setPolling] = useState(false);
  const [pollExpired, setPollExpired] = useState(false);

  const notifiedOrdersRef = useRef<Set<string>>(new Set());

  const loadPlans = useCallback(async () => {
    setLoadingPlans(true);
    setPlansError(null);
    try {
      const res = await oioiAccountApi.listPlans();
      setPlansData(res);
    } catch (err) {
      setPlansError(errMsg(err, "加载额度包列表失败"));
    } finally {
      setLoadingPlans(false);
    }
  }, []);

  const loadOrders = useCallback(async () => {
    setLoadingOrders(true);
    try {
      const list = await oioiAccountApi.listOrders();
      setOrders(list);
    } catch {
      // 列表读取失败时不阻断购买主视图
    } finally {
      setLoadingOrders(false);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      setPolling(false);
      setPollExpired(false);
      return;
    }
    void loadPlans();
    void loadOrders();
  }, [open, loadPlans, loadOrders]);

  const applyOrderUpdate = useCallback(
    (updated: OiOiCodexOrderView, sourcePaymentUrl?: string) => {
      setActiveOrder((prev) => ({
        orderNo: updated.orderNo,
        paymentUrl: sourcePaymentUrl ?? prev?.paymentUrl,
        planName: updated.planName || prev?.planName || "",
        quotaUsd: updated.quotaUsd || prev?.quotaUsd || 0,
        amount: updated.amount || prev?.amount || "0.00",
        payStatus: updated.payStatus,
        fulfillStatus: updated.fulfillStatus,
        fulfillError: updated.fulfillError,
      }));
      setOrders((prev) => {
        const idx = prev.findIndex((o) => o.orderNo === updated.orderNo);
        if (idx === -1) return [updated, ...prev];
        const next = [...prev];
        next[idx] = updated;
        return next;
      });
      if (updated.fulfillStatus === "fulfilled") {
        setPolling(false);
        setPollExpired(false);
        if (!notifiedOrdersRef.current.has(updated.orderNo)) {
          notifiedOrdersRef.current.add(updated.orderNo);
          toast.success(
            `购买成功！$${updated.quotaUsd.toFixed(2)} 已自动充值到 OiOi Codex 账户`,
          );
          onBalanceUpdated(updated.balance);
        }
      }
    },
    [onBalanceUpdated],
  );

  // 自动每 2 秒轮询待完成订单，最多 5 分钟
  useEffect(() => {
    if (!open || !activeOrder || activeOrder.fulfillStatus === "fulfilled") {
      setPolling(false);
      return;
    }
    setPolling(true);
    setPollExpired(false);
    let cancelled = false;
    let attempts = 0;

    const timer = window.setInterval(() => {
      if (cancelled) return;
      attempts += 1;
      if (attempts > MAX_POLL_ATTEMPTS) {
        window.clearInterval(timer);
        if (!cancelled) {
          setPolling(false);
          setPollExpired(true);
        }
        return;
      }
      oioiAccountApi
        .getOrder(activeOrder.orderNo)
        .then((res) => {
          if (cancelled) return;
          applyOrderUpdate(res);
          if (res.fulfillStatus === "fulfilled") {
            window.clearInterval(timer);
          }
        })
        .catch(() => {
          // 轮询遇到网络闪断继续下一轮
        });
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [
    open,
    activeOrder?.orderNo,
    activeOrder?.fulfillStatus,
    applyOrderUpdate,
  ]);

  const handleBuyPlan = async (plan: OiOiCodexPlan) => {
    setCreatingPlanId(plan.id);
    try {
      const created = await oioiAccountApi.createOrder(plan.id);
      setActiveOrder({
        orderNo: created.orderNo,
        paymentUrl: created.paymentUrl,
        planName: created.planName || plan.name,
        quotaUsd: created.quotaUsd || plan.quotaUsd,
        amount: created.amount || plan.amount,
        payStatus: created.payStatus,
        fulfillStatus: created.fulfillStatus,
      });
      setPollExpired(false);
      toast.success("已打开浏览器收银台，完成支付后此处会自动到账");
      void loadOrders();
    } catch (err) {
      toast.error(errMsg(err, "发起购买失败"));
    } finally {
      setCreatingPlanId(null);
    }
  };

  const handleCheckOrderNow = async (orderNo: string, fromHistory = false) => {
    setCheckingOrderNo(orderNo);
    try {
      const res = await oioiAccountApi.getOrder(orderNo);
      if (fromHistory) {
        setOrders((prev) =>
          prev.map((o) => (o.orderNo === res.orderNo ? res : o)),
        );
        if (res.fulfillStatus === "fulfilled") {
          toast.success(
            `订单 ${res.orderNo} 已到账 $${res.quotaUsd.toFixed(2)}`,
          );
          onBalanceUpdated(res.balance);
        } else if (res.payStatus === "paid") {
          toast.error(res.fulfillError || "已付款，正在等待模型站确认入账");
        } else {
          toast.error("订单尚未完成付款，请先在浏览器完成支付");
        }
      } else {
        applyOrderUpdate(res);
        if (res.fulfillStatus !== "fulfilled") {
          if (res.payStatus === "paid") {
            toast.error(res.fulfillError || "付款已确认，正在重试同步额度...");
          } else {
            toast.error("暂未收到支付回调，如已完成付款请稍候 1~2 秒");
          }
        }
      }
    } catch (err) {
      toast.error(errMsg(err, "检查订单状态失败"));
    } finally {
      setCheckingOrderNo(null);
    }
  };

  const handleReopenPaymentUrl = async () => {
    if (!activeOrder?.paymentUrl) return;
    try {
      await oioiAccountApi.openPaymentUrl(activeOrder.paymentUrl);
    } catch (err) {
      toast.error(errMsg(err, "打开支付页面失败"));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <div className="flex items-center justify-between gap-3">
            <div>
              <DialogTitle className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-primary" />
                <span>购买 OiOi-Codex 美元额度</span>
              </DialogTitle>
              <DialogDescription className="mt-1">
                按量计费 · 永不过期 · 到账后自动同步至本机 Codex CLI
                {typeof currentBalanceUsd === "number"
                  ? ` · 当前可用 $${currentBalanceUsd.toFixed(currentBalanceUsd >= 1 ? 2 : 4)}`
                  : ""}
              </DialogDescription>
            </div>
            <div className="flex shrink-0 items-center gap-1 rounded-lg border border-border bg-subtle/50 p-0.5">
              <button
                type="button"
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  tab === "plans"
                    ? "bg-surface text-fg-1 shadow-sm"
                    : "text-fg-2 hover:text-fg-1"
                }`}
                onClick={() => setTab("plans")}
              >
                <ShoppingBag className="me-1 inline h-3.5 w-3.5" />
                额度包
              </button>
              <button
                type="button"
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  tab === "orders"
                    ? "bg-surface text-fg-1 shadow-sm"
                    : "text-fg-2 hover:text-fg-1"
                }`}
                onClick={() => {
                  setTab("orders");
                  void loadOrders();
                }}
              >
                <History className="me-1 inline h-3.5 w-3.5" />
                充值记录
              </button>
            </div>
          </div>
        </DialogHeader>

        {/* flex-auto + min-h-0 防止 WebKit 下弹窗高度被压扁 */}
        <div className="flex-auto min-h-0 overflow-y-auto px-6 py-2">
          {tab === "plans" ? (
            activeOrder ? (
              <div className="rounded-xl border border-border bg-subtle/40 p-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      {activeOrder.fulfillStatus === "fulfilled" ? (
                        <CheckCircle2 className="h-5 w-5 text-emerald-500" />
                      ) : activeOrder.payStatus === "paid" &&
                        activeOrder.fulfillStatus === "failed" ? (
                        <AlertCircle className="h-5 w-5 text-destructive" />
                      ) : (
                        <Clock className="h-5 w-5 text-primary" />
                      )}
                      <h3 className="text-base font-semibold text-fg-1">
                        {activeOrder.fulfillStatus === "fulfilled"
                          ? "支付成功，美元额度已到账"
                          : activeOrder.payStatus === "paid"
                            ? "付款已确认，正在同步额度..."
                            : "请在系统浏览器中完成支付"}
                      </h3>
                    </div>
                    <p className="mt-1 font-mono text-xs text-fg-2">
                      订单号：{activeOrder.orderNo}
                    </p>
                  </div>
                  {orderBadge(activeOrder)}
                </div>

                <div className="mt-4 grid grid-cols-3 gap-3 rounded-lg border border-border bg-surface p-3 text-center">
                  <div>
                    <div className="text-[11px] text-fg-2">选购套餐</div>
                    <div className="mt-0.5 text-sm font-medium text-fg-1">
                      {activeOrder.planName}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-fg-2">美元额度</div>
                    <div className="mt-0.5 text-sm font-semibold text-primary">
                      ${activeOrder.quotaUsd.toFixed(2)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-fg-2">实付金额</div>
                    <div className="mt-0.5 text-sm font-semibold text-fg-1">
                      ¥{activeOrder.amount}
                    </div>
                  </div>
                </div>

                {activeOrder.fulfillStatus !== "fulfilled" ? (
                  <div className="mt-4 space-y-2 text-xs text-fg-2">
                    <div className="flex items-center gap-2">
                      {polling ? (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin text-primary" />
                      ) : null}
                      <span>
                        {polling
                          ? "正在每 2 秒自动检查支付与入账结果..."
                          : pollExpired
                            ? "自动等待已超时，如果您已在浏览器完成支付，请点击下方「我已支付，立即检查」。"
                            : "点击下方按钮可立即确认最新入账状态。"}
                      </span>
                    </div>
                    {activeOrder.fulfillError ? (
                      <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                        同步提示：{activeOrder.fulfillError}
                        （系统已保留单次充值凭证，可安全重试，绝不重复扣款）
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <div className="mt-4 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
                    额度已实时写入您的托管账户，无需重启终端，Codex CLI
                    可立即使用。
                  </div>
                )}

                <div className="mt-5 flex flex-wrap items-center gap-2">
                  {activeOrder.fulfillStatus !== "fulfilled" &&
                  activeOrder.paymentUrl ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void handleReopenPaymentUrl()}
                    >
                      <ExternalLink className="me-1.5 h-3.5 w-3.5" />
                      重新打开支付页
                    </Button>
                  ) : null}
                  {activeOrder.fulfillStatus !== "fulfilled" ? (
                    <Button
                      type="button"
                      size="sm"
                      disabled={checkingOrderNo === activeOrder.orderNo}
                      onClick={() =>
                        void handleCheckOrderNow(activeOrder.orderNo, false)
                      }
                    >
                      <RefreshCw
                        className={`me-1.5 h-3.5 w-3.5 ${
                          checkingOrderNo === activeOrder.orderNo
                            ? "animate-spin"
                            : ""
                        }`}
                      />
                      {activeOrder.payStatus === "paid"
                        ? "立即重试同步"
                        : "我已支付，立即检查"}
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setActiveOrder(null);
                      setPolling(false);
                    }}
                  >
                    返回套餐列表
                  </Button>
                </div>
              </div>
            ) : loadingPlans && !plansData ? (
              <div className="flex items-center justify-center py-12 text-sm text-fg-2">
                <RefreshCw className="me-2 h-4 w-4 animate-spin" />
                正在加载可用额度包...
              </div>
            ) : plansError ? (
              <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-xs text-destructive">
                {plansError}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="ms-3"
                  onClick={() => void loadPlans()}
                >
                  重试
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                {plansData && !plansData.paymentAvailable ? (
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                    {plansData.paymentUnavailableReason ||
                      "当前站点暂未开通在线购买"}
                  </div>
                ) : null}

                {!plansData || plansData.items.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-border py-10 text-center text-sm text-fg-2">
                    管理员尚未上架 Codex 额度包套餐，请稍后再试。
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {plansData.items.map((plan) => {
                      const busy = creatingPlanId === plan.id;
                      const disabled =
                        busy ||
                        creatingPlanId !== null ||
                        !plansData.paymentAvailable;
                      return (
                        <div
                          key={plan.id}
                          className="flex flex-col justify-between rounded-2xl border border-black/[0.07] bg-[#f9f9f8] p-4 transition hover:border-black/25 dark:border-white/[0.1] dark:bg-[#1c1c1c] dark:hover:border-white/25"
                        >
                          <div>
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-semibold text-fg-1">
                                {plan.name}
                              </span>
                              {plan.badge ? (
                                <Badge
                                  variant="secondary"
                                  className="rounded-full text-[11px]"
                                >
                                  {plan.badge}
                                </Badge>
                              ) : null}
                            </div>
                            <div className="mt-2 flex items-baseline justify-between">
                              <span className="font-mono text-2xl font-bold tracking-tight text-fg-1">
                                ${plan.quotaUsd.toFixed(2)}
                              </span>
                              <span className="font-mono text-sm font-semibold text-fg-1">
                                ¥{plan.amount}
                              </span>
                            </div>
                            {plan.description ? (
                              <p className="mt-2 text-xs leading-relaxed text-fg-2">
                                {plan.description}
                              </p>
                            ) : null}
                          </div>

                          <Button
                            type="button"
                            className="mt-4 w-full rounded-full"
                            size="sm"
                            disabled={disabled}
                            onClick={() => void handleBuyPlan(plan)}
                          >
                            {busy ? (
                              <>
                                <RefreshCw className="me-1.5 h-3.5 w-3.5 animate-spin" />
                                创建订单中...
                              </>
                            ) : (
                              `购买 ¥${plan.amount}`
                            )}
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )
          ) : loadingOrders && orders.length === 0 ? (
            <div className="flex items-center justify-center py-12 text-sm text-fg-2">
              <RefreshCw className="me-2 h-4 w-4 animate-spin" />
              正在加载充值记录...
            </div>
          ) : orders.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border py-10 text-center text-sm text-fg-2">
              暂无购买记录
            </div>
          ) : (
            <div className="space-y-2">
              {orders.map((ord) => (
                <div
                  key={ord.orderNo}
                  className="flex flex-col gap-2 rounded-lg border border-border bg-subtle/30 px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-fg-1">
                        {ord.planName}
                      </span>
                      <span className="text-xs font-semibold text-primary">
                        +${ord.quotaUsd.toFixed(2)}
                      </span>
                      <span className="text-xs text-fg-2">¥{ord.amount}</span>
                      {orderBadge(ord)}
                    </div>
                    <div className="mt-1 truncate font-mono text-[11px] text-fg-2">
                      {ord.orderNo} · {formatDate(ord.createdAt)}
                    </div>
                  </div>
                  {ord.fulfillStatus !== "fulfilled" ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={checkingOrderNo === ord.orderNo}
                      onClick={() =>
                        void handleCheckOrderNow(ord.orderNo, true)
                      }
                    >
                      <RefreshCw
                        className={`me-1 h-3 w-3 ${
                          checkingOrderNo === ord.orderNo ? "animate-spin" : ""
                        }`}
                      />
                      检查状态
                    </Button>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </div>

        <DialogFooter className="border-t border-border">
          <span className="me-auto text-[11px] text-fg-2">
            提示：Codex 美元额度与画布积分相互独立，按实际调用 Token 扣费
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
