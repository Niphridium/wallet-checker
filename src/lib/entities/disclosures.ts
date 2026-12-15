import type { EntityAddress, ServiceDisclosure } from "./model";
import type { Chain } from "@/lib/risk/types";

// The cited revision records what the publisher said at that time.
const source = "https://github.com/bitfinexcom/pub/blob/83d06bdb5f5a2ce05d5ba2db5a426dd44c9f5128/wallets.txt";
function bitfinex(chain: Chain, address: string, role: ServiceDisclosure["role"], line: number) {
  return { chain, address, disclosure: { name: "Bitfinex", role, sourceDate: "2022-12-12", sourceUrl: source + "#L" + line } };
}

export const serviceDisclosures = [
  bitfinex("bitcoin", "1Kr6QSydW9bFQG1mXiPNNu6WpJGmUa9i1g", "hot", 1),
  bitfinex("bitcoin", "3JZq4atUahhuA9rLhXLMhhTo133J9rF97j", "cold", 2),
  bitfinex("bitcoin", "bc1qgdjqv0av3q56jvd82tkdjpy7gdp9ut8tlqmgrpmv24sq90ecnvqqjwvw97", "cold", 3),
  bitfinex("tron", "TXFBqBbqJommqZf7BV8NNYzePh97UmJodJ", "hot", 85),
  bitfinex("tron", "TMhJviFWiaxvqKLdng9dmsi1H5H5yTGEeu", "cold", 86),
] satisfies EntityAddress[];
