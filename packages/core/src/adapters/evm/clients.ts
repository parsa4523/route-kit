import { createPublicClient, fallback, http } from "viem";
import type { Chain, PublicClient, Transport } from "viem";
import { arbitrum, base, mainnet, optimism } from "viem/chains";

import { PUBLIC_RPC_URLS } from "../../data/evm-config";
import type { AdapterHealthStatus, EvmChainId } from "../../types";
import { CircuitBreaker } from "../circuit-breaker";

const VIEM_CHAINS: Record<EvmChainId, Chain> = {
  ethereum: mainnet,
  arbitrum,
  base,
  optimism,
};

export type EvmTransportFactory = (
  chain: EvmChainId,
  customRpcUrl?: string
) => Transport;

const defaultTransportFactory: EvmTransportFactory = (chain, customRpcUrl) => {
  const urls = customRpcUrl
    ? [customRpcUrl, ...PUBLIC_RPC_URLS[chain]]
    : [...PUBLIC_RPC_URLS[chain]];

  return fallback(
    urls.map((url) =>
      http(url, {
        timeout: 3500,
        retryCount: 0,
      })
    ),
    { rank: false }
  );
};

export class EvmClientRegistry {
  private readonly clients = new Map<string, PublicClient>();
  private readonly breakers: Record<EvmChainId, CircuitBreaker>;
  private readonly transportFactory: EvmTransportFactory;

  constructor(transportFactory?: EvmTransportFactory) {
    this.transportFactory = transportFactory ?? defaultTransportFactory;
    this.breakers = {
      ethereum: new CircuitBreaker("evm:ethereum", "evm"),
      arbitrum: new CircuitBreaker("evm:arbitrum", "evm"),
      base: new CircuitBreaker("evm:base", "evm"),
      optimism: new CircuitBreaker("evm:optimism", "evm"),
    };
  }

  getClient(chain: EvmChainId, customRpcUrl?: string): PublicClient {
    const key = customRpcUrl ? `${chain}:${customRpcUrl}` : chain;
    const existing = this.clients.get(key);
    if (existing) {
      return existing;
    }

    const client = createPublicClient({
      chain: VIEM_CHAINS[chain],
      transport: this.transportFactory(chain, customRpcUrl),
    });

    this.clients.set(key, client);
    return client;
  }

  getBreaker(chain: EvmChainId): CircuitBreaker {
    return this.breakers[chain];
  }

  getHealth(): AdapterHealthStatus[] {
    return Object.values(this.breakers).map((b) => b.status());
  }
}
