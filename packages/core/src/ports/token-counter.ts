import type { ProviderSnapshot } from "../types/provider";
import type { TokenCounts } from "../types/run";

export interface TokenCounterPort {
  countOutputTokens(
    text: string,
    provider: ProviderSnapshot,
  ): Promise<TokenCounts> | TokenCounts;
}
