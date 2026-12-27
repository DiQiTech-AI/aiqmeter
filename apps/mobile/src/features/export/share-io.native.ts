import { Share } from "react-native";
import type { ShareIoResult } from "./share-io-types";

export type { ShareIoResult } from "./share-io-types";

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    const result = await Share.share({
      title: "AIQMeter 导出内容",
      message: text,
    });
    return result.action === Share.sharedAction;
  } catch {
    return false;
  }
}

export async function downloadOrShareText(
  filename: string,
  content: string,
  _mimeType: string,
): Promise<ShareIoResult> {
  try {
    const result = await Share.share({
      title: filename,
      message: content,
    });
    if (result.action === Share.sharedAction) {
      return {
        ok: true,
        method: "native_share",
        message: `已调起系统分享（${filename}）`,
      };
    }
    return {
      ok: false,
      method: "native_share",
      message: "已取消系统分享。",
    };
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : "未知错误";
    return {
      ok: false,
      method: "native_share",
      message: `系统分享失败：${detail}`,
    };
  }
}
