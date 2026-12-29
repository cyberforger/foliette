import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { tr } from "./locale";

type Offer = [string, string | null, boolean];
export function ManualUpdate({ prepare }: { prepare: () => boolean }) {
  const [enabled, enable] = useState(false);
  const [offer, setOffer] = useState<Offer | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, report] = useState("");
  useEffect(() => {
    let alive = true;
    void invoke<boolean>("update_enabled")
      .then(async (ok) => {
        if (!ok || !alive) return;
        const info = await invoke<Offer | null>("manual_update", {
          action: "status",
        });
        if (alive) {
          enable(true);
          setOffer(info);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  async function run(action: "check" | "download" | "install") {
    if (busy) return;
    if (action === "install" && !prepare()) {
      report(tr("请先保存批注并关闭其他窗口。"));
      return;
    }
    setBusy(true);
    report(
      action === "check"
        ? tr("正在检查…")
        : action === "download"
          ? tr("正在下载并验证签名…")
          : "",
    );
    try {
      const info = await invoke<Offer | null>("manual_update", { action });
      setOffer(info);
      report(
        info ? (info[2] ? tr("已验证，可稍后安装。") : "") : tr("未发现新版本"),
      );
    } catch (e) {
      report(
        e === "windows"
          ? tr("请先保存批注并关闭其他窗口。")
          : action === "download"
            ? tr("下载或签名验证失败，未安装。")
            : action === "install"
              ? tr("安装未能启动。")
              : tr("无法检查更新，请稍后重试。"),
      );
    } finally {
      setBusy(false);
    }
  }
  if (!enabled) return <p>{tr("此构建使用手动更新。")}</p>;
  return (
    <section className="manual-update">
      {offer && (
        <>
          <strong>Foliette {offer[0]}</strong>
          <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
            {offer[1]}
          </p>
        </>
      )}
      <p role="status">{message}</p>
      <button
        className="css-pick"
        disabled={busy}
        onClick={() =>
          void run(offer ? (offer[2] ? "install" : "download") : "check")
        }
      >
        {offer
          ? offer[2]
            ? tr("安装并重启")
            : tr("下载安装包")
          : tr("检查更新")}
      </button>
      {offer && (
        <button
          disabled={busy}
          onClick={() => {
            setOffer(null);
            report("");
          }}
        >
          {tr("稍后")}
        </button>
      )}
    </section>
  );
}
