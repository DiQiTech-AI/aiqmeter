import type { ShareIoResult } from "./share-io-types";

export type { ShareIoResult } from "./share-io-types";

function fallbackCopyWithTextarea(text: string): boolean {
  if (typeof document === "undefined" || !document.body) {
    return false;
  }

  let textarea: HTMLTextAreaElement | null = null;
  try {
    textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.top = "-9999px";
    textarea.style.left = "-9999px";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const copied = document.execCommand("copy");
    return copied === true;
  } catch {
    return false;
  } finally {
    if (textarea && textarea.parentNode) {
      textarea.parentNode.removeChild(textarea);
    }
  }
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof window === "undefined") {
    return false;
  }

  try {
    if (
      typeof navigator !== "undefined" &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === "function"
    ) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy execCommand fallback
  }

  return fallbackCopyWithTextarea(text);
}

export async function downloadOrShareText(
  filename: string,
  content: string,
  mimeType: string,
): Promise<ShareIoResult> {
  if (
    typeof window === "undefined" ||
    typeof document === "undefined" ||
    !document.body ||
    typeof Blob === "undefined" ||
    typeof URL === "undefined" ||
    typeof URL.createObjectURL !== "function"
  ) {
    return {
      ok: false,
      method: "unavailable",
      message: "当前运行环境不支持浏览器文件下载。",
    };
  }

  let objectUrl: string | null = null;
  let anchor: HTMLAnchorElement | null = null;

  try {
    const blob = new Blob([content], { type: mimeType });
    objectUrl = URL.createObjectURL(blob);
    anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = filename;
    anchor.rel = "noopener noreferrer";
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();

    const revokeTarget = objectUrl;
    setTimeout(() => {
      try {
        URL.revokeObjectURL(revokeTarget);
      } catch {
        // Ignore cleanup errors
      }
    }, 1000);

    return {
      ok: true,
      method: "web_download",
      message: `已开始下载 ${filename}`,
    };
  } catch (error: unknown) {
    if (objectUrl) {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // Ignore cleanup errors
      }
    }
    const detail = error instanceof Error ? error.message : "未知错误";
    return {
      ok: false,
      method: "web_download",
      message: `下载失败：${detail}`,
    };
  } finally {
    if (anchor && anchor.parentNode) {
      anchor.parentNode.removeChild(anchor);
    }
  }
}
