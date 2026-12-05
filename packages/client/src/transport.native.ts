// Stock iOS does not follow redirects; Android's OkHttp can follow them
// without exposing the final upgrade URL to JavaScript.
export const pairingTransport = 'native' as 'standard' | 'native' | 'unsupported';
