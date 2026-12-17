/** An address or a hash in short: the first 5 and the last 5 characters, the same on every screen and in every document.
    Saved cases hold this very text as the label of a node without a name, so its shape must not change. */
export const shortAddr = (value: string) => `${value.slice(0, 5)}…${value.slice(-5)}`;
