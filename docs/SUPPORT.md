# AIQMeter Support / 技术支持

**App Name**: AIQMeter (`ai.diqitech.aiqmeter`)  
**Repository**: https://github.com/DiQiTech-AI/aiqmeter  
**Support Email**: bladebai@gmail.com  

## Quick Start / 快速上手

1. **Try Without an API Key (Demo Mode)**  
   Open **AIQMeter** and tap **"载入示例评测数据"** on the Home screen (or Reports screen) to explore a full eligible AIQ gauge, 5-dimension radar chart, side-by-side comparison, and shareable export cards immediately.
2. **Test Your Own Models**  
   Go to **模型与接口配置 (Providers)** → choose OpenAI, Anthropic Claude, Google Gemini, DeepSeek, or any OpenAI-Compatible endpoint → enter your API Key (stored locally in iOS Keychain / Android Keystore) → tap **"一键连通性测试"**.
3. **Run Benchmarks & Compare**  
   Go to **开始性能与智商跑分 (Benchmark)** to measure TTFT, throughput, total latency, and 5-dimension AIQ scores, then view reports or compare 2+ models side by side.

## Frequently Asked Questions / 常见问题

- **Where are my API keys stored?**  
  Strictly on your device using Apple Keychain (iOS) or Android Keystore (Android). On Web, keys remain in active tab memory only and clear on refresh.
- **Why does a thinking/reasoning model show `Throughput: N/A`?**  
  To keep throughput comparisons fair (ADR-004), provider usage counts that bundle hidden reasoning tokens together with visible output tokens are excluded from visible-token throughput aggregation rather than mixing incompatible token definitions.
- **How do I report a bug or request a feature?**  
  Email **bladebai@gmail.com** or open an issue at https://github.com/DiQiTech-AI/aiqmeter/issues.
