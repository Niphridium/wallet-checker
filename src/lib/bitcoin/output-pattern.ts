// Describes observable transaction structure. Addresses do not identify distinct owners.
export type BitcoinOutputPattern = {
  version: 1;
  inputAddresses: number;
  partial: boolean;
  groups: {
    units: string;
    distinctAddresses: number;
    examples: { index: number; address: string }[];
  }[];
};

export function describeBitcoinOutputs(
  inputs: (string | null | undefined)[],
  outputs: { address?: string | null; units: string }[],
): BitcoinOutputPattern {
  const senders = new Set(inputs.filter((address): address is string => Boolean(address)));
  const result: BitcoinOutputPattern = {
    version: 1, inputAddresses: senders.size, partial: !inputs.length || !outputs.length || inputs.some(address => !address), groups: [],
  };
  const amounts = new Map<string, Map<string, number>>();
  for (const [index, output] of outputs.entries()) {
    if (output.units === "0") continue;
    if (!output.address || !/^[1-9]\d{0,15}$/.test(output.units)) {
      result.partial = true;
      continue;
    }
    if (senders.size < 2) continue;
    const addresses = amounts.get(output.units) ?? new Map<string, number>();
    if (!addresses.has(output.address)) addresses.set(output.address, index);
    amounts.set(output.units, addresses);
  }
  for (const [units, addresses] of amounts) {
    if (addresses.size < 3) continue;
    const examples = [];
    for (const [address, index] of addresses) {
      examples.push({ index, address });
      if (examples.length === 3) break;
    }
    result.groups.push({ units, distinctAddresses: addresses.size, examples });
  }
  return result;
}
