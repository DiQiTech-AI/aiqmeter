# AIQMeter App Store & Google Play 发布提审清单

本清单汇总了 `AIQMeter`（`com.aiqmeter.app`）提交 Apple App Store 与 Google Play 所需的账号准备、构建命令与表单填写参考。

---

## 1. 商店元数据与合规链接

| 字段 | 建议填写值 |
| --- | --- |
| App Name | `AIQMeter` |
| Subtitle / Short Description | `AI Model Speed & IQ Benchmark` / `AI 模型速度与智商综合跑分仪` |
| Bundle ID / Application ID | `com.aiqmeter.app` |
| Primary Category | Developer Tools / Utilities（开发者工具 / 实用工具） |
| Privacy Policy URL | `https://github.com/DiQiTech-AI/aiqmeter/blob/main/docs/PRIVACY_POLICY.md` |
| Support URL | `https://github.com/DiQiTech-AI/aiqmeter/blob/main/docs/SUPPORT.md` |
| Age Rating | `4+` (iOS) / `Everyone` (Google Play) |
| App Privacy / Data Safety | **Data Not Collected（不收集任何用户数据）**；无广告、无追踪 |

---

## 2. Apple App Store Connect 提审说明（防 2.1 拒审）

在 **App Review Information → Notes** 中建议附以下说明：

> AIQMeter is a local-first AI model benchmark utility (BYOK: Bring Your Own API Key). No account login is required.  
> To test all dashboards, charts, reports, side-by-side comparison, and export cards immediately without an API key, tap **"载入示例评测数据"** on the Home screen.  
> Users may also enter their own OpenAI, Anthropic, Google Gemini, DeepSeek, or custom OpenAI-compatible API key; keys are stored exclusively in Apple Keychain (`expo-secure-store`) and sent only to the endpoint configured by the user.

---

## 3. 正式包构建命令

### 方式 A：使用 EAS Build（推荐，云端签名打包）
```bash
npm install -g eas-cli
cd apps/mobile
eas login
eas build:configure

# iOS 正式发布包（.ipa，自动递增 buildNumber）
eas build --platform ios --profile production

# Android 正式发布包（.aab，Google Play 必需）
eas build --platform android --profile production

# Android 真机测试安装包（.apk）
eas build --platform android --profile preview
```

### 方式 B：本机原生签名构建
- **iOS**：运行 `npm exec --workspace apps/mobile -- expo prebuild --platform ios --clean`，用 Xcode 打开 `apps/mobile/ios/AIQMeter.xcworkspace`，选择正式 Team 证书后执行 `Product → Archive → Distribute App → App Store Connect`。
- **Android**：生成正式 Upload Keystore（`keytool -genkeypair`），在 `apps/mobile/android/gradle.properties` 配置正式签名，再执行 `./gradlew bundleRelease` 生成 `.aab`。

---

## 4. 上架前最终核验
- [x] 原创 `AIQMeter` 图标（iOS 1024×1024 无 Alpha 通道；Android Adaptive Icon + Monochrome；启动屏）
- [x] 已清除所有 Expo 模板素材与开发态 `smoke` / `MVP 暂未开放` 文案
- [x] 已内置只读 **Demo 示例评测数据**（支持无 Key 完整体验仪表盘、5 维雷达、双模型对比与导出分享）
- [x] `app.config.ts` 已配置 `ITSAppUsesNonExemptEncryption: false`、`privacyManifests`、`supportsTablet: false` 与 `android.blockedPermissions`
- [x] `eas.json`、`docs/PRIVACY_POLICY.md`、`docs/SUPPORT.md` 已就绪
- [ ] Apple Developer Program（$99/年）与 Google Play Console（$25）账号就绪
- [ ] 在真实 iPhone / Android 手机上安装 Release 包完成一轮完整手势与截屏采集（App Store 6.9"/6.5" 截图、Google Play 截图 + 1024×500 Feature Graphic）
- [ ] Google Play 个人开发者新号需完成 12 名测试员连续 14 天封闭测试
