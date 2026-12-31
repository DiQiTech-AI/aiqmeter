# AIQMeter App Store & Google Play 发布提审清单（个人开发者双端版）

本清单汇总了 `AIQMeter`（`com.aiqmeter.app`）在 **Apple 个人开发者号 + Google Play 个人开发者号** 下同步推进上架的标准流程、商店表单、签名命令与审核说明。

---

## 1. 推荐发布节奏（双个人号最优顺序）

1. **Day 1 同步开启 Google Play 14 天封闭测试（Closed Testing）**
   - Google Play 2023.11 之后注册的个人号必须先完成 **≥12 名测试员连续 14 天封闭测试**，才能申请 Production 正式发布。
   - Day 1 先上传正式签名的 `.aab` 到 Google Play **Closed testing** 轨道，拉入 12 位测试员（可用 Gmail 邮件列表或 Google Group）开始 14 天倒计时。
2. **Day 1–2 提审 Apple App Store（最快先公开上线）**
   - Apple 无 14 天封闭测试门槛，通常 **24–48 小时** 出审核结果。
   - 审核通过后即可在 `https://diqitech.ai/aiqmeter/` 挂上正式 App Store 下载链接，同时等待 Google Play 14 天倒计时结束后转正式发布。

---

## 2. 商店元数据与合规链接

| 字段 | 建议填写值 |
| --- | --- |
| App Name | `AIQMeter` |
| Subtitle / Short Description | `AI Model Speed & IQ Benchmark` / `AI 模型速度与智商综合跑分仪` |
| Bundle ID / Application ID | `com.aiqmeter.app`（若商店已被占用，请在 `apps/mobile/app.config.ts` 改为 `ai.diqitech.aiqmeter`） |
| Primary Category | Developer Tools / Utilities（开发者工具 / 实用工具） |
| Privacy Policy URL | `https://diqitech.ai/aiqmeter/privacy.html` |
| Support URL | `https://diqitech.ai/aiqmeter/support.html` |
| Marketing URL | `https://diqitech.ai/aiqmeter/` |
| Age Rating | `4+` (iOS) / `Everyone` (Google Play) |
| App Privacy / Data Safety | **Data Not Collected（不收集任何用户数据）**；无广告、无追踪 |

---

## 3. Apple App Store Connect 提审说明（防 2.1 拒审）

在 **App Review Information → Notes** 中直接粘贴以下英文说明：

> AIQMeter is a local-first AI model speed and intelligence benchmark utility (BYOK: Bring Your Own API Key). No account login or subscription is required.  
> The app automatically follows the device system language (English on English devices; switchable anytime via the top-right `EN / 中文` button).  
> To immediately explore all dashboards, gauges, 5-dimension radar charts, per-case audit transcripts, multi-model side-by-side comparison, and share cards without entering an API key, tap **"Load Demo Data (No API Key)"** on the Home screen.  
> Reviewers with an API key may also select any of the 12 built-in providers (OpenAI, Anthropic Claude, Google Gemini, DeepSeek, etc.) under **Models & Providers**, paste their key, and tap **Save & Quick Test**. API keys are stored exclusively in Apple Keychain (`expo-secure-store`) and sent only to the endpoint configured by the user.

---

## 4. 正式包构建命令

### 方式 A：EAS Build 云端自动托管正式签名（最省心，推荐）
```bash
npm install -g eas-cli
cd apps/mobile
eas login
eas build:configure

# iOS 正式发布包（.ipa，自动管理证书与递增 buildNumber）
eas build --platform ios --profile production
eas submit --platform ios --profile production

# Android 正式发布包（.aab，Google Play 必需）
eas build --platform android --profile production
```

### 方式 B：本机原生签名构建

#### Android `.aab`（Google Play）
1. 首次生成并妥善备份 Upload Keystore（**切勿提交到 Git**）：
```bash
keytool -genkeypair -v -storetype PKCS12 \
  -keystore ~/aiqmeter-upload-key.keystore \
  -alias aiqmeter-upload \
  -keyalg RSA -keysize 2048 -validity 10000
```
2. 使用正式签名构建多架构 `.aab`：
```bash
AIQMETER_UPLOAD_STORE_FILE=~/aiqmeter-upload-key.keystore \
AIQMETER_UPLOAD_KEY_ALIAS=aiqmeter-upload \
AIQMETER_UPLOAD_STORE_PASSWORD='<your-store-password>' \
AIQMETER_UPLOAD_KEY_PASSWORD='<your-key-password>' \
JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home \
ANDROID_HOME=~/Library/Android/sdk \
./apps/mobile/android/gradlew -p apps/mobile/android --no-daemon bundleRelease
```
产物位于 `apps/mobile/android/app/build/outputs/bundle/release/app-release.aab`。

#### iOS `.ipa`（App Store Connect）
1. 同步原生工程：
```bash
npm exec --workspace apps/mobile -- expo prebuild --platform ios --clean
```
2. 用 Xcode 打开 `apps/mobile/ios/AIQMeter.xcworkspace` → 在 Signing & Capabilities 选择你的 Apple 个人开发者 Team → 顶部目标选 **Any iOS Device (arm64)** → 菜单 `Product → Archive` → `Distribute App → App Store Connect`。

---

## 5. 上架前核验清单
- [x] 原创 `AIQMeter` 图标（iOS 1024×1024 无 Alpha；Android Adaptive Icon + Monochrome；启动屏）
- [x] 系统语言自动适配（英文设备自动进入英文界面，支持 `EN / 中文` 随时切换并本地持久化）
- [x] 全页面、图表、分享卡及报错诊断全量中英文双语覆盖
- [x] 独立官网合规页上线：`https://diqitech.ai/aiqmeter/privacy.html` 与 `https://diqitech.ai/aiqmeter/support.html`
- [x] 内置只读 **Demo Mode**（无 Key 完整体验仪表盘、5 维雷达、双模型对比与导出分享）
- [x] `app.config.ts` 已配置 `ITSAppUsesNonExemptEncryption: false`、`privacyManifests`、`supportsTablet: false` 与 `android.blockedPermissions`
- [x] Android `build.gradle` 已支持 `AIQMETER_UPLOAD_*` 正式 Upload Keystore 签名与资源压缩（`shrinkResources`）
- [ ] 在真实 iPhone / Android 手机上核验手势并采集商店截图（App Store 6.9"/6.5"；Google Play 截图 + `1024×500` Feature Graphic）
- [ ] 上传 `.aab` 到 Google Play 开启 12 人 14 天封闭测试，同时上传 `.ipa` 提审 Apple App Store
