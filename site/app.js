(function () {
  "use strict";

  var COPY_TIMEOUT_MS = 1800;

  var TRANSLATIONS = {
    en: {
      pageTitle: "AIQMeter — Cross-Platform AI Model Speed & IQ Benchmark Instrument",
      "brand.parent": "by DiQi Tech",
      "nav.features": "Features",
      "nav.showcase": "Showcase",
      "nav.quickstart": "Quick Start",
      "nav.docs": "Docs",
      "lang.aria": "Switch language to Chinese",
      "hero.badge": "v1.0.0 · iOS · Android · Web",
      "hero.title": "Measure AI speed and intelligence with objective rigor.",
      "hero.subtitle":
        "Cross-platform AI performance and IQ benchmarking across iOS, Android, and Web. Measure real streaming TTFT, visible-token throughput, and P95 latency alongside a transparent 5-dimension AIQ rubric — with local-only key isolation, built-in Demo Mode, and fair ADR-002 multi-model comparison.",
      "hero.ctaWebApp": "Launch Web App",
      "hero.ctaGithub": "View on GitHub",
      "hero.ctaQuickstart": "Quick Start",
      "hero.ctaArch": "Architecture Spec",
      "hero.pillLocal": "Local-First · Zero Key Upload",
      "hero.shotAria": "Inspect AIQMeter Evaluation Report Dashboard",
      "features.eyebrow": "Core Capabilities",
      "features.title": "Precision instrumentation for comparing cloud and local LLMs.",
      "features.lead":
        "AIQMeter isolates its pure TypeScript benchmarking core from UI rendering so every latency sample, token count, and AIQ score is deterministic, auditable, and comparable.",
      "features.c1.title": "Streaming Speed & Stability Metrics",
      "features.c1.body":
        "Accurately captures monotonic-clock TTFT (explicitly excluding hidden reasoning tokens), visible-output throughput (tokens/s), total latency, and multi-round Mean / P95 — with resilient checkpointing, backoff retry, and resume on 429 / timeout interrupts.",
      "features.c2.title": "5-Dimension AIQ Intelligence Rubric",
      "features.c2.body":
        "Built-in standardized benchmark suite (aiqmeter-default-v1) spanning Logic & Reasoning, Mathematics, Coding, Instruction Following, and Factuality/Anti-Hallucination — combining strict objective verifiers with consent-gated LLM-as-a-Judge and offline regrade_only.",
      "features.c3.title": "ADR-002 Fair Multi-Model Comparison",
      "features.c3.body":
        "Overlay two or more runs on a colorblind-safe 5-dimension radar and performance bar chart only when dataset version, rounds, generation parameters, and scoring eligibility match — preventing misleading apples-to-oranges rankings.",
      "features.c4.title": "Local-First Privacy & Decoupled Core",
      "features.c4.body":
        "API keys stay on your device (Apple Keychain / Android Keystore on mobile; volatile memory-only on Web), with optional self-hosted Cloudflare Worker CORS proxy, secret-redacted JSON/Markdown exports, and an 80-test pure TypeScript @aiqmeter/core engine.",
      "showcase.eyebrow": "Live Interface Showcase",
      "showcase.title": "One codebase across Web, iOS, and Android.",
      "showcase.lead":
        "Every screen below is captured directly from AIQMeter running live on Chrome, iOS 27.3 Simulator, and Android 37 Release APK — click any card to inspect full resolution.",
      "showcase.c1.aria": "Inspect Multi-Model Radar Comparison",
      "showcase.c1.tag": "Fair Comparison",
      "showcase.c1.title": "Overlaid 5-Dimension Radar & ADR-002 Guard",
      "showcase.c1.desc":
        "Compare multiple runs side by side with distinct color and stroke styles, explicit low-sample P95 badges, and strict comparability verification.",
      "showcase.c2.aria": "Inspect Real-Time Benchmark Workbench",
      "showcase.c2.tag": "Live Telemetry",
      "showcase.c2.title": "Streaming Benchmark & Checkpoint Workbench",
      "showcase.c2.desc":
        "Watch live progress, TTFT, throughput, and structured grading events across quick 1x or multi-round 3x/5x runs — with safe pause/resume and regrade_only recovery.",
      "showcase.c3.aria": "Inspect Multi-Provider Configuration and Connectivity Probe",
      "showcase.c3.tag": "Multi-Provider",
      "showcase.c3.title": "Cloud, Local oMLX & One-Click Connectivity Probe",
      "showcase.c3.desc":
        "Configure OpenAI, Anthropic Claude, Google Gemini, DeepSeek, or custom OpenAI-Compatible servers (including local oMLX / Ollama) with optional CORS proxy routing.",
      "showcase.c4.aria": "Inspect Native iOS and Android Builds",
      "showcase.c4.tag": "Native Mobile",
      "showcase.c4.title": "Native iOS & Android Apps (Hermes + SQLite)",
      "showcase.c4.desc":
        "Built with React Native, Expo Router, Tamagui v6, expo-sqlite, and expo-secure-store — verified on both iOS Simulator and R8-minified Android Release APK with built-in Demo Mode.",
      "qs.eyebrow": "Quick Start",
      "qs.title": "Run Web, iOS, Android, or the Core test suite in 3 steps.",
      "qs.lead":
        "Requires Node.js 20+ and npm workspaces. No API key is needed to explore the built-in Demo Mode; add any cloud or local OpenAI-compatible endpoint when ready.",
      "qs.s1.title": "Clone and install workspace dependencies",
      "qs.s1.desc":
        "Installs @aiqmeter/core, the Expo cross-platform app, and the optional Cloudflare Worker CORS proxy.",
      "qs.s2.title": "Verify @aiqmeter/core and launch Web",
      "qs.s2.desc":
        "Runs 80 core unit tests, 14 proxy contract tests, strict TypeScript checks, and starts Expo Web locally.",
      "qs.s3.title": "Run on iOS / Android or deploy the CORS proxy",
      "qs.s3.desc":
        "Build native apps locally with Xcode / Android Studio or deploy the zero-dependency Cloudflare Worker proxy for browser direct calls.",
      "qs.copy": "Copy",
      "qs.copied": "Copied!",
      "footer.tagline":
        "Cross-platform AI performance & 5-dimension IQ benchmark instrument for iOS, Android, and Web.",
      "footer.copyright": "© 2026 DiQi Tech. Built with @aiqmeter/core.",
      "footer.colProject": "Project",
      "footer.webApp": "Web App (aiqmeter.diqitech.ai)",
      "footer.github": "GitHub Repository",
      "footer.release": "Release v1.0.0 (Android APK)",
      "footer.privacy": "Privacy Policy",
      "footer.support": "Support & FAQ",
      "footer.colDocs": "Documentation",
      "footer.arch": "Architecture Spec",
      "footer.releaseChecklist": "Store Release Checklist",
      "footer.proxy": "Web CORS Proxy",
      "footer.colEcosystem": "Ecosystem",
      "lightbox.close": "Close preview"
    },
    zh: {
      pageTitle: "AIQMeter — 跨平台 AI 模型性能与智商综合跑分仪",
      "brand.parent": "DiQi Tech 出品",
      "nav.features": "核心能力",
      "nav.showcase": "实机界面",
      "nav.quickstart": "快速上手",
      "nav.docs": "文档",
      "lang.aria": "切换语言为英文",
      "hero.badge": "v1.0.0 · iOS · Android · Web 三端就绪",
      "hero.title": "客观量化大模型速度与智商的综合跑分仪。",
      "hero.subtitle":
        "一套代码覆盖 iOS、Android 与 Web 的跨平台 AI 模型性能与智商评测仪。通过真实流式测速精准采集 TTFT、可见输出吞吐与 P95 延迟，结合公开透明的 5 维 AIQ 题库与双轨判分机制——纯本地密钥隔离、内置零门槛示例报告，支持 ADR-002 同口径多模型横向对比。",
      "hero.ctaWebApp": "打开 Web 版",
      "hero.ctaGithub": "前往 GitHub",
      "hero.ctaQuickstart": "快速上手",
      "hero.ctaArch": "架构设计文档",
      "hero.pillLocal": "本地优先 · 零云端密钥上传",
      "hero.shotAria": "查看大图：AIQMeter 评测报告总览",
      "features.eyebrow": "核心能力",
      "features.title": "面向云端与本地大模型的精密评测仪器。",
      "features.lead":
        "AIQMeter 将纯 TypeScript 评测内核与 UI 渲染彻底解耦，确保每一次延迟采样、Token 统计与 AIQ 评分都可复现、可审计、可公平对比。",
      "features.c1.title": "精准流式测速与稳定性统计",
      "features.c1.body":
        "基于单调时钟精准记录首字延迟 TTFT（严格排除隐藏思考 Token 干扰）、可见输出吞吐（tokens/s）、总耗时及多轮均值 / P95；内置断点续跑与指数退避重试，从容应对 429 限流与超时中断。",
      "features.c2.title": "5 维 AIQ 智商评测与双轨判分",
      "features.c2.body":
        "内置标准化 5 维题库（aiqmeter-default-v1），覆盖逻辑推理、数学计算、编程代码、指令遵循与事实抗幻觉；客观题自动精确校验，开放题支持显式授权的 LLM-as-a-Judge 裁判与离线仅重判（regrade_only）。",
      "features.c3.title": "ADR-002 同口径公平横向对比",
      "features.c3.body":
        "严格校验题库版本、题目集合、轮次、生成参数与评分合格状态，满足公平前提时方可叠加色盲友好的 5 维能力雷达与性能柱状图，杜绝不同口径强行排名的误导。",
      "features.c4.title": "纯本地密钥隔离与解耦内核",
      "features.c4.body":
        "移动端密钥经 Apple Keychain / Android Keystore 硬件级加密存储，Web 端仅驻留页面内存；附带自托管 Cloudflare Worker CORS 代理、二次脱敏 JSON/Markdown 导出与 80 项核心单测保障。",
      "showcase.eyebrow": "实机界面预览",
      "showcase.title": "一套代码，真实跑通 Web、iOS 与 Android。",
      "showcase.lead":
        "以下界面均直接截取自 Chrome、iOS 27.3 模拟器与 Android 37 正式版 APK 的真实运行画面——点击任意卡片可放大查看细节。",
      "showcase.c1.aria": "查看大图：多模型横向对比雷达图",
      "showcase.c1.tag": "公平横向对比",
      "showcase.c1.title": "5 维叠加雷达与 ADR-002 可比性校验",
      "showcase.c1.desc":
        "以高对比色板与实线/虚线区分多模型能力轮廓，自动标注低样本 P95 提示并严格把关同口径对比规则。",
      "showcase.c2.aria": "查看大图：实时跑分工作台",
      "showcase.c2.tag": "实时遥测",
      "showcase.c2.title": "流式跑分与断点续跑工作台",
      "showcase.c2.desc":
        "支持 1x 快速与 3x/5x 多轮模式，实时呈现流式进度、TTFT、吞吐指标与结构化事件时间线，支持安全中断与仅重判分恢复。",
      "showcase.c3.aria": "查看大图：模型与接口配置",
      "showcase.c3.tag": "多服务商接入",
      "showcase.c3.title": "云端、本地 oMLX 与一键连通性诊断",
      "showcase.c3.desc":
        "开箱支持 OpenAI、Anthropic Claude、Google Gemini、DeepSeek 及任意 OpenAI-Compatible（含本地 oMLX / Ollama），并支持可选 CORS 代理转发。",
      "showcase.c4.aria": "查看大图：iOS 与 Android 原生界面",
      "showcase.c4.tag": "原生移动端",
      "showcase.c4.title": "iOS & Android 原生应用（Hermes + SQLite）",
      "showcase.c4.desc":
        "基于 React Native、Expo Router、Tamagui v6、expo-sqlite 与 expo-secure-store 构建，已完成 iOS 模拟器与 Android Release APK 实机验证，并内置零门槛示例模式。",
      "qs.eyebrow": "快速上手",
      "qs.title": "三步运行 Web、iOS、Android 与核心测试套件。",
      "qs.lead":
        "环境要求：Node.js 20+ 与 npm workspaces。无需 API Key 即可一键体验内置示例报告；准备好密钥后随时接入任意云端或本地模型。",
      "qs.s1.title": "克隆仓库并安装 Workspace 依赖",
      "qs.s1.desc":
        "一键安装 @aiqmeter/core 核心评测层、Expo 跨平台应用以及可选的 Cloudflare Worker CORS 代理。",
      "qs.s2.title": "验证核心评测引擎并启动 Web 端",
      "qs.s2.desc":
        "运行 80 项核心单测、14 项代理契约测试与严格 TypeScript 校验，随后在本地启动 Expo Web。",
      "qs.s3.title": "运行 iOS / Android 原生版或部署 CORS 代理",
      "qs.s3.desc":
        "使用本机 Xcode / Android Studio 编译运行原生客户端，或一键部署零依赖 Cloudflare Worker 转发代理。",
      "qs.copy": "复制",
      "qs.copied": "已复制",
      "footer.tagline":
        "面向 iOS、Android 与 Web 的跨平台 AI 模型性能与 5 维智商综合评测仪。",
      "footer.copyright": "© 2026 DiQi Tech. 基于 @aiqmeter/core 构建。",
      "footer.colProject": "项目",
      "footer.webApp": "在线 Web 版 (aiqmeter.diqitech.ai)",
      "footer.github": "GitHub 仓库",
      "footer.release": "v1.0.0 发布与 Android APK",
      "footer.privacy": "隐私政策",
      "footer.support": "技术支持与 FAQ",
      "footer.colDocs": "文档",
      "footer.arch": "架构设计规格",
      "footer.releaseChecklist": "商店上架清单",
      "footer.proxy": "Web CORS 代理",
      "footer.colEcosystem": "生态",
      "lightbox.close": "关闭预览"
    }
  };

  var currentLang = "en";

  function applyLanguage(lang) {
    var dict = TRANSLATIONS[lang] || TRANSLATIONS.en;
    currentLang = lang === "zh" ? "zh" : "en";

    document.documentElement.setAttribute("lang", currentLang === "zh" ? "zh-CN" : "en");
    document.title = dict.pageTitle;

    var textNodes = document.querySelectorAll("[data-i18n]");
    for (var i = 0; i < textNodes.length; i += 1) {
      var el = textNodes[i];
      var key = el.getAttribute("data-i18n");
      if (key && Object.prototype.hasOwnProperty.call(dict, key)) {
        el.textContent = dict[key];
      }
    }

    var ariaNodes = document.querySelectorAll("[data-i18n-aria]");
    for (var j = 0; j < ariaNodes.length; j += 1) {
      var ariaEl = ariaNodes[j];
      var ariaKey = ariaEl.getAttribute("data-i18n-aria");
      if (ariaKey && Object.prototype.hasOwnProperty.call(dict, ariaKey)) {
        ariaEl.setAttribute("aria-label", dict[ariaKey]);
      }
    }

    var altAttr = currentLang === "zh" ? "data-alt-zh" : "data-alt-en";
    var imgs = document.querySelectorAll("[data-alt-en][data-alt-zh]");
    for (var k = 0; k < imgs.length; k += 1) {
      var img = imgs[k];
      var nextAlt = img.getAttribute(altAttr);
      if (nextAlt) {
        img.setAttribute("alt", nextAlt);
      }
    }

    var enOpt = document.querySelector(".lang-en");
    var zhOpt = document.querySelector(".lang-zh");
    if (enOpt && zhOpt) {
      enOpt.classList.toggle("is-active", currentLang === "en");
      zhOpt.classList.toggle("is-active", currentLang === "zh");
    }
  }

  function copyText(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      return navigator.clipboard.writeText(text);
    }
    return new Promise(function (resolve, reject) {
      var textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      try {
        var ok = document.execCommand("copy");
        document.body.removeChild(textarea);
        if (ok) {
          resolve();
        } else {
          reject(new Error("copy command failed"));
        }
      } catch (err) {
        document.body.removeChild(textarea);
        reject(err);
      }
    });
  }

  function setupCopyButtons() {
    var buttons = document.querySelectorAll(".copy-btn[data-copy-target]");
    for (var i = 0; i < buttons.length; i += 1) {
      (function (btn) {
        var timerId = null;
        btn.addEventListener("click", function () {
          var targetId = btn.getAttribute("data-copy-target");
          var codeEl = targetId ? document.getElementById(targetId) : null;
          if (!codeEl) {
            return;
          }
          var content = codeEl.textContent || "";
          copyText(content)
            .then(function () {
              var dict = TRANSLATIONS[currentLang] || TRANSLATIONS.en;
              btn.textContent = dict["qs.copied"];
              btn.classList.add("is-copied");
              if (timerId) {
                window.clearTimeout(timerId);
              }
              timerId = window.setTimeout(function () {
                var latestDict = TRANSLATIONS[currentLang] || TRANSLATIONS.en;
                btn.textContent = latestDict["qs.copy"];
                btn.classList.remove("is-copied");
                timerId = null;
              }, COPY_TIMEOUT_MS);
            })
            .catch(function () {
              // Clipboard unavailable; leave button state unchanged.
            });
        });
      })(buttons[i]);
    }
  }

  function setupLightbox() {
    var lightbox = document.getElementById("lightbox");
    var lightboxImg = document.getElementById("lightbox-img");
    var lightboxCaption = document.getElementById("lightbox-caption");
    var closeBtn = document.getElementById("lightbox-close");
    if (!lightbox || !lightboxImg || !lightboxCaption || !closeBtn) {
      return;
    }

    function openLightbox(imgEl) {
      var src = imgEl.getAttribute("src");
      var alt = imgEl.getAttribute("alt") || "";
      if (!src) {
        return;
      }
      lightboxImg.setAttribute("src", src);
      lightboxImg.setAttribute("alt", alt);
      lightboxCaption.textContent = alt;
      lightbox.classList.add("is-open");
      lightbox.setAttribute("aria-hidden", "false");
    }

    function closeLightbox() {
      lightbox.classList.remove("is-open");
      lightbox.setAttribute("aria-hidden", "true");
    }

    var triggers = document.querySelectorAll("[data-zoom-trigger]");
    for (var i = 0; i < triggers.length; i += 1) {
      triggers[i].addEventListener("click", function (event) {
        var img = event.currentTarget.querySelector("img");
        if (img) {
          openLightbox(img);
        }
      });
    }

    closeBtn.addEventListener("click", closeLightbox);
    lightbox.addEventListener("click", function (event) {
      if (event.target && event.target.getAttribute("data-lightbox-close") === "true") {
        closeLightbox();
      }
    });

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && lightbox.classList.contains("is-open")) {
        closeLightbox();
      }
    });
  }

  function init() {
    var langBtn = document.getElementById("lang-toggle");
    if (langBtn) {
      langBtn.addEventListener("click", function () {
        applyLanguage(currentLang === "en" ? "zh" : "en");
      });
    }
    setupCopyButtons();
    setupLightbox();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
